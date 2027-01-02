/**
 * Hub — process-local market and position engine.
 *
 * The application currently runs as a single stateful process: open positions
 * are mirrored in memory while PostgreSQL remains the durable source of truth.
 * Per-user mutation locks serialize order, close, deposit/withdraw and stop-out
 * operations. Do not horizontally scale this engine until positions/order
 * execution are moved behind a distributed service or database-backed queue.
 */
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma, withSerializableRetry } from "../db";
import { userMutationMutex } from "../locks";
import { isUserBlocked } from "../reconciliation";
import {
  configuredMaxPositionLots,
  configuredMinimumTradeEntryAmount,
  effectiveLotSizeLimits,
  isMinimumTradeEntryAmountMet,
  loadTradingRiskPolicy,
} from "../riskPolicy";
import {
  applyUserLeverageOverrides,
  leverageForOrder,
  LeverageSettingsError,
  resolveEffectiveLeverage,
} from "../leverage";
import { resolveUserSettings } from "../userSettings";
import { marketHoursForSymbol, type MarketHoursState } from "../../lib/marketHours";
import { STOP_OUT_LEVEL_PERCENT } from "../../lib/riskPolicy";
import {
  classifyMarketData,
  isValidQuoteTimestamp,
  marketDataRecordsHealthy,
  normalizeMarketSymbol,
  staleQuoteDecision,
  unavailableMarketData,
} from "../../lib/marketFreshness";
import {
  appendAuditEvent,
  boundedLegacyMarginRelease,
  ensureSystemAccount,
  ledgerAccountBalance,
  money,
  postLedgerTransaction,
  refreshLedgerProjections,
  reverseLedgerTransaction,
  userLedgerBalances,
} from "../ledger";
import { ForexSimulator } from "./forexSimulator";
import { filterMarketCatalog } from "./marketCatalog";
import { getFeedClient, type FeedClient, type PriceUpdateMetadata } from "./feedClient";
import { candleCacheHealth, fetchCandles, seedCandleHistory } from "./candleFetcher";
import { getAlphavantageFeed, type AlphaVantageFeed } from "./alphavantageFeed";
import { seedAlphavantageCandles } from "./alphavantageCandles";
import { getGenericFeed, type GenericFeed } from "./genericFeed";
import { fallbackActivationFor, getFallbackFeed, type FallbackFeed } from "./fallbackFeed";
import { getKrakenFeed, type KrakenFeed } from "./krakenFeed";
import { getBinanceFeed, type BinanceFeed } from "./binanceFeed";
import { getCoinbaseFeed, type CoinbaseFeed } from "./coinbaseFeed";
import { getMassiveFeed, type MassiveFeed } from "./massiveFeed";
import { getTwelveDataFeed, type TwelveDataFeed } from "./twelveDataFeed";
import { getOandaFeed, type OandaFeed } from "./oandaFeed";
import { getEodhdFeed, type EodhdFeed } from "./eodhdFeed";
import { getMarketDataMode } from "./marketDataMode";
import { providerMappingsForProvider, type ProviderMapping } from "../providerMappings";
import { marketDataPolicyFor } from "./marketDataPolicy";
import { marketDataPublisherHealth, publishMarketDataRecord } from "./marketDataPublisher";
import { finnhubRequestHealth } from "./finnhubRequest";
import { MAX_FINNHUB_SUBSCRIPTIONS } from "./symbolMap";
import {
  applyPnlAdjustment,
  computeMetrics,
  marginForPosition,
  markPosition,
  openPosition,
  protectionLevelError,
  accrueSwap,
  strikeDistanceLimitPercent,
  strikeRateAllowed,
  type InstrumentCfg,
  type Position,
} from "./positionEngine";
import { currencyConversionRate } from "./currencyConversion";
import type {
  AccountMetricsView,
  ActivityBadgeCounts,
  Candle,
  CandleInterval,
  InstrumentCategory,
  InstrumentView,
  PositionSide,
  PositionType,
  PositionView,
  Quote,
  MarketDataRecord,
} from "./types";

const { Decimal } = Prisma;

function averageNullable(values: Array<number | null>): number | null {
  const known = values.filter((value): value is number => value != null && Number.isFinite(value));
  return known.length > 0
    ? Math.round(known.reduce((sum, value) => sum + value, 0) / known.length)
    : null;
}

/** Human wording for a position's close reason, used in customer notifications. */
/** Resolve a user's dealer P/L percentage; 0 when settings are unreadable. */
async function pnlPercentForUser(userId: string): Promise<number> {
  try {
    return (await resolveUserSettings(userId)).pnl.pnlAdjustmentPercent;
  } catch {
    return 0;
  }
}

function closeReasonLabel(reason: string): string {
  switch (reason) {
    case "MANUAL": return "manual close";
    case "STOP_LOSS": return "stop loss";
    case "TAKE_PROFIT": return "take profit";
    case "EXPIRY": return "expiry";
    case "STOP_OUT": return "margin stop-out";
    case "ADMIN": return "operations";
    default: return reason.toLowerCase().replaceAll("_", " ");
  }
}

interface InstrumentState {
  symbol: string;
  finnhubEnabled: boolean;
  digits: number;
  pipSize: number;
  pipValue: number;
  contractSize: number;
  marginPerLot: number;
  commissionPerLot: number;
  swapLongPipsPerDay: number;
  swapShortPipsPerDay: number;
  name: string;
  category: InstrumentCategory;
  base: string;
  quote: string;
  sim: ForexSimulator;
}

const SIM_PARAMS_BY_CATEGORY: Record<InstrumentCategory, { volatility: number; reversion: number }> = {
  FOREX: { volatility: 0.08, reversion: 0.03 },
  COMMODITY: { volatility: 0.15, reversion: 0.02 },
  INDEX: { volatility: 0.18, reversion: 0.015 },
  CRYPTO: { volatility: 0.6, reversion: 0.005 },
  STOCK: { volatility: 0.22, reversion: 0.02 },
};

const DEFAULT_TICK_MS = 1_000;
const DEFAULT_PERSIST_EVERY_TICKS = 5;
const MAX_STOP_OUT_CLOSES_PER_PASS = 100;
const MIN_POSITION_LOTS = 0.01;

export interface OpenPositionInput {
  userId: string;
  symbol: string;
  side: PositionSide;
  volume: number;
  type: PositionType;
  strikeRate: number | null;
  expiryMinutes: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  leverage?: number;
  idempotencyKey: string;
}

export interface OpenPositionResult {
  position: PositionView;
  metrics: AccountMetricsView;
  replayed?: boolean;
}

export type BroadcastFn = (message: HubEmission) => void;

export type HubEmission =
  | { kind: "quote"; quote: Quote }
  | { kind: "candle"; symbol: string; interval: CandleInterval; candle: Candle }
  | { kind: "candles"; symbol: string; interval: CandleInterval; candles: Candle[] }
  | {
      kind: "candle_history_status";
      status: {
        symbol: string;
        interval: CandleInterval;
        state: "loading" | "ready";
        source: "finnhub" | "simulated";
      };
    }
  | { kind: "position"; userId: string; position: PositionView }
  | { kind: "account"; userId: string; account: AccountMetricsView; reason?: "ledger" }
  | { kind: "instruments"; instruments: InstrumentView[] }
  | { kind: "activity"; userId: string; counts: ActivityBadgeCounts };

interface CloseRequest {
  userId: string;
  positionId: string;
  cfg: InstrumentCfg;
  reason: string;
}

interface CloseMarketOverride {
  pricing: "LAST_POSITION_MARK";
  marketStatus: MarketHoursState;
  quoteTimestamp: number | null;
  quoteAgeMs: number | null;
  closeRate: string;
  authorizedBy: "ADMIN" | "SYSTEM";
}

class Hub {
  private instruments = new Map<string, InstrumentState>();
  private readonly marketDataTimestamps = new Map<string, number>();
  private readonly lastLiveQuotes = new Map<string, Omit<Quote, "marketHours" | "marketData">>();
  private readonly marketDataRecords = new Map<string, MarketDataRecord>();
  private readonly lastPublishedMarketStatus = new Map<string, MarketDataRecord["market_status"]>();
  private readonly lastMarketDataFetchAt = new Map<string, number>();
  private openPositions = new Map<string, Position[]>();
  private broadcast: BroadcastFn = () => undefined;
  private tickTimer: NodeJS.Timeout | null = null;
  private tickRunning = false;
  private tickCount = 0;
  private stopOutTickCount = 0;
  private initPromise: Promise<void> | null = null;
  private feedClient: FeedClient | null = null;
  private avFeed: AlphaVantageFeed | null = null;
  private genericFeed: GenericFeed | null = null;
  private fallbackFeed: FallbackFeed | null = null;
  private krakenFeed: KrakenFeed | null = null;
  private binanceFeed: BinanceFeed | null = null;
  private coinbaseFeed: CoinbaseFeed | null = null;
  private massiveFeed: MassiveFeed | null = null;
  private twelveDataFeed: TwelveDataFeed | null = null;
  private oandaFeed: OandaFeed | null = null;
  private eodhdFeed: EodhdFeed | null = null;
  private providerMappings = new Map<string, ProviderMapping>();
  private projectionRefreshes = new Map<string, Promise<AccountMetricsView>>();
  private candleHistoryRequests = new Map<string, Promise<"finnhub" | "simulated">>();
  private seededCandleIntervals = new Set<string>();

  setBroadcaster(fn: BroadcastFn): void {
    this.broadcast = fn;
  }

  isReady(): boolean {
    return this.instruments.size > 0;
  }

  marketDataDiagnostics() {
    const now = Date.now();
    const statuses: Record<string, number> = {};
    const states = [...this.instruments.values()];
    const records = states.map((state) => this.quoteFor(state).marketData);
    for (const record of records) {
      statuses[record.data_status] = (statuses[record.data_status] ?? 0) + 1;
    }
    const requiredStates = getMarketDataMode() === "finnhub"
      ? states.filter((state) => state.finnhubEnabled)
      : states;
    const requiredRecords = requiredStates.map((state) => this.quoteFor(state).marketData);
    const feed = this.feedClient?.healthSnapshot() ?? {
      state: "NOT_STARTED",
      connected: false,
      configuredSymbols: 0,
      subscriptionLimit: MAX_FINNHUB_SUBSCRIPTIONS,
      lastMessageAt: null,
      lastPongAt: null,
      lastError: null,
      lastErrorAt: null,
      symbols: [],
    };
    const candleCache = candleCacheHealth();
    const providerIsHealthy = marketDataRecordsHealthy(requiredRecords);
    return {
      provider: getMarketDataMode(),
      providerHealth: getMarketDataMode() === "simulation"
        ? "SIMULATED"
        : providerIsHealthy ? "UP" : "DEGRADED",
      feed,
      symbolsLoaded: this.instruments.size,
      recordsReceived: this.marketDataRecords.size,
      statuses,
      fallbackRecords: records.filter((record) => record.fallback_used).length,
      oldestProviderTimestamp: records
        .map((record) => record.provider_timestamp)
        .filter((timestamp): timestamp is number => timestamp != null)
        .reduce<number | null>((oldest, timestamp) => oldest == null ? timestamp : Math.min(oldest, timestamp), null),
      averagePriceAgeSeconds: averageNullable(records.map((record) => record.price_age_seconds)),
      staleSymbols: records
        .filter((record) => record.is_stale)
        .map((record) => record.symbol)
        .slice(0, 50),
      symbolAges: records.map((record) => ({
        symbol: record.symbol,
        provider: record.provider,
        providerTimestamp: record.provider_timestamp,
        fetchedAt: record.fetched_at,
        priceAgeSeconds: record.price_age_seconds,
        fetchAgeSeconds: record.fetch_age_seconds,
        status: record.data_status,
        fallbackUsed: record.fallback_used,
      })),
      redis: marketDataPublisherHealth(),
      requests: finnhubRequestHealth(),
      candleCache: {
        ...candleCache,
        hitRatePercent: candleCache.cacheHits + candleCache.cacheMisses > 0
          ? Math.round(100 * candleCache.cacheHits / (candleCache.cacheHits + candleCache.cacheMisses))
          : null,
      },
      checkedAt: now,
    };
  }

  // ── Live presence ──────────────────────────────────────────────────────────
  // WebSocket connection counts per user, maintained by the WS gateway. The
  // Hub is the process-wide singleton (the custom server and the route bundles
  // share it), so admin APIs can read real-time presence from any module graph.
  private onlineCounts = new Map<string, number>();

  clientConnected(userId: string): void {
    this.onlineCounts.set(userId, (this.onlineCounts.get(userId) ?? 0) + 1);
  }

  clientDisconnected(userId: string): void {
    const current = this.onlineCounts.get(userId) ?? 0;
    if (current <= 1) this.onlineCounts.delete(userId);
    else this.onlineCounts.set(userId, current - 1);
  }

  /** Users with at least one live WebSocket (trade terminal or account page). */
  onlineUserIds(): Set<string> {
    return new Set(this.onlineCounts.keys());
  }

  listInstruments(): InstrumentState[] {
    return Array.from(this.instruments.values());
  }

  listMarketInstruments(): InstrumentState[] {
    return filterMarketCatalog(this.listInstruments());
  }

  isMarketVisible(symbol: string): boolean {
    return this.getInstrument(symbol)?.finnhubEnabled ?? false;
  }

  getInstrument(symbol: string): InstrumentState | undefined {
    return this.instruments.get(symbol.toUpperCase());
  }

  quoteToAccountRate(symbol: string): number | null {
    const state = this.instruments.get(symbol.toUpperCase());
    return state ? this.currencyRate(state.quote, "USD") : null;
  }

  spotQuote(symbol: string): (InstrumentView & { time: number }) | null {
    const state = this.instruments.get(symbol.toUpperCase());
    if (!state) return null;
    const quote = this.quoteFor(state);
    return {
      ...this.instrumentView(state),
      bid: quote.bid,
      ask: quote.ask,
      mid: quote.mid,
      marketHours: quote.marketHours,
      marketData: quote.marketData,
      quoteToAccountRate: quote.quoteToAccountRate,
      time: quote.time,
    };
  }

  spotMarketValueUsd(
    holdings: readonly {
      symbol: string;
      quantity: Prisma.Decimal;
      averageCostUsd: Prisma.Decimal;
    }[],
  ): Prisma.Decimal {
    const markPriceBySymbol = new Map<string, Prisma.Decimal | null>();
    let total = money(0);
    for (const holding of holdings) {
      if (!markPriceBySymbol.has(holding.symbol)) {
        const state = this.instruments.get(holding.symbol);
        const quote = state ? this.quoteFor(state) : null;
        const conversion = quote?.quoteToAccountRate;
        const usable = quote &&
          conversion != null &&
          conversion > 0 &&
          Number.isFinite(conversion) &&
          Number.isFinite(quote.bid) &&
          quote.bid > 0 &&
          quote.marketData.data_status !== "UNAVAILABLE" &&
          quote.marketData.data_status !== "UNKNOWN";
        markPriceBySymbol.set(
          holding.symbol,
          usable ? money(new Decimal(quote.bid).mul(conversion)) : null,
        );
      }
      const markPrice = markPriceBySymbol.get(holding.symbol);
      total = total.add(holding.quantity.mul(markPrice ?? holding.averageCostUsd));
    }
    return money(total);
  }

  private async spotMarketValueUsdForUser(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<Prisma.Decimal> {
    const holdings = await tx.spotHolding.findMany({
      where: { userId, quantity: { gt: 0 } },
      select: { symbol: true, quantity: true, averageCostUsd: true },
    });
    return this.spotMarketValueUsd(holdings);
  }

  async refreshInstrumentLeverageTerms(symbol: string): Promise<void> {
    const state = this.instruments.get(symbol.toUpperCase());
    if (!state) return;
    const row = await prisma.instrument.findUnique({
      where: { symbol: state.symbol },
      select: { contractSize: true },
    });
    if (!row) throw new Error(`Instrument ${state.symbol} no longer exists.`);
    state.contractSize = Number(row.contractSize);
    this.broadcast({
      kind: "instruments",
      instruments: this.listMarketInstruments().map((instrument) => this.instrumentView(instrument)),
    });
  }

  /** List all open positions for a user (from the in-memory engine state). */
  listOpenPositions(userId: string): Position[] {
    return this.openPositions.get(userId) ?? [];
  }

  instrumentView(state: InstrumentState): InstrumentView {
    const quote = this.quoteFor(state);
    return {
      symbol: state.symbol,
      name: state.name,
      category: state.category,
      base: state.base,
      quote: state.quote,
      digits: state.digits,
      pipSize: state.pipSize,
      pipValue: state.pipValue,
      contractSize: state.contractSize,
      quoteToAccountRate: quote.quoteToAccountRate ?? null,
      marginPerLot: state.marginPerLot,
      commissionPerLot: state.commissionPerLot,
      bid: quote.bid,
      ask: quote.ask,
      mid: quote.mid,
      changePct: quote.changePct,
      marketHours: quote.marketHours,
      marketData: quote.marketData,
    };
  }

  private quoteFor(state: InstrumentState): Quote {
    const quote = this.rawQuoteFor(state);
    return {
      ...quote,
      quoteToAccountRate: this.currencyRate(state.quote, "USD"),
    };
  }

  private rawQuoteFor(state: InstrumentState): Quote {
    const now = Date.now();
    const simulated = getMarketDataMode() === "simulation";
    const simQuote = state.sim.getQuote();
    const quoteTimestamp = simulated ? simQuote.time : this.marketDataTimestamps.get(state.symbol) ?? 0;
    const marketHours = marketHoursForSymbol(
      state.symbol,
      now,
      quoteTimestamp,
      marketDataPolicyFor(state.category).freshAfterMs,
    );
    const lastLiveQuote = simulated ? undefined : this.lastLiveQuotes.get(state.symbol);
    const sourceQuote = simulated
      ? simQuote
      : lastLiveQuote ?? { ...simQuote, changePct: null };
    const marketStatus = marketHours.venue === "Schedule unavailable"
      ? "UNKNOWN"
      : marketHours.isOpen ? "OPEN" : "CLOSED";
    const marketData = this.marketDataFor(state, sourceQuote, marketStatus, now);
    return {
      ...sourceQuote,
      changePct: simulated
        ? sourceQuote.changePct
        : marketData.change_pct ?? lastLiveQuote?.changePct ?? null,
      time: quoteTimestamp,
      marketHours,
      marketData,
    };
  }

  private marketDataFor(
    state: InstrumentState,
    quote: Omit<Quote, "marketHours" | "marketData">,
    marketStatus: MarketDataRecord["market_status"],
    now: number,
  ): MarketDataRecord {
    const stored = this.marketDataRecords.get(state.symbol);
    if (stored) {
      return classifyMarketData(stored, marketStatus, marketDataPolicyFor(state.category), now);
    }
    if (getMarketDataMode() === "simulation") {
      return classifyMarketData({
        symbol: state.symbol,
        current_price: quote.mid,
        bid: quote.bid,
        ask: quote.ask,
        change_pct: quote.changePct,
        provider: "simulation",
        provider_timestamp: null,
        fetched_at: now,
        cache_updated_at: now,
        last_successful_fetch: now,
        fallback_used: false,
      }, marketStatus, marketDataPolicyFor(state.category), now);
    }
    return unavailableMarketData(state.symbol, marketStatus);
  }

  private recordMarketData(
    state: InstrumentState,
    provider: string,
    providerTimestamp: number | null,
    fetchedAt: number,
    fallbackUsed: boolean,
    changePct: number | null,
  ): void {
    const quote = state.sim.getQuote();
    const hours = marketHoursForSymbol(state.symbol, fetchedAt, providerTimestamp ?? 0);
    const marketStatus: MarketDataRecord["market_status"] = hours.venue === "Schedule unavailable"
      ? "UNKNOWN"
      : hours.isOpen ? "OPEN" : "CLOSED";
    const record = classifyMarketData({
      symbol: state.symbol,
      current_price: quote.mid,
      bid: quote.bid,
      ask: quote.ask,
      change_pct: changePct,
      provider,
      provider_timestamp: providerTimestamp,
      fetched_at: fetchedAt,
      cache_updated_at: fetchedAt,
      last_successful_fetch: fetchedAt,
      fallback_used: fallbackUsed,
    }, marketStatus, marketDataPolicyFor(state.category), fetchedAt);
    this.marketDataRecords.set(state.symbol, record);
    void publishMarketDataRecord(record)
      .then((stored) => {
        if (stored) this.lastPublishedMarketStatus.set(state.symbol, marketStatus);
      })
      .catch((error) => console.error(`Market-data Redis publish failed for ${state.symbol}:`, error));
  }

  private publishMarketStatusIfChanged(state: InstrumentState, now: number): void {
    const record = this.marketDataRecords.get(state.symbol);
    if (!record) return;
    const quoteTimestamp = record.provider_timestamp ?? 0;
    const hours = marketHoursForSymbol(state.symbol, now, quoteTimestamp);
    const marketStatus: MarketDataRecord["market_status"] = hours.venue === "Schedule unavailable"
      ? "UNKNOWN"
      : hours.isOpen ? "OPEN" : "CLOSED";
    if (marketStatus === record.market_status && marketStatus === this.lastPublishedMarketStatus.get(state.symbol)) {
      return;
    }

    const updated = { ...record, market_status: marketStatus, cache_updated_at: now };
    this.marketDataRecords.set(state.symbol, updated);
    void publishMarketDataRecord(updated)
      .then((stored) => {
        if (stored) this.lastPublishedMarketStatus.set(state.symbol, marketStatus);
      })
      .catch((error) => console.error(`Market-data status publish failed for ${state.symbol}:`, error));
  }

  private currencyRate(fromCurrency: string, toCurrency: string): number | null {
    if (fromCurrency.trim().toUpperCase() === toCurrency.trim().toUpperCase()) return 1;
    const simulation = getMarketDataMode() === "simulation";
    const pairs = Array.from(this.instruments.values())
      .filter((instrument) => instrument.category === "FOREX")
      .flatMap((instrument) => {
        const quote = this.rawQuoteFor(instrument);
        if (!simulation && !this.hasValidQuote(quote)) return [];
        return [{ base: instrument.base, quote: instrument.quote, mid: quote.mid }];
      });
    return currencyConversionRate(fromCurrency, toCurrency, pairs);
  }

  private canExecuteMarket(state: InstrumentState, quote = this.quoteFor(state)): boolean {
    return quote.marketHours.isOpen && this.hasValidQuote(quote);
  }

  private hasValidQuote(
    quote: Pick<Quote, "time" | "mid" | "bid" | "ask">,
    now = Date.now(),
  ): boolean {
    return isValidQuoteTimestamp(quote.time, now) &&
      Number.isFinite(quote.mid) && quote.mid > 0 &&
      Number.isFinite(quote.bid) && quote.bid > 0 &&
      Number.isFinite(quote.ask) && quote.ask > 0;
  }

  /** Idempotently load durable state and start market services. */
  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.initialize();
    try {
      await this.initPromise;
    } catch (error) {
      this.initPromise = null;
      throw error;
    }
  }

  private async initialize(): Promise<void> {
    const rows = await prisma.instrument.findMany({
      where: { active: true },
      orderBy: { symbol: "asc" },
    });
    const providerRows = await Promise.all([
      providerMappingsForProvider("finnhub"),
      providerMappingsForProvider("kraken"),
      providerMappingsForProvider("binance"),
      providerMappingsForProvider("coinbase"),
      providerMappingsForProvider("massive"),
      providerMappingsForProvider("twelvedata"),
      providerMappingsForProvider("oanda"),
      providerMappingsForProvider("eodhd"),
      providerMappingsForProvider("coingecko"),
      providerMappingsForProvider("yahoo"),
      providerMappingsForProvider("alphavantage"),
      providerMappingsForProvider("tickerlayer"),
      providerMappingsForProvider("sifting"),
      providerMappingsForProvider("lse"),
    ]);
    this.providerMappings.clear();
    for (const mapping of providerRows.flat()) {
      this.providerMappings.set(`${mapping.provider}:${mapping.symbol}`, mapping);
    }
    if (rows.length === 0) {
      throw new Error("No active instruments found. Run database migrations and seed data.");
    }

    this.instruments.clear();
    this.openPositions.clear();

    const symbols: string[] = [];
    const finnhubSymbols: string[] = [];
    for (const row of rows) {
      const params = SIM_PARAMS_BY_CATEGORY[row.category] ?? SIM_PARAMS_BY_CATEGORY.FOREX;
      const state: InstrumentState = {
        symbol: row.symbol,
        finnhubEnabled: row.finnhubEnabled,
        digits: row.digits,
        pipSize: Number(row.pipSize),
        pipValue: Number(row.pipValue),
        contractSize: Number(row.contractSize),
        marginPerLot: Number(row.marginPerLot),
        commissionPerLot: Number(row.commissionPerLot),
        swapLongPipsPerDay: Number(row.swapLongPips),
        swapShortPipsPerDay: Number(row.swapShortPips),
        name: row.name,
        category: row.category,
        base: row.base,
        quote: row.quote,
        sim: new ForexSimulator({
          symbol: row.symbol,
          basePrice: Number(row.basePrice),
          digits: row.digits,
          spread: 2 * Number(row.pipSize),
          volatility: params.volatility,
          reversion: params.reversion,
        }),
      };
      this.instruments.set(row.symbol, state);
      symbols.push(row.symbol);
      if (row.finnhubEnabled) finnhubSymbols.push(row.symbol);
    }

    const allOpen = await prisma.position.findMany({ where: { status: "OPEN" } });
    for (const databasePosition of allOpen) {
      if (!this.instruments.has(databasePosition.symbol)) {
        console.warn(`Ignoring open position ${databasePosition.id}: inactive/unknown symbol ${databasePosition.symbol}.`);
        continue;
      }
      const positions = this.openPositions.get(databasePosition.userId) ?? [];
      positions.push(this.toPosition(databasePosition));
      this.openPositions.set(databasePosition.userId, positions);
    }

    console.log(
      `⚙️ Hub initialized with ${this.instruments.size} instruments and ${allOpen.length} durable open positions.`,
    );

    this.startTicking();
    this.startLiveFeed(symbols, finnhubSymbols);
    void this.seedHistory(symbols);
  }

  async shutdown(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.feedClient?.stop();
    this.feedClient = null;
    this.avFeed?.stop();
    this.avFeed = null;
    this.genericFeed?.stop();
    this.genericFeed = null;
    this.fallbackFeed?.stop();
    this.fallbackFeed = null;
    this.krakenFeed?.stop();
    this.krakenFeed = null;
    this.binanceFeed?.stop();
    this.binanceFeed = null;
    this.coinbaseFeed?.stop();
    this.coinbaseFeed = null;
    this.massiveFeed?.stop();
    this.massiveFeed = null;
    this.twelveDataFeed?.stop();
    this.twelveDataFeed = null;
    this.oandaFeed?.stop();
    this.oandaFeed = null;
    this.eodhdFeed?.stop();
    this.eodhdFeed = null;
    await this.persistOpenPositions();
  }

  private startLiveFeed(symbols: string[], finnhubSymbols: string[]): void {
    const mode = getMarketDataMode();
    const onPrice = (
      symbol: string,
      price: number,
      volume?: number,
      timestamp?: number,
      metadata?: PriceUpdateMetadata,
    ) => this.setLivePrice(symbol, price, volume, timestamp, metadata);
    if (mode === "simulation") {
      this.feedClient = getFeedClient(onPrice);
      this.feedClient.start(symbols);
      return;
    }

    if (mode === "finnhub") {
      this.krakenFeed = getKrakenFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "kraken",
          source: "websocket_trade",
          fetchedAt: Date.now(),
          fallbackUsed: false,
          changePct: null,
        });
      });
      this.krakenFeed.start(
        [...this.instruments.values()].filter((state) => state.category === "CRYPTO").map((state) => state.symbol),
        this.providerMappingMap("kraken"),
      );
      this.binanceFeed = getBinanceFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "binance",
          source: "websocket_trade",
          fetchedAt: Date.now(),
          fallbackUsed: false,
          changePct: null,
        });
      });
      this.binanceFeed.start(
        [...this.instruments.values()].filter((state) => state.category === "CRYPTO").map((state) => state.symbol),
        this.providerMappingMap("binance"),
      );
      this.coinbaseFeed = getCoinbaseFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "coinbase",
          source: "websocket_trade",
          fetchedAt: Date.now(),
          fallbackUsed: false,
          changePct: null,
        });
      });
      this.coinbaseFeed.start(
        [...this.instruments.values()].filter((state) => state.category === "CRYPTO").map((state) => state.symbol),
        this.providerMappingMap("coinbase"),
      );
      this.massiveFeed = getMassiveFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "massive", source: "websocket_trade", fetchedAt: Date.now(), fallbackUsed: false, changePct: null,
        });
      });
      this.massiveFeed.start(
        [...this.instruments.values()].filter((state) => state.category === "STOCK").map((state) => state.symbol),
        this.providerMappingMap("massive"),
      );
      this.twelveDataFeed = getTwelveDataFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "twelvedata", source: "websocket_trade", fetchedAt: Date.now(), fallbackUsed: false, changePct: null,
        });
      });
      this.twelveDataFeed.start(symbols, this.providerMappingMap("twelvedata"));
      this.oandaFeed = getOandaFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "oanda", source: "websocket_trade", fetchedAt: Date.now(), fallbackUsed: false, changePct: null,
        });
      });
      this.oandaFeed.start(
        [...this.instruments.values()].filter((state) => state.category === "FOREX").map((state) => state.symbol),
        this.providerMappingMap("oanda"),
      );
      this.eodhdFeed = getEodhdFeed((symbol, price, timestamp) => {
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider: "eodhd", source: "websocket_trade", fetchedAt: Date.now(), fallbackUsed: false, changePct: null,
        });
      });
      this.eodhdFeed.start(symbols, this.providerMappingMap("eodhd"), this.providerEndpointMap("eodhd"));
      this.fallbackFeed = getFallbackFeed((symbol, price, timestamp, provider) => {
        const state = this.instruments.get(symbol);
        if (!state || !this.shouldUseFallback(state)) return;
        this.setLivePrice(symbol, price, undefined, timestamp, {
          provider,
          source: "fallback",
          fetchedAt: Date.now(),
          fallbackUsed: true,
          changePct: null,
        });
      });
      this.fallbackFeed.start(
        this.providerMappingMap("coingecko"),
        this.providerMappingMap("yahoo"),
        new Map([...this.instruments.values()].map((state) => [state.symbol, state.category])),
      );
    }

    if (mode === "alphavantage" && symbols.length > 0) {
      this.avFeed = getAlphavantageFeed((symbol, price, timestamp) =>
        this.setLivePrice(symbol, price, undefined, timestamp),
      );
      this.avFeed.start(
        symbols,
        this.providerMappingMap("alphavantage"),
        this.providerEndpointMap("alphavantage"),
      );
    } else if (
      symbols.length > 0 &&
      (mode === "tickerlayer" || mode === "sifting" || mode === "lse")
    ) {
      this.genericFeed = getGenericFeed(onPrice);
      this.genericFeed.start(
        symbols,
        this.providerMappingMap(mode),
        this.providerEndpointMap(mode),
        new Map([...this.instruments.values()].map((state) => [state.symbol, state.category])),
      );
    } else if (symbols.length > 0) {
      this.feedClient = getFeedClient(onPrice);
      this.feedClient.start(
        finnhubSymbols,
        this.providerMappingMap("finnhub"),
        this.providerEndpointMap("finnhub"),
      );
    }

  }

  private providerMappingMap(provider: string): Map<string, string> {
    const mapping = new Map<string, string>();
    for (const [key, row] of this.providerMappings) {
      if (key.startsWith(`${provider}:`)) mapping.set(row.symbol, row.externalSymbol);
    }
    return mapping;
  }

  private providerEndpointMap(provider: string): Map<string, string> {
    const mapping = new Map<string, string>();
    for (const [key, row] of this.providerMappings) {
      if (key.startsWith(`${provider}:`) && row.endpoint) mapping.set(row.symbol, row.endpoint);
    }
    return mapping;
  }

  private providerPriority(symbol: string, provider: string): number {
    return this.providerMappings.get(`${provider}:${symbol}`)?.priority ?? 1_000;
  }

  private shouldUseFallback(state: InstrumentState): boolean {
    if (getMarketDataMode() !== "finnhub" || !state.finnhubEnabled || !this.feedClient) return false;
    const health = this.feedClient.healthSnapshot();
    const now = Date.now();
    const authFailure = health.lastError && /401|403|unauthorized|forbidden/i.test(health.lastError);
    if (authFailure && health.lastErrorAt != null && now - health.lastErrorAt < 60_000) return true;
    const feedDisconnected = health.state === "RECONNECTING" &&
      health.lastErrorAt != null &&
      now - health.lastErrorAt < 60_000;
    if (feedDisconnected) return true;
    const categoryStates = [...this.instruments.values()].filter(
      (item) => item.category === state.category && item.finnhubEnabled,
    );
    const failedSymbols = new Set(
      categoryStates
        .filter((item) => this.finnhubSymbolFailed(item.symbol, health, now))
        .map((item) => item.symbol.toUpperCase()),
    );
    return fallbackActivationFor(
      categoryStates.map((item) => item.symbol),
      failedSymbols,
      state.symbol,
    );
  }

  private finnhubSymbolFailed(symbol: string, health: ReturnType<FeedClient["healthSnapshot"]>, now: number): boolean {
    const item = health.symbols.find((entry) => entry.symbol === symbol);
    if (!item) return health.state === "CONNECTED";
    const healthyAt = Math.max(item.lastWebSocketTradeAt ?? 0, item.lastSnapshotSuccessAt ?? 0);
    if (healthyAt > 0 && now - healthyAt < 60_000) return false;
    if (item.lastError != null && item.lastErrorAt != null && item.lastErrorAt > healthyAt) return true;
    if (item.lastSnapshotAttemptAt != null && now - item.lastSnapshotAttemptAt > 60_000 && healthyAt === 0) return true;
    return false;
  }

  async refreshFinnhubSubscriptions(): Promise<void> {
    const instruments = await prisma.instrument.findMany({
      where: { active: true, finnhubEnabled: true },
      select: { symbol: true },
      orderBy: { symbol: "asc" },
    });
    const selectedSymbols = new Set(instruments.map((instrument) => instrument.symbol.toUpperCase()));
    let catalogChanged = false;
    for (const instrument of this.instruments.values()) {
      const selected = selectedSymbols.has(instrument.symbol.toUpperCase());
      if (instrument.finnhubEnabled !== selected) {
        instrument.finnhubEnabled = selected;
        catalogChanged = true;
      }
    }

    if (catalogChanged) {
      this.broadcast({
        kind: "instruments",
        instruments: this.listMarketInstruments().map((instrument) => this.instrumentView(instrument)),
      });
    }

    if (getMarketDataMode() === "finnhub" && this.feedClient) {
      const allSymbols = [...this.instruments.keys()];
      this.feedClient.start(
        instruments.map((instrument) => instrument.symbol),
        this.providerMappingMap("finnhub"),
        this.providerEndpointMap("finnhub"),
      );
      this.krakenFeed?.start(
        [...this.instruments.values()].filter((state) => state.category === "CRYPTO").map((state) => state.symbol),
        this.providerMappingMap("kraken"),
      );
      this.binanceFeed?.start(
        [...this.instruments.values()].filter((state) => state.category === "CRYPTO").map((state) => state.symbol),
        this.providerMappingMap("binance"),
      );
      this.coinbaseFeed?.start(
        [...this.instruments.values()].filter((state) => state.category === "CRYPTO").map((state) => state.symbol),
        this.providerMappingMap("coinbase"),
      );
      this.massiveFeed?.start(
        [...this.instruments.values()].filter((state) => state.category === "STOCK").map((state) => state.symbol),
        this.providerMappingMap("massive"),
      );
      this.twelveDataFeed?.start(allSymbols, this.providerMappingMap("twelvedata"));
      this.oandaFeed?.start(
        [...this.instruments.values()].filter((state) => state.category === "FOREX").map((state) => state.symbol),
        this.providerMappingMap("oanda"),
      );
      this.eodhdFeed?.start(allSymbols, this.providerMappingMap("eodhd"), this.providerEndpointMap("eodhd"));
    }
  }

  private async seedHistory(symbols: string[]): Promise<void> {
    const mode = getMarketDataMode();
    const onCandles = (symbol: string, interval: CandleInterval, candles: Candle[]) => {
      const state = this.instruments.get(symbol);
      if (!state) return;
      state.sim.seedCandles(interval, candles);
      this.broadcast({ kind: "candles", symbol, interval, candles });
    };
    try {
      if (mode === "finnhub") {
        console.log("📊 Finnhub candle history will load on demand for each selected instrument and timeframe.");
        return;
      }
      if (mode === "simulation") {
        await seedCandleHistory(symbols, onCandles);
        return;
      }

      if (mode === "alphavantage") {
        await seedAlphavantageCandles(symbols, onCandles);
      } else {
        await seedCandleHistory(symbols, onCandles);
      }
    } catch (error) {
      console.warn("Historical candle seeding failed; simulated history remains active.", error);
    }
  }

  setLivePrice(
    symbol: string,
    price: number,
    volume?: number,
    timestamp?: number,
    metadata?: PriceUpdateMetadata,
  ): void {
    const normalizedSymbol = normalizeMarketSymbol(symbol);
    const state = this.instruments.get(normalizedSymbol);
    if (!state) return;
    if (!Number.isFinite(price) || price <= 0) return;
    const providerTimestamp = Number.isFinite(timestamp) && timestamp! > 0 ? timestamp! : null;
    const fetchedAt = metadata?.fetchedAt ?? Date.now();
    if (providerTimestamp != null && providerTimestamp > fetchedAt + 5_000) return;
    const previousTimestamp = this.marketDataTimestamps.get(normalizedSymbol) ?? 0;
    const previousRecord = this.marketDataRecords.get(normalizedSymbol);
    const incomingProvider = metadata?.provider ?? getMarketDataMode();
    const previousProvider = previousRecord?.provider ?? null;
    const incomingPriority = this.providerPriority(normalizedSymbol, incomingProvider);
    const previousPriority = previousProvider ? this.providerPriority(normalizedSymbol, previousProvider) : 0;
    const recoveringFinnhub = metadata?.provider === "finnhub" &&
      (previousProvider === "yahoo" || previousProvider === "coingecko");
    if (providerTimestamp != null && providerTimestamp < previousTimestamp && !recoveringFinnhub) return;
    if (
      previousProvider &&
      previousProvider !== incomingProvider &&
      incomingPriority > previousPriority &&
      !recoveringFinnhub
    ) return;
    if (providerTimestamp == null && previousTimestamp > 0) return;
    const previousFetch = this.lastMarketDataFetchAt.get(normalizedSymbol) ?? 0;
    if (providerTimestamp == null && fetchedAt < previousFetch) return;
    this.marketDataTimestamps.set(normalizedSymbol, providerTimestamp ?? 0);
    this.lastMarketDataFetchAt.set(normalizedSymbol, fetchedAt);

    const rebasedIntervals = state.sim.setPrice(price, volume);
    const quote = state.sim.getQuote();
    const changePct = metadata?.changePct ?? null;
    this.lastLiveQuotes.set(normalizedSymbol, {
      ...quote,
      time: providerTimestamp ?? 0,
      changePct,
    });
    this.recordMarketData(
      state,
      metadata?.provider ?? getMarketDataMode(),
      providerTimestamp,
      fetchedAt,
      metadata?.fallbackUsed ?? false,
      changePct,
    );
    for (const interval of rebasedIntervals) {
      this.broadcast({
        kind: "candles",
        symbol: normalizedSymbol,
        interval,
        candles: state.sim.getCandles(interval, 1_000),
      });
    }
  }

  async seedCandleInterval(symbol: string, interval: CandleInterval): Promise<void> {
    if (getMarketDataMode() !== "finnhub") return;
    const key = `${symbol}:${interval}`;
    this.broadcast({
      kind: "candle_history_status",
      status: { symbol, interval, state: "loading", source: "simulated" },
    });

    if (this.seededCandleIntervals.has(key)) {
      this.broadcast({
        kind: "candle_history_status",
        status: { symbol, interval, state: "ready", source: "finnhub" },
      });
      return;
    }

    let request = this.candleHistoryRequests.get(key);
    if (!request) {
      request = (async () => {
        try {
          const candles = await fetchCandles(symbol, interval, 300);
          if (!candles?.length) return "simulated" as const;
          const state = this.instruments.get(symbol);
          if (!state) return "simulated" as const;
          state.sim.seedCandles(interval, candles);
          this.broadcast({ kind: "candles", symbol, interval, candles });
          return "finnhub" as const;
        } catch (error) {
          console.warn(`Historical candle seeding failed for ${symbol} ${interval}; simulated history remains active.`, error);
          return "simulated" as const;
        }
      })();
      this.candleHistoryRequests.set(key, request);
    }

    const source = await request;
    if (source === "finnhub") this.seededCandleIntervals.add(key);
    else if (this.candleHistoryRequests.get(key) === request) this.candleHistoryRequests.delete(key);
    this.broadcast({
      kind: "candle_history_status",
      status: { symbol, interval, state: "ready", source },
    });
  }

  private startTicking(): void {
    if (this.tickTimer) return;
    const configured = Number(process.env.MARKET_TICK_MS ?? DEFAULT_TICK_MS);
    const intervalMs = Number.isFinite(configured) ? Math.max(250, configured) : DEFAULT_TICK_MS;
    this.tickTimer = setInterval(() => void this.tickAll(), intervalMs);
    this.tickTimer.unref?.();
  }

  /**
   * One serialized market pass. The old implementation launched async closes,
   * metric writes and persistence without awaiting them, allowing overlapping
   * ticks to double-settle positions and saturate PostgreSQL.
   */
  private async tickAll(): Promise<void> {
    if (this.tickRunning) return;
    this.tickRunning = true;
    const changedUsers = new Set<string>();
    const closeRequests: CloseRequest[] = [];

    try {
      // Advance each market once, then mark every open position once. The
      // previous nested instrument × position scan was O(I × P) per tick.
      for (const state of this.instruments.values()) this.tickMarket(state);
      await this.markOpenPositions(changedUsers, closeRequests);

      for (const request of closeRequests) {
        await userMutationMutex.runExclusive(request.userId, async () => {
          const closed = await this.closePositionInternal(
            request.userId,
            request.positionId,
            request.cfg,
            request.reason,
            false,
          );
          if (closed) changedUsers.add(request.userId);
        });
      }

      await this.stopOutPass(changedUsers);

      this.tickCount += 1;

      // Every 5 ticks (~5s), broadcast the full instrument list with live
      // prices to every connected client. This ensures the watchlist, trade
      // panel, and market-status banner stay fresh even if a per-symbol
      // subscription races during StrictMode double-invoke in development.
      if (this.tickCount % 5 === 0) {
        this.broadcast({
          kind: "instruments",
          instruments: this.listMarketInstruments().map((state) => this.instrumentView(state)),
        });
      }

      const persistEvery = Math.max(
        1,
        Number(process.env.POSITION_PERSIST_EVERY_TICKS ?? DEFAULT_PERSIST_EVERY_TICKS) ||
          DEFAULT_PERSIST_EVERY_TICKS,
      );
      const shouldPersist = this.tickCount % persistEvery === 0;

      // Read all changed users in batches and broadcast live metrics. Durable
      // projections are checkpointed with positions instead of issuing one
      // read + one write per user every second.
      await this.recomputeAndBroadcastMetricsBatch(changedUsers, shouldPersist);

      if (shouldPersist) await this.persistOpenPositions();
    } catch (error) {
      console.error("Market tick failed:", error);
    } finally {
      this.tickRunning = false;
    }
  }

  private tickMarket(state: InstrumentState): void {
    const now = Date.now();
    this.publishMarketStatusIfChanged(state, now);
    const currentQuote = this.quoteFor(state);
    if (this.fallbackFeed) {
      if (this.shouldUseFallback(state)) this.fallbackFeed.activate(state.symbol);
      else this.fallbackFeed.deactivate(state.symbol);
    }
    if (
      !currentQuote.marketHours.isOpen ||
      (getMarketDataMode() !== "simulation" && !currentQuote.marketHours.canTrade)
    ) {
      this.broadcast({ kind: "quote", quote: currentQuote });
      return;
    }
    if (getMarketDataMode() === "simulation") {
      this.marketDataTimestamps.set(state.symbol, now);
    }
    const { updatedIntervals } = state.sim.tick();
    if (getMarketDataMode() === "simulation") {
      this.recordMarketData(state, "simulation", null, now, false, state.sim.getQuote().changePct);
    }
    const quote = this.quoteFor(state);
    this.broadcast({ kind: "quote", quote });

    for (const interval of updatedIntervals) {
      const latest = state.sim.getCandles(interval, 1)[0];
      if (latest) this.broadcast({ kind: "candle", symbol: state.symbol, interval, candle: latest });
    }
  }

  /** Mark each open position exactly once per market pass: O(P), not O(I × P). */
  private async markOpenPositions(
    changedUsers: Set<string>,
    closeRequests: CloseRequest[],
  ): Promise<void> {
    for (const [userId, positions] of this.openPositions) {
      // Resolve user settings ONCE per user per tick (cached 5s inside).
      let userSpreadMarkup = 0;
      let userPnlPercent = 0;
      try {
        const userSettings = await resolveUserSettings(userId);
        userSpreadMarkup = userSettings.pnl.spreadMarkupPips;
        userPnlPercent = userSettings.pnl.pnlAdjustmentPercent;
      } catch {
        /* settings resolution failure — use base rates */
      }

      for (let index = 0; index < positions.length; index += 1) {
        const position = positions[index];
        const state = this.instruments.get(position.symbol);
        if (!state) continue;

        const cfg = this.cfg(state);
        const quote = this.quoteFor(state);
        const canExecute = this.canExecuteMarket(state);
        let markRate = quote.marketHours.isOpen && !canExecute
          ? position.currentRate
          : state.sim.rateFor(position.side === "BUY" ? "SELL" : "BUY");
        const pnlPercent = userPnlPercent;

        // Apply spread markup for this user.
        if (userSpreadMarkup > 0) {
          const pipShift = Number(cfg.pipSize) * userSpreadMarkup;
          markRate = position.side === "BUY" ? markRate - pipShift : markRate + pipShift;
        }

        const withSwap = accrueSwap(position, cfg);
        const marked = markPosition(withSwap, markRate, cfg, Date.now(), canExecute);
        // Recompute the P/L percentage adjustment from gross (never
        // accumulated — see applyPnlAdjustment).
        marked.position = applyPnlAdjustment(marked.position, pnlPercent);

        positions[index] = marked.position;
        changedUsers.add(userId);

        if (marked.shouldClose) {
          closeRequests.push({
            userId,
            positionId: marked.position.id,
            cfg,
            reason: marked.closeReason ?? "SYSTEM",
          });
        } else {
          this.broadcast({ kind: "position", userId, position: this.toView(marked.position, cfg) });
        }
      }
    }
  }

  /** Persist live marks in bounded retry-safe transactions; closed rows are never overwritten. */
  private async persistOpenPositions(): Promise<void> {
    const positions = Array.from(this.openPositions.values()).flat();
    const chunkSize = 25;

    for (let offset = 0; offset < positions.length; offset += chunkSize) {
      const chunk = positions.slice(offset, offset + chunkSize);
      try {
        await withSerializableRetry(
          async (tx) => {
            for (const position of chunk) {
              await tx.position.updateMany({
                where: { id: position.id, status: "OPEN" },
                data: {
                  currentRate: decimal(position.currentRate),
                  swap: decimal(position.swap),
                  profit: decimal(position.profit),
                  adminPnlAdjustment: decimal(position.adminPnlAdjustment),
                  netProfit: decimal(position.netProfit),
                  marginUsed: decimal(position.marginUsed),
                  appliedLeverage: position.appliedLeverage,
                  lastQuoteToAccountRate: position.lastQuoteToAccountRate,
                  swapAccruedAt: new Date(position.lastSwapMs ?? Date.now()),
                },
              });
            }
          },
          { operation: `open-position checkpoint ${Math.floor(offset / chunkSize) + 1}` },
        );
      } catch (error) {
        console.warn("Failed to persist an open-position batch after retries:", error);
      }
    }
  }

  private async stopOutPass(changedUsers: Set<string>): Promise<void> {
    this.stopOutTickCount += 1;
    // Safety net for the in-memory gate below: it assumes balance ≥ locked
    // margin (enforced by free-funds checks on withdrawals). A periodic
    // forced full pass catches any drift from that invariant.
    const forceFull = this.stopOutTickCount % 10 === 0;
    for (const userId of Array.from(this.openPositions.keys())) {
      if (!forceFull) {
        // Pre-filter on in-memory marks: margin level = (balance + floating) /
        // margin ≥ 1 + floating/margin whenever balance ≥ margin, so the level
        // can only sit under STOP_OUT_LEVEL_PERCENT when floating is deeply negative
        // relative to locked margin. Skipping the safe majority removes two
        // DB round-trips per user per tick for every account nowhere near a
        // stop-out.
        const positions = this.openPositions.get(userId) ?? [];
        let floating = money(0);
        let marginTotal = money(0);
        for (const position of positions) {
          floating = floating.add(position.netProfit);
          const state = this.instruments.get(position.symbol);
          if (state) {
            marginTotal = marginTotal.add(marginForPosition(position, this.cfg(state).marginPerLot));
          }
        }
        if (!marginTotal.isZero() && floating.gte(marginTotal.mul(-STOP_OUT_LEVEL_PERCENT / 100))) continue;
      }
      await userMutationMutex.runExclusive(userId, async () => {
        let guard = 0;
        while (guard < MAX_STOP_OUT_CLOSES_PER_PASS) {
          const positions = this.openPositions.get(userId) ?? [];
          if (positions.length === 0) break;

          const metrics = await this.calculateMetrics(userId);
          if (metrics.margin <= 0 || (metrics.marginLevel ?? Number.POSITIVE_INFINITY) >= STOP_OUT_LEVEL_PERCENT) {
            break;
          }

          const executable = positions.filter((position) => {
            const state = this.instruments.get(position.symbol);
            return state != null && this.canExecuteMarket(state);
          });
          if (executable.length === 0) break;
          const worst = executable.reduce((candidate, position) =>
            position.netProfit.lessThan(candidate.netProfit) ? position : candidate,
          );
          const state = this.instruments.get(worst.symbol);
          if (!state) break;

          const cfg = this.cfg(state);
          const rate = state.sim.rateFor(worst.side === "BUY" ? "SELL" : "BUY");
          const index = positions.findIndex((position) => position.id === worst.id);
          if (index < 0) break;
          // Same dealer P/L adjustment the tick loop applies, so the booked close
          // matches the last displayed net P&L.
          positions[index] = applyPnlAdjustment(
            markPosition(accrueSwap(worst, cfg), rate, cfg).position,
            await pnlPercentForUser(userId),
          );

          console.warn(
            `Stop-out closing ${worst.symbol} ${worst.side}; margin level ${metrics.marginLevel?.toFixed(1)}%.`,
          );
          const closed = await this.closePositionInternal(userId, worst.id, cfg, "STOP_OUT", false);
          if (!closed) break;
          changedUsers.add(userId);
          guard += 1;
        }
      });
    }
  }

  async openPositionReq(input: OpenPositionInput): Promise<OpenPositionResult> {
    return userMutationMutex.runExclusive(input.userId, async () => {
      const symbol = input.symbol.trim().toUpperCase();
      const state = this.instruments.get(symbol);
      if (!state) throw new TradingError(`Unknown instrument: ${symbol}`, "VALIDATION");
      const requestFingerprint = fingerprintOpenRequest(input);
      const replay = await prisma.position.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: input.userId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (replay) {
        if (replay.requestFingerprint !== requestFingerprint) {
          throw new TradingError("Idempotency key is already in use.", "CONFLICT");
        }
        const replayedPosition = this.toPosition(replay);
        const view = { ...this.toView(replayedPosition, this.cfg(state)), status: replay.status };
        return { position: view, metrics: await this.calculateMetrics(input.userId), replayed: true };
      }

      const reconciliationBlock = await isUserBlocked(input.userId, "TRADE");
      if (reconciliationBlock) {
        throw new TradingError(
          "Trading is blocked while an account discrepancy is under reconciliation review.",
          "BLOCKED",
        );
      }

      // Resolve per-user/group settings (trading enabled, category access, max lots).
      const policy = await loadTradingRiskPolicy();
      const userSettings = await resolveUserSettings(input.userId);
      if (!userSettings.trading.enabled) {
        throw new TradingError("Trading is currently disabled for this account.", "BLOCKED");
      }
      if (!userSettings.trading.allowedCategories.includes(state.category)) {
        throw new TradingError(`Trading ${state.category} instruments is not enabled for this account.`, "BLOCKED");
      }
      const lotLimits = effectiveLotSizeLimits(
        policy.lotLimits[state.category],
        userSettings.trading.maxOrderLots,
        policy.maxOrderLots,
        configuredMaxPositionLots(),
      );
      if (!lotLimits.available) {
        throw new TradingError(`Order volume is unavailable for ${state.category} under the configured lot limits.`, "BLOCKED");
      }
      if (input.volume < lotLimits.minimumLots || input.volume > lotLimits.maximumLots) {
        throw new TradingError(
          `Order volume must be between ${lotLimits.minimumLots} and ${lotLimits.maximumLots} lots for ${state.category}.`,
          "BLOCKED",
        );
      }
      const executableQuote = this.quoteFor(state);
      const staleDecision = staleQuoteDecision(
        executableQuote.marketHours,
        executableQuote.time,
        Date.now(),
      );
      if (!staleDecision.allowed || !this.hasValidQuote(executableQuote)) {
        const message = !staleDecision.allowed && staleDecision.reason === "MARKET_CLOSED"
          ? `The ${state.symbol} market is closed. New orders resume at the next session.`
          : "No quote is available. Wait for live data.";
        throw new TradingError(
          message,
          "BLOCKED",
        );
      }
      // Apply spread markup per user/group + commission override.
      const spreadMarkupPips = userSettings.pnl.spreadMarkupPips;
      const effectiveAsk = spreadMarkupPips > 0
        ? executableQuote.ask + Number(state.pipSize) * spreadMarkupPips
        : executableQuote.ask;
      const effectiveBid = spreadMarkupPips > 0
        ? executableQuote.bid - Number(state.pipSize) * spreadMarkupPips
        : executableQuote.bid;

      const cfg = this.cfg(state);
      // Override commission rate if user/group has a custom rate.
      if (userSettings.pnl.commissionPerLotOverride != null) {
        cfg.commissionPerLot = new Decimal(userSettings.pnl.commissionPerLotOverride);
      }

      const entryRate = input.side === "BUY" ? effectiveAsk : effectiveBid;
      this.validateOpenInput(input, entryRate);
      if (input.type === "STRIKE" && input.leverage != null) {
        throw new TradingError("Leverage can only be set on CFD orders.", "VALIDATION");
      }
      if (input.type === "CFD" && !cfg.quoteToAccountRate?.gt(0)) {
        throw new TradingError(
          "Quote-currency conversion to USD is unavailable. Wait for fresh conversion-market data.",
          "BLOCKED",
        );
      }
      const leverageSettings = input.type === "CFD"
        ? applyUserLeverageOverrides(await resolveEffectiveLeverage(symbol), userSettings.trading, state.category)
        : null;
      if (leverageSettings?.contractSize && !leverageSettings.contractSize.eq(cfg.contractSize)) {
        throw new TradingError("Instrument contract terms changed. Refresh the terminal and retry.", "CONFLICT");
      }
      let appliedLeverage: Prisma.Decimal | null = null;
      if (leverageSettings) {
        try {
          appliedLeverage = leverageForOrder(leverageSettings, input.leverage);
        } catch (error) {
          if (error instanceof LeverageSettingsError) {
            const code = error.status === 409 ? "CONFLICT" : error.status === 400 ? "VALIDATION" : "BLOCKED";
            throw new TradingError(error.message, code);
          }
          throw error;
        }
      }
      const opened = openPosition({
        userId: input.userId,
        instrument: cfg,
        side: input.side,
        volume: input.volume,
        type: input.type,
        strikeRate: input.strikeRate,
        expiryMinutes: input.expiryMinutes,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        marketRate: entryRate,
        leverage: appliedLeverage,
      });

      // Immediately mark at the opposite dealing side so the UI and account
      // reflect spread cost from the moment the position opens.
      // Apply spread markup to the re-mark rate too (consistent with open).
      const baseCloseSide = staleDecision.useStalePrice
        ? input.side === "BUY" ? executableQuote.bid : executableQuote.ask
        : state.sim.rateFor(input.side === "BUY" ? "SELL" : "BUY");
      const closeSideRate = spreadMarkupPips > 0
        ? (input.side === "BUY" ? baseCloseSide - Number(state.pipSize) * spreadMarkupPips : baseCloseSide + Number(state.pipSize) * spreadMarkupPips)
        : baseCloseSide;
      const position = markPosition(opened.position, closeSideRate, cfg).position;
      const requiredCash = opened.margin.add(opened.commissionTotal);
      const minimumTradeEntryAmount = configuredMinimumTradeEntryAmount();
      if (!isMinimumTradeEntryAmountMet(requiredCash, minimumTradeEntryAmount)) {
        throw new TradingError(
          `The minimum cash required to open a trade is USD ${minimumTradeEntryAmount.toFixed(2)} (margin plus commission).`,
          "VALIDATION",
        );
      }

      const persisted = await withSerializableRetry(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`position:${input.userId}:${input.idempotencyKey}`}))`;
          const concurrentReplay = await tx.position.findUnique({
            where: {
              userId_idempotencyKey: {
                userId: input.userId,
                idempotencyKey: input.idempotencyKey,
              },
            },
          });
          if (concurrentReplay) {
            if (concurrentReplay.requestFingerprint !== requestFingerprint) {
              throw new TradingError("Idempotency key is already in use.", "CONFLICT");
            }
            return { record: concurrentReplay, replayed: true };
          }

          if (input.type === "CFD" && leverageSettings) {
            const currentLeverage = applyUserLeverageOverrides(
              await resolveEffectiveLeverage(symbol, tx),
              userSettings.trading,
              state.category,
            );
            let currentOrderLeverage: Prisma.Decimal | null;
            try {
              currentOrderLeverage = leverageForOrder(currentLeverage, input.leverage);
            } catch (error) {
              if (error instanceof LeverageSettingsError) {
                throw new TradingError("Leverage settings changed while the order was being placed. Review the ticket and retry.", "CONFLICT");
              }
              throw error;
            }
            const ratioUnchanged = currentOrderLeverage?.eq(appliedLeverage ?? new Decimal(0))
              ?? appliedLeverage === null;
            const contractSizeUnchanged = currentLeverage.contractSize?.eq(leverageSettings.contractSize ?? new Decimal(0))
              ?? leverageSettings.contractSize === null;
            if (
              currentLeverage.enabled !== leverageSettings.enabled ||
              !ratioUnchanged ||
              !contractSizeUnchanged
            ) {
              throw new TradingError("Leverage settings changed while the order was being placed. Review the ticket and retry.", "CONFLICT");
            }
          }

          const currentTradingPolicy = await loadTradingRiskPolicy(tx);
          const currentLotLimits = effectiveLotSizeLimits(
            currentTradingPolicy.lotLimits[state.category],
            userSettings.trading.maxOrderLots,
            currentTradingPolicy.maxOrderLots,
            configuredMaxPositionLots(),
          );
          if (
            !currentLotLimits.available ||
            input.volume < currentLotLimits.minimumLots ||
            input.volume > currentLotLimits.maximumLots
          ) {
            throw new TradingError("Lot-size settings changed while the order was being placed. Review the ticket and retry.", "CONFLICT");
          }

          const balances = await userLedgerBalances(tx, input.userId, "USD");
          if (balances.available.lessThan(requiredCash)) {
            throw new TradingError("Insufficient free margin.", "INSUFFICIENT_FUNDS");
          }

          const created = await tx.position.create({
            data: {
              userId: input.userId,
              symbol,
              type: input.type,
              side: input.side,
              volume: new Decimal(position.volume.toFixed(4)),
              openRate: decimal(position.openRate),
              strikeRate: position.strikeRate != null ? decimal(position.strikeRate) : null,
              currentRate: decimal(position.currentRate),
              stopLoss: position.stopLoss != null ? decimal(position.stopLoss) : null,
              takeProfit: position.takeProfit != null ? decimal(position.takeProfit) : null,
              swap: decimal(position.swap),
              commission: decimal(position.commission),
              tradingCommission: decimal(position.tradingCommission),
              profit: decimal(position.profit),
              adminPnlAdjustment: decimal(position.adminPnlAdjustment),
              netProfit: decimal(position.netProfit),
              marginUsed: decimal(position.marginUsed),
              appliedLeverage: position.appliedLeverage,
              appliedContractSize: position.appliedContractSize,
              lastQuoteToAccountRate: position.lastQuoteToAccountRate,
              appliedPipSize: position.appliedPipSize,
              appliedPipValue: position.appliedPipValue,
              status: "OPEN",
              openedAt: new Date(position.openedAtMs),
              openedTill: position.openedTillMs != null ? new Date(position.openedTillMs) : null,
              swapAccruedAt: new Date(position.lastSwapMs ?? position.openedAtMs),
              idempotencyKey: input.idempotencyKey,
              requestFingerprint,
            },
          });
          await postLedgerTransaction(tx, {
            reference: `MARGIN_RESERVATION:${created.id}`,
            kind: "MARGIN_RESERVATION",
            description: `${symbol} margin reservation`,
            userId: input.userId,
            sourceType: "Position",
            sourceId: created.id,
            lines: [
              { accountId: balances.accounts.available.id, direction: "DEBIT", amount: opened.margin, asset: "USD" },
              { accountId: balances.accounts.margin.id, direction: "CREDIT", amount: opened.margin, asset: "USD" },
            ],
          });
          if (opened.commissionTotal.greaterThan(0)) {
            const commissionRevenue = await ensureSystemAccount(tx, "COMMISSION_REVENUE");
            await postLedgerTransaction(tx, {
              reference: `COMMISSION:${created.id}`,
              kind: "COMMISSION",
              description: `${symbol} opening commission`,
              userId: input.userId,
              sourceType: "Position",
              sourceId: created.id,
              lines: [
                { accountId: balances.accounts.available.id, direction: "DEBIT", amount: opened.commissionTotal, asset: "USD" },
                { accountId: commissionRevenue.id, direction: "CREDIT", amount: opened.commissionTotal, asset: "USD" },
              ],
            });
            await tx.transaction.create({
              data: {
                userId: input.userId,
                type: "COMMISSION",
                status: "COMPLETED",
                amount: opened.commissionTotal.neg(),
                asset: "USD",
                description: `${symbol} opening commission`,
                reference: `COMMISSION-${created.id}`,
              },
            });
          }
          const spotMarketValueUsd = await this.spotMarketValueUsdForUser(tx, input.userId);
          await refreshLedgerProjections(
            tx,
            input.userId,
            "USD",
            undefined,
            { spotMarketValueUsd },
          );
          await appendAuditEvent(tx, {
            actorId: input.userId,
            action: "POSITION_OPENED",
            entityType: "Position",
            entityId: created.id,
            metadata: {
              symbol,
              side: input.side,
              type: input.type,
              volume: input.volume.toString(),
              margin: opened.margin.toFixed(8),
              appliedLeverage: position.appliedLeverage?.toString() ?? null,
              commission: opened.commissionTotal.toFixed(8),
              stalePriceOverride: staleDecision.useStalePrice
                ? {
                    acknowledged: true,
                    marketStatus: executableQuote.marketHours.state,
                    quoteTimestamp: executableQuote.time,
                    quoteAgeMs: Math.max(0, Date.now() - executableQuote.time),
                    entryRate: entryRate.toFixed(8),
                  }
                : null,
              simulation: true,
            },
          });
          await tx.notification.create({
            data: {
              userId: input.userId,
              type: "TRADE_OPENED",
              title: "Trade opened",
              body: `${input.side === "BUY" ? "Buy" : "Sell"} ${input.volume.toFixed(2)} ${symbol} at ${position.openRate.toFixed(cfg.digits)}${staleDecision.useStalePrice ? " using the last known quote." : "."}`,
              metadata: {
                positionId: created.id,
                symbol,
                side: input.side,
                type: input.type,
                volume: input.volume,
                stalePriceOverride: staleDecision.useStalePrice,
              },
            },
          });
          return { record: created, replayed: false };
        },
        { operation: `open position ${input.userId}:${input.idempotencyKey}` },
      );

      if (persisted.replayed) {
        const replayedPosition = this.toPosition(persisted.record);
        const replayedView = {
          ...this.toView(replayedPosition, cfg),
          status: persisted.record.status,
        };
        return {
          position: replayedView,
          metrics: await this.calculateMetrics(input.userId),
          replayed: true,
        };
      }

      position.id = persisted.record.id;
      const positions = this.openPositions.get(input.userId) ?? [];
      positions.push(position);
      this.openPositions.set(input.userId, positions);

      const metrics = await this.recomputeAndBroadcastMetrics(input.userId);
      const view = this.toView(position, cfg);
      this.broadcast({ kind: "position", userId: input.userId, position: view });
      return { position: view, metrics, replayed: false };
    });
  }

  /** Simulation-only dealer control. Adjusts floating P/L and records the operator reason. */
  async adminAdjustPositionPnl(input: {
    actorId: string;
    positionId: string;
    targetProfit: number;
    reason: string;
  }): Promise<OpenPositionResult> {
    if (!Number.isFinite(input.targetProfit) || Math.abs(input.targetProfit) > 1_000_000) {
      throw new TradingError("Target P/L must be a finite amount between -1,000,000 and 1,000,000.", "VALIDATION");
    }
    const reason = input.reason.trim();
    if (reason.length < 5 || reason.length > 500) {
      throw new TradingError("An operator reason between 5 and 500 characters is required.", "VALIDATION");
    }

    const durable = await prisma.position.findUnique({
      where: { id: input.positionId },
      select: { userId: true, status: true, symbol: true },
    });
    if (!durable || durable.status !== "OPEN") {
      throw new TradingError("The position is not open.", "CONFLICT");
    }

    return userMutationMutex.runExclusive(durable.userId, async () => {
      const positions = this.openPositions.get(durable.userId) ?? [];
      const index = positions.findIndex((position) => position.id === input.positionId);
      if (index < 0) throw new TradingError("The open position is not loaded by the execution engine.", "CONFLICT");
      const current = positions[index];
      const state = this.instruments.get(current.symbol);
      if (!state) throw new TradingError("The position instrument is unavailable.", "CONFLICT");
      const cfg = this.cfg(state);
      const targetProfit = money(input.targetProfit);
      const unadjustedProfit = current.profit.sub(current.adminPnlAdjustment);
      const adjustment = money(targetProfit.sub(unadjustedProfit));
      const candidate = markPosition(
        { ...current, adminPnlAdjustment: adjustment },
        current.currentRate,
        cfg,
      ).position;

      await withSerializableRetry(
        async (tx) => {
          const update = await tx.position.updateMany({
            where: { id: input.positionId, userId: durable.userId, status: "OPEN" },
            data: {
              adminPnlAdjustment: adjustment,
              profit: candidate.profit,
              netProfit: candidate.netProfit,
              currentRate: decimal(candidate.currentRate),
            },
          });
          if (update.count !== 1) throw new TradingError("The position changed before the adjustment was applied.", "CONFLICT");
          const spotMarketValueUsd = await this.spotMarketValueUsdForUser(tx, durable.userId);
          await refreshLedgerProjections(
            tx,
            durable.userId,
            "USD",
            undefined,
            { writeWallet: false, spotMarketValueUsd },
          );
          await appendAuditEvent(tx, {
            actorId: input.actorId,
            action: "POSITION_PNL_ADJUSTED",
            entityType: "Position",
            entityId: input.positionId,
            metadata: {
              userId: durable.userId,
              symbol: current.symbol,
              previousAdjustment: current.adminPnlAdjustment.toFixed(8),
              targetProfit: targetProfit.toFixed(8),
              adjustment: adjustment.toFixed(8),
              resultingProfit: candidate.profit.toFixed(8),
              resultingNetProfit: candidate.netProfit.toFixed(8),
              reason,
              simulation: true,
            },
          });
        },
        { operation: `admin P/L adjustment ${input.positionId}` },
      );

      positions[index] = candidate;
      const view = this.toView(candidate, cfg);
      this.broadcast({ kind: "position", userId: durable.userId, position: view });
      const metrics = await this.recomputeAndBroadcastMetrics(durable.userId);
      return { position: view, metrics };
    });
  }

  /** Simulation-only dealer control. Closes an open position with an audited operator reason. */
  async adminClosePosition(input: {
    actorId: string;
    positionId: string;
    reason: string;
  }): Promise<OpenPositionResult> {
    const reason = input.reason.trim();
    if (reason.length < 5 || reason.length > 500) {
      throw new TradingError("An operator reason between 5 and 500 characters is required.", "VALIDATION");
    }
    const durable = await prisma.position.findUnique({
      where: { id: input.positionId },
      select: { userId: true, status: true },
    });
    if (!durable || durable.status !== "OPEN") throw new TradingError("The position is not open.", "CONFLICT");

    return userMutationMutex.runExclusive(durable.userId, async () => {
      const positions = this.openPositions.get(durable.userId) ?? [];
      const index = positions.findIndex((position) => position.id === input.positionId);
      if (index < 0) throw new TradingError("The open position is not loaded by the execution engine.", "CONFLICT");
      const current = positions[index];
      const state = this.instruments.get(current.symbol);
      if (!state) throw new TradingError("The position instrument is unavailable.", "CONFLICT");
      const cfg = this.cfg(state);
      const quote = this.quoteFor(state);
      const useLastPositionMark = !quote.marketHours.canTrade;
      const closeRate = useLastPositionMark
        ? current.currentRate
        : state.sim.rateFor(current.side === "BUY" ? "SELL" : "BUY");
      if (!Number.isFinite(closeRate) || closeRate <= 0) {
        throw new TradingError("No valid last position price is available for this close.", "BLOCKED");
      }
      const marketOverride: CloseMarketOverride | undefined = useLastPositionMark
        ? {
            pricing: "LAST_POSITION_MARK",
            marketStatus: quote.marketHours.state,
            quoteTimestamp: quote.time > 0 ? quote.time : null,
            quoteAgeMs: quote.time > 0 ? Math.max(0, Date.now() - quote.time) : null,
            closeRate: closeRate.toFixed(8),
            authorizedBy: "ADMIN",
          }
        : undefined;
      // Same dealer P/L adjustment the tick loop applies, so the booked close
      // matches the last displayed net P&L.
      positions[index] = applyPnlAdjustment(
        markPosition(accrueSwap(current, cfg), closeRate, cfg).position,
        await pnlPercentForUser(durable.userId),
      );
      const closed = await this.closePositionInternal(
        durable.userId,
        input.positionId,
        cfg,
        "ADMIN",
        true,
        input.actorId,
        reason,
        { allowNonExecutableMarket: "ADMIN", marketOverride },
      );
      if (!closed) throw new TradingError("The position was already closed.", "CONFLICT");
      return closed;
    });
  }

  async closePositionReq(
    userId: string,
    positionId: string,
  ): Promise<OpenPositionResult | null> {
    return userMutationMutex.runExclusive(userId, async () => {
      const positions = this.openPositions.get(userId);
      const index = positions?.findIndex((position) => position.id === positionId) ?? -1;
      if (!positions || index < 0) return null;

      const current = positions[index];
      const state = this.instruments.get(current.symbol);
      if (!state) return null;
      const quote = this.quoteFor(state);
      const staleDecision = staleQuoteDecision(
        quote.marketHours,
        quote.time,
        Date.now(),
      );
      if (!staleDecision.allowed || !this.hasValidQuote(quote)) {
        const message = !staleDecision.allowed && staleDecision.reason === "MARKET_CLOSED"
          ? "This position cannot be closed while its market is closed."
          : "No quote is available. Wait for live data.";
        throw new TradingError(
          message,
          "BLOCKED",
        );
      }
      const cfg = this.cfg(state);
      const closeRate = staleDecision.useStalePrice
        ? current.currentRate
        : state.sim.rateFor(current.side === "BUY" ? "SELL" : "BUY");
      const marketOverride: CloseMarketOverride | undefined = staleDecision.useStalePrice
        ? {
            pricing: "LAST_POSITION_MARK",
            marketStatus: quote.marketHours.state,
            quoteTimestamp: quote.time,
            quoteAgeMs: Math.max(0, Date.now() - quote.time),
            closeRate: closeRate.toFixed(8),
            authorizedBy: "SYSTEM",
          }
        : undefined;
      // Same dealer P/L adjustment the tick loop applies, so the booked close
      // matches the last displayed net P&L.
      positions[index] = applyPnlAdjustment(
        markPosition(accrueSwap(current, cfg), closeRate, cfg).position,
        await pnlPercentForUser(userId),
      );
      return this.closePositionInternal(
        userId,
        positionId,
        cfg,
        "MANUAL",
        true,
        userId,
        null,
        staleDecision.useStalePrice
          ? { marketOverride }
          : undefined,
      );
    });
  }

  async updatePositionProtectionReq(
    userId: string,
    positionId: string,
    stopLoss: number | null,
    takeProfit: number | null,
  ): Promise<OpenPositionResult | null> {
    return userMutationMutex.runExclusive(userId, async () => {
      const positions = this.openPositions.get(userId);
      const index = positions?.findIndex((position) => position.id === positionId) ?? -1;
      if (!positions || index < 0) return null;

      const current = positions[index];
      if (current.type !== "CFD") {
        throw new TradingError("Stop-loss and take-profit can only be changed on CFD positions.", "VALIDATION");
      }
      const state = this.instruments.get(current.symbol);
      if (!state) throw new TradingError("The position instrument is unavailable.", "CONFLICT");

      const userSettings = await resolveUserSettings(userId);
      const closeSide = current.side === "BUY" ? "SELL" : "BUY";
      const baseMarkRate = state.sim.rateFor(closeSide);
      const markup = Number(state.pipSize) * userSettings.pnl.spreadMarkupPips;
      const markRate = current.side === "BUY" ? baseMarkRate - markup : baseMarkRate + markup;
      const cfg = this.cfg(state);
      const normalizedStopLoss = stopLoss == null ? null : Number(stopLoss.toFixed(cfg.digits));
      const normalizedTakeProfit = takeProfit == null ? null : Number(takeProfit.toFixed(cfg.digits));
      const validationError = protectionLevelError(
        current.side,
        normalizedStopLoss,
        normalizedTakeProfit,
        markRate,
        "current market price",
      );
      if (validationError) throw new TradingError(validationError, "VALIDATION");

      await withSerializableRetry(
        async (tx) => {
          const update = await tx.position.updateMany({
            where: { id: positionId, userId, status: "OPEN", type: "CFD" },
            data: {
              stopLoss: normalizedStopLoss == null ? null : decimal(normalizedStopLoss),
              takeProfit: normalizedTakeProfit == null ? null : decimal(normalizedTakeProfit),
            },
          });
          if (update.count !== 1) {
            throw new TradingError("The position changed before its protection levels were saved.", "CONFLICT");
          }
          await appendAuditEvent(tx, {
            actorId: userId,
            action: "POSITION_PROTECTION_UPDATED",
            entityType: "Position",
            entityId: positionId,
            metadata: {
              symbol: current.symbol,
              side: current.side,
              previousStopLoss: current.stopLoss,
              previousTakeProfit: current.takeProfit,
              stopLoss: normalizedStopLoss,
              takeProfit: normalizedTakeProfit,
            },
          });
        },
        { operation: `position protection update ${positionId}` },
      );

      const updated = { ...positions[index], stopLoss: normalizedStopLoss, takeProfit: normalizedTakeProfit };
      positions[index] = updated;
      const view = this.toView(updated, cfg);
      this.broadcast({ kind: "position", userId, position: view });
      return { position: view, metrics: await this.calculateMetrics(userId) };
    });
  }

  /** Caller must hold the user's mutation lock. */
  private async closePositionInternal(
    userId: string,
    positionId: string,
    cfg: InstrumentCfg,
    reason: string,
    recomputeAfter: boolean,
    actorId: string | null = null,
    operatorNote: string | null = null,
    options: { allowNonExecutableMarket?: "ADMIN"; marketOverride?: CloseMarketOverride } = {},
  ): Promise<OpenPositionResult | null> {
    const positions = this.openPositions.get(userId);
    const index = positions?.findIndex((position) => position.id === positionId) ?? -1;
    if (!positions || index < 0) return null;
    const position = positions[index];
    const state = this.instruments.get(position.symbol);
    const quote = state ? this.quoteFor(state) : null;
    const canOverrideMarket = options.allowNonExecutableMarket === "ADMIN";
    if (!state || (!quote || !this.canExecuteMarket(state, quote)) && !canOverrideMarket) {
      throw new TradingError("This position cannot be closed while its market is closed or no valid price is available.", "BLOCKED");
    }

    const margin = marginForPosition(position, cfg.marginPerLot);
    const allInNet = position.netProfit;
    const closedAt = new Date();

    const closed = await withSerializableRetry(
      async (tx) => {
        const update = await tx.position.updateMany({
          where: { id: positionId, userId, status: "OPEN" },
          data: {
            status: "CLOSED",
            currentRate: decimal(position.currentRate),
            swap: decimal(position.swap),
            profit: decimal(position.profit),
            netProfit: decimal(allInNet),
            lastQuoteToAccountRate: position.lastQuoteToAccountRate,
            swapAccruedAt: new Date(position.lastSwapMs ?? closedAt.getTime()),
            closeReason: reason,
            closedAt,
          },
        });
        if (update.count !== 1) return { closed: false, legacyMarginRelease: null };

        const balances = await userLedgerBalances(tx, userId, "USD");
        let legacyMarginRelease: {
          expected: string;
          released: string;
          shortfall: string;
        } | null = null;
        const marginReservation = await tx.ledgerTransaction.findUnique({
          where: { reference: `MARGIN_RESERVATION:${positionId}` },
          select: { id: true },
        });
        if (marginReservation) {
          await reverseLedgerTransaction(tx, {
            originalReference: `MARGIN_RESERVATION:${positionId}`,
            reversalReference: `MARGIN_RELEASE:${positionId}`,
            description: `${position.symbol} margin release`,
            createdBy: actorId ?? userId,
          });
        } else {
          const releaseAmount = boundedLegacyMarginRelease(margin, balances.margin);
          const shortfall = money(margin.sub(releaseAmount));
          if (releaseAmount.greaterThan(0)) {
            await postLedgerTransaction(tx, {
              reference: `MARGIN_RELEASE:${positionId}`,
              kind: "REVERSAL",
              description: `${position.symbol} migrated margin release`,
              userId,
              sourceType: "Position",
              sourceId: positionId,
              metadata: {
                migratedOpeningBalance: true,
                expectedMargin: margin.toFixed(8),
                releasedMargin: releaseAmount.toFixed(8),
                shortfall: shortfall.toFixed(8),
              },
              lines: [
                { accountId: balances.accounts.margin.id, direction: "DEBIT", amount: releaseAmount, asset: "USD" },
                { accountId: balances.accounts.available.id, direction: "CREDIT", amount: releaseAmount, asset: "USD" },
              ],
            });
          }
          if (shortfall.greaterThan(0)) {
            legacyMarginRelease = {
              expected: margin.toFixed(8),
              released: releaseAmount.toFixed(8),
              shortfall: shortfall.toFixed(8),
            };
          }
        }

        if (!position.profit.isZero()) {
          const contra = await ensureSystemAccount(
            tx,
            position.profit.isPositive() ? "TRADING_PNL_EXPENSE" : "TRADING_PNL_REVENUE",
          );
          const amount = position.profit.abs();
          await postLedgerTransaction(tx, {
            reference: `TRADING_PNL:${positionId}`,
            kind: "TRADING_PNL",
            description: `${position.symbol} ${reason.toLowerCase()} realized P&L`,
            userId,
            sourceType: "Position",
            sourceId: positionId,
            metadata: { closeReason: reason },
            lines: position.profit.isPositive()
              ? [
                  { accountId: contra.id, direction: "DEBIT", amount, asset: "USD" },
                  { accountId: balances.accounts.available.id, direction: "CREDIT", amount, asset: "USD" },
                ]
              : [
                  { accountId: balances.accounts.available.id, direction: "DEBIT", amount, asset: "USD" },
                  { accountId: contra.id, direction: "CREDIT", amount, asset: "USD" },
                ],
          });
          await tx.transaction.create({
            data: {
              userId,
              type: "TRADE_PNL",
              status: "COMPLETED",
              amount: position.profit,
              asset: "USD",
              description: `${position.symbol} ${reason.toLowerCase()} settlement`,
              reference: `PNL-${positionId}`,
            },
          });
        }

        if (!position.swap.isZero()) {
          const contra = await ensureSystemAccount(
            tx,
            position.swap.isPositive() ? "SWAP_EXPENSE" : "SWAP_REVENUE",
          );
          const amount = position.swap.abs();
          await postLedgerTransaction(tx, {
            reference: `SWAP:${positionId}`,
            kind: "SWAP",
            description: `${position.symbol} accrued swap settlement`,
            userId,
            sourceType: "Position",
            sourceId: positionId,
            lines: position.swap.isPositive()
              ? [
                  { accountId: contra.id, direction: "DEBIT", amount, asset: "USD" },
                  { accountId: balances.accounts.available.id, direction: "CREDIT", amount, asset: "USD" },
                ]
              : [
                  { accountId: balances.accounts.available.id, direction: "DEBIT", amount, asset: "USD" },
                  { accountId: contra.id, direction: "CREDIT", amount, asset: "USD" },
                ],
          });
          await tx.transaction.create({
            data: {
              userId,
              type: "SWAP",
              status: "COMPLETED",
              amount: position.swap,
              asset: "USD",
              description: `${position.symbol} accrued swap`,
              reference: `SWAP-${positionId}`,
            },
          });
        }

        const available = await ledgerAccountBalance(tx, balances.accounts.available.id);
        if (available.isNegative()) {
          const protection = available.abs();
          const protectionExpense = await ensureSystemAccount(tx, "NEGATIVE_BALANCE_EXPENSE");
          await postLedgerTransaction(tx, {
            reference: `NEGATIVE_BALANCE_PROTECTION:${positionId}`,
            kind: "NEGATIVE_BALANCE_PROTECTION",
            description: `${position.symbol} negative balance protection`,
            userId,
            sourceType: "Position",
            sourceId: positionId,
            lines: [
              { accountId: protectionExpense.id, direction: "DEBIT", amount: protection, asset: "USD" },
              { accountId: balances.accounts.available.id, direction: "CREDIT", amount: protection, asset: "USD" },
            ],
          });
          await tx.transaction.create({
            data: {
              userId,
              type: "NEGATIVE_BALANCE_PROTECTION",
              status: "COMPLETED",
              amount: protection,
              asset: "USD",
              description: "Negative balance protection",
              reference: `NBP-${positionId}`,
            },
          });
        }

        const spotMarketValueUsd = await this.spotMarketValueUsdForUser(tx, userId);
        await refreshLedgerProjections(
          tx,
          userId,
          "USD",
          undefined,
          { spotMarketValueUsd },
        );
        await appendAuditEvent(tx, {
          actorId,
          action: "POSITION_CLOSED",
          entityType: "Position",
          entityId: positionId,
          metadata: {
            symbol: position.symbol,
            reason,
            profit: position.profit.toFixed(8),
            swap: position.swap.toFixed(8),
            netProfit: allInNet.toFixed(8),
            simulation: true,
            operatorNote,
            legacyMarginRelease,
            marketOverride: options.marketOverride
              ? {
                  pricing: options.marketOverride.pricing,
                  marketStatus: options.marketOverride.marketStatus,
                  quoteTimestamp: options.marketOverride.quoteTimestamp,
                  quoteAgeMs: options.marketOverride.quoteAgeMs,
                  closeRate: options.marketOverride.closeRate,
                  authorizedBy: options.marketOverride.authorizedBy,
                }
              : null,
          },
        });
        await tx.notification.create({
          data: {
            userId,
            type: "TRADE_CLOSED",
            title: `${position.symbol} closed ${allInNet.isNegative() ? "−" : "+"}${allInNet.abs().toFixed(2)} USD`,
            body: `${position.side === "BUY" ? "Buy" : "Sell"} ${position.volume.toFixed(2)} ${position.symbol} closed by ${closeReasonLabel(reason)} at ${position.currentRate.toFixed(cfg.digits)}${options.marketOverride ? ` using the last recorded price (${options.marketOverride.marketStatus.toLowerCase().replaceAll("_", " ")}).` : "."}`,
            metadata: {
              positionId,
              symbol: position.symbol,
              reason,
              netProfit: allInNet.toFixed(8),
            },
          },
        });
        return { closed: true, legacyMarginRelease };
      },
      { operation: `close position ${positionId}`, timeoutMs: 15_000 },
    );

    if (!closed.closed) {
      // Durable state already says closed: remove the stale in-memory mirror.
      positions.splice(index, 1);
      return null;
    }

    if (closed.legacyMarginRelease) {
      console.error("Closed a legacy position with a margin ledger shortfall.", {
        userId,
        positionId,
        ...closed.legacyMarginRelease,
      });
    }

    positions.splice(index, 1);
    const closedView: PositionView = { ...this.toView(position, cfg), status: "CLOSED" };
    this.broadcast({ kind: "position", userId, position: closedView });

    const metrics = recomputeAfter
      ? await this.recomputeAndBroadcastMetrics(userId)
      : await this.calculateMetrics(userId);
    return { position: closedView, metrics };
  }

  private async recomputeAndBroadcastMetrics(userId: string): Promise<AccountMetricsView> {
    // Open/close transactions already persisted the projection. Reading the
    // committed values here avoids a second contending wallet upsert.
    const metrics = await this.calculateMetrics(userId);
    this.broadcast({ kind: "account", userId, account: metrics });
    return metrics;
  }

  private metricsFromBase(
    userId: string,
    balance: Prisma.Decimal,
    credit: Prisma.Decimal,
    available: Prisma.Decimal,
    accountNo: string | null,
    spotMarketValueUsd = money(0),
    etfUnrealizedPnlUsd = money(0),
  ): AccountMetricsView {
    const positions = this.openPositions.get(userId) ?? [];
    const margins = positions.map((position) => {
      const state = this.instruments.get(position.symbol);
      return state
        ? marginForPosition(position, new Decimal(state.marginPerLot.toString()))
        : money(0);
    });
    const calculated = computeMetrics({
      balance,
      credit,
      available,
      spotMarketValueUsd,
      etfUnrealizedPnlUsd,
      positions,
      margins,
    });
    return {
      accountNo,
      balance: Number(calculated.balance),
      credit: Number(calculated.credit),
      available: Number(calculated.available),
      spotMarketValueUsd: Number(calculated.spotMarketValueUsd),
      etfUnrealizedPnlUsd: Number(calculated.etfUnrealizedPnlUsd),
      equity: Number(calculated.equity),
      margin: Number(calculated.margin),
      marginLevel: calculated.marginLevel == null ? null : Number(calculated.marginLevel),
      free: Number(calculated.free),
      floatingPl: Number(calculated.floatingPl),
    };
  }

  private floatingForUser(userId: string): Prisma.Decimal {
    return money(
      (this.openPositions.get(userId) ?? []).reduce(
        (total, position) => total.add(position.profit).add(position.swap),
        money(0),
      ),
    );
  }

  /** Batch metric projection for the market tick to avoid N+1 database reads. */
  private async recomputeAndBroadcastMetricsBatch(
    userIds: Set<string>,
    persist: boolean,
  ): Promise<void> {
    const spotHoldings = await prisma.spotHolding.findMany({
      where: { quantity: { gt: 0 } },
      select: { userId: true, symbol: true, quantity: true, averageCostUsd: true },
    });
    const holdingsByUser = new Map<string, typeof spotHoldings>();
    for (const holding of spotHoldings) {
      const current = holdingsByUser.get(holding.userId) ?? [];
      current.push(holding);
      holdingsByUser.set(holding.userId, current);
    }
    const ids = Array.from(new Set([...userIds, ...holdingsByUser.keys()]));
    if (ids.length === 0) return;

    const rows: Array<{
      userId: string;
      balance: Prisma.Decimal;
      credit: Prisma.Decimal;
      etfUnrealizedPnlUsd: Prisma.Decimal;
      user: { accountNo: string | null };
    }> = [];
    const readChunkSize = 500;
    for (let offset = 0; offset < ids.length; offset += readChunkSize) {
      rows.push(
        ...(await prisma.accountMetrics.findMany({
          where: { userId: { in: ids.slice(offset, offset + readChunkSize) } },
          select: {
            userId: true,
            balance: true,
            credit: true,
            etfUnrealizedPnlUsd: true,
            user: { select: { accountNo: true } },
          },
        })),
      );
    }

    const rowByUser = new Map(rows.map((row) => [row.userId, row]));
    const missingIds = ids.filter((id) => !rowByUser.has(id));
    const missingUsers = missingIds.length
      ? await prisma.user.findMany({
          where: { id: { in: missingIds } },
          select: { id: true, accountNo: true },
        })
      : [];
    const missingAccountNo = new Map(missingUsers.map((user) => [user.id, user.accountNo]));
    const wallets = await prisma.wallet.findMany({
      where: { userId: { in: ids }, asset: "USD" },
      select: { userId: true, free: true },
    });
    const availableByUser = new Map(wallets.map((wallet) => [wallet.userId, wallet.free]));

    const outputs = ids.map((userId) => {
      const row = rowByUser.get(userId);
      return {
        userId,
        metrics: this.metricsFromBase(
          userId,
          row?.balance ?? money(0),
          row?.credit ?? money(0),
          availableByUser.get(userId) ?? money(0),
          row?.user.accountNo ?? missingAccountNo.get(userId) ?? null,
          this.spotMarketValueUsd(holdingsByUser.get(userId) ?? []),
          row?.etfUnrealizedPnlUsd ?? money(0),
        ),
      };
    });

    for (const { userId, metrics } of outputs) {
      this.broadcast({ kind: "account", userId, account: metrics });
    }
    if (!persist) return;

    // Each projection performs several ledger aggregates. Keep each user in
    // its own transaction and allow more time for large ledgers or DB load.
    for (const { userId } of outputs) {
      const projectionStartedAt = Date.now();
      try {
        await withSerializableRetry(
          (tx) => refreshLedgerProjections(
            tx,
            userId,
            "USD",
            this.floatingForUser(userId),
            {
              writeWallet: false,
              spotMarketValueUsd: this.spotMarketValueUsd(holdingsByUser.get(userId) ?? []),
            },
          ),
          { operation: `market metric projection for ${userId}`, timeoutMs: 15_000 },
        );
      } finally {
        const durationMs = Date.now() - projectionStartedAt;
        if (durationMs >= 2_000) {
          console.warn("Slow market metric projection.", { userId, durationMs });
        }
      }
    }
  }

  private async calculateMetrics(userId: string): Promise<AccountMetricsView> {
    const [metricsRow, wallet, spotHoldings] = await Promise.all([
      prisma.accountMetrics.findUnique({
        where: { userId },
        select: {
          balance: true,
          credit: true,
          etfUnrealizedPnlUsd: true,
          user: { select: { accountNo: true } },
        },
      }),
      prisma.wallet.findUnique({
        where: { userId_asset: { userId, asset: "USD" } },
        select: { free: true },
      }),
      prisma.spotHolding.findMany({
        where: { userId, quantity: { gt: 0 } },
        select: { symbol: true, quantity: true, averageCostUsd: true },
      }),
    ]);
    const spotMarketValueUsd = this.spotMarketValueUsd(spotHoldings);

    if (metricsRow) {
      return this.metricsFromBase(
        userId,
        metricsRow.balance,
        metricsRow.credit,
        wallet?.free ?? money(0),
        metricsRow.user.accountNo,
        spotMarketValueUsd,
        metricsRow.etfUnrealizedPnlUsd,
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { accountNo: true },
    });
    return this.metricsFromBase(
      userId,
      money(0),
      money(0),
      money(0),
      user?.accountNo ?? null,
      spotMarketValueUsd,
    );
  }

  /** Compute and push live badge counts to one user's connected clients.
   *  Fired the instant a message/notification is created so badges and toasts
   *  update spontaneously — polling is only the fallback. */
  async pushActivityCounts(userId: string): Promise<void> {
    const operatorFilter = {
      OR: [{ isAdmin: true }, { adminRoles: { some: { revokedAt: null } } }],
    };
    const [notifications, messages, operatorMessages, supportCases] = await Promise.all([
      prisma.notification.count({ where: { userId, readAt: null } }),
      prisma.directMessage.count({ where: { recipientId: userId, sender: operatorFilter, readAt: null } }),
      prisma.directMessage.count({ where: { readAt: null, sender: { isAdmin: false, adminRoles: { none: { revokedAt: null } } }, recipient: operatorFilter } }),
      prisma.supportCase.count({ where: { userId, status: { in: ["OPEN", "IN_PROGRESS", "WAITING_CUSTOMER"] } } }),
    ]);
    this.broadcast({ kind: "activity", userId, counts: { notifications, messages, operatorMessages, supportCases } });
  }

  /** Read live account metrics without writing projection rows. */
  async readAccountMetrics(userId: string): Promise<AccountMetricsView> {
    return this.calculateMetrics(userId);
  }

  /** Publish the latest committed account projection to authenticated clients.
   *  Tagged reason:"ledger" — sent when funds move outside the trading engine
   *  (payment approval/rejection/reversal, admin adjustments) so UIs can refresh
   *  server-rendered data, unlike the high-frequency tick-loop pushes. */
  async publishAccountMetrics(userId: string): Promise<AccountMetricsView> {
    const metrics = await this.calculateMetrics(userId);
    this.broadcast({ kind: "account", userId, account: metrics, reason: "ledger" });
    return metrics;
  }

  /** Persist one user's projection with conflict retry and per-user coalescing. */
  async recomputeMetrics(userId: string): Promise<AccountMetricsView> {
    const active = this.projectionRefreshes.get(userId);
    if (active) return active;

    const refresh = (async () => {
      const spotHoldings = await prisma.spotHolding.findMany({
        where: { userId, quantity: { gt: 0 } },
        select: { symbol: true, quantity: true, averageCostUsd: true },
      });
      const spotMarketValueUsd = this.spotMarketValueUsd(spotHoldings);
      await withSerializableRetry(
        (tx) => refreshLedgerProjections(
          tx,
          userId,
          "USD",
          this.floatingForUser(userId),
          { spotMarketValueUsd },
        ),
        { operation: `account projection refresh for ${userId}` },
      );
      return this.calculateMetrics(userId);
    })().finally(() => {
      if (this.projectionRefreshes.get(userId) === refresh) {
        this.projectionRefreshes.delete(userId);
      }
    });
    this.projectionRefreshes.set(userId, refresh);
    return refresh;
  }

  async accountSnapshot(userId: string): Promise<{ account: AccountMetricsView; positions: PositionView[] }> {
    const positions = (this.openPositions.get(userId) ?? []).flatMap((position) => {
      const instrument = this.instruments.get(position.symbol);
      return instrument ? [this.toView(position, this.cfg(instrument))] : [];
    });
    return { account: await this.calculateMetrics(userId), positions };
  }

  snapshot(symbol: string, interval: CandleInterval, userId: string | null) {
    const state = this.instruments.get(symbol);
    const positions = (userId ? this.openPositions.get(userId) ?? [] : []).flatMap((position) => {
      const instrument = this.instruments.get(position.symbol);
      return instrument ? [this.toView(position, this.cfg(instrument))] : [];
    });
    return {
      symbol,
      interval,
      candles: state?.sim.getCandles(interval, 300) ?? [],
      quote: state ? this.quoteFor(state) : null,
      instruments: this.listMarketInstruments().map((instrument) => this.instrumentView(instrument)),
      positions,
      account: null as AccountMetricsView | null,
    };
  }

  private validateOpenInput(input: OpenPositionInput, entryRate: number): void {
    const effectiveMax = configuredMaxPositionLots();
    if (!Number.isFinite(input.volume) || input.volume < MIN_POSITION_LOTS || input.volume > effectiveMax) {
      throw new TradingError(
        `Volume must be between ${MIN_POSITION_LOTS} and ${effectiveMax} lots.`,
        "VALIDATION",
      );
    }
    if (decimalPlaces(input.volume) > 4) {
      throw new TradingError("Volume supports at most four decimal places.", "VALIDATION");
    }

    for (const [name, value] of [
      ["stop loss", input.stopLoss],
      ["take profit", input.takeProfit],
      ["strike rate", input.strikeRate],
    ] as const) {
      if (value != null && (!Number.isFinite(value) || value <= 0)) {
        throw new TradingError(`Invalid ${name}.`, "VALIDATION");
      }
    }

    if (input.type === "STRIKE") {
      if (input.expiryMinutes == null || !Number.isInteger(input.expiryMinutes) || input.expiryMinutes < 1 || input.expiryMinutes > 1_440) {
        throw new TradingError("Strike expiry must be between 1 and 1,440 minutes.", "VALIDATION");
      }
      if (input.stopLoss != null || input.takeProfit != null) {
        throw new TradingError("Strike positions do not accept stop-loss or take-profit levels.", "VALIDATION");
      }
      // A strike's payoff is measured strike→market, so an off-market strike
      // mints synthetic P&L. Hard gate: the strike must sit within the
      // dealer-tunable distance of the live entry rate.
      if (input.strikeRate != null && !strikeRateAllowed(input.strikeRate, entryRate)) {
        throw new TradingError(
          `Strike rate must be within ${strikeDistanceLimitPercent()}% of the current market rate.`,
          "VALIDATION",
        );
      }
      return;
    }

    if (input.expiryMinutes != null || input.strikeRate != null) {
      throw new TradingError("CFD positions do not accept strike or expiry fields.", "VALIDATION");
    }

    const protectionError = protectionLevelError(
      input.side,
      input.stopLoss,
      input.takeProfit,
      entryRate,
    );
    if (protectionError) throw new TradingError(protectionError, "VALIDATION");
  }

  private cfg(state: InstrumentState): InstrumentCfg {
    const quoteToAccountRate = this.currencyRate(state.quote, "USD");
    return {
      symbol: state.symbol,
      digits: state.digits,
      pipSize: new Decimal(state.pipSize.toString()),
      pipValue: new Decimal(state.pipValue.toString()),
      contractSize: new Decimal(state.contractSize.toString()),
      quoteToAccountRate: quoteToAccountRate == null
        ? null
        : new Decimal(quoteToAccountRate.toString()),
      marginPerLot: new Decimal(state.marginPerLot.toString()),
      commissionPerLot: new Decimal(state.commissionPerLot.toString()),
      swapLongPipsPerDay: new Decimal(state.swapLongPipsPerDay.toString()),
      swapShortPipsPerDay: new Decimal(state.swapShortPipsPerDay.toString()),
    };
  }

  private toPosition(position: {
    id: string;
    symbol: string;
    type: PositionType;
    side: PositionSide;
    volume: Prisma.Decimal;
    openRate: Prisma.Decimal;
    strikeRate: Prisma.Decimal | null;
    currentRate: Prisma.Decimal;
    stopLoss: Prisma.Decimal | null;
    takeProfit: Prisma.Decimal | null;
    swap: Prisma.Decimal;
    commission: Prisma.Decimal;
    tradingCommission: Prisma.Decimal;
    profit: Prisma.Decimal;
    adminPnlAdjustment: Prisma.Decimal;
    netProfit: Prisma.Decimal;
    marginUsed: Prisma.Decimal;
    appliedLeverage: Prisma.Decimal | null;
    appliedContractSize: Prisma.Decimal | null;
    lastQuoteToAccountRate: Prisma.Decimal | null;
    appliedPipSize: Prisma.Decimal | null;
    appliedPipValue: Prisma.Decimal | null;
    openedAt: Date;
    openedTill: Date | null;
    swapAccruedAt: Date;
  }): Position {
    return {
      id: position.id,
      symbol: position.symbol,
      type: position.type,
      side: position.side,
      volume: Number(position.volume),
      openRate: Number(position.openRate),
      strikeRate: position.strikeRate != null ? Number(position.strikeRate) : null,
      currentRate: Number(position.currentRate),
      stopLoss: position.stopLoss != null ? Number(position.stopLoss) : null,
      takeProfit: position.takeProfit != null ? Number(position.takeProfit) : null,
      swap: money(position.swap),
      commission: money(position.commission),
      tradingCommission: money(position.tradingCommission),
      profit: money(position.profit),
      adminPnlAdjustment: money(position.adminPnlAdjustment),
      netProfit: money(position.netProfit),
      marginUsed: money(position.marginUsed),
      appliedLeverage: position.appliedLeverage,
      appliedContractSize: position.appliedContractSize,
      lastQuoteToAccountRate: position.lastQuoteToAccountRate,
      appliedPipSize: position.appliedPipSize,
      appliedPipValue: position.appliedPipValue,
      openedAtMs: position.openedAt.getTime(),
      openedTillMs: position.openedTill?.getTime() ?? null,
      lastSwapMs: position.swapAccruedAt.getTime(),
    };
  }

  private toView(position: Position, cfg: InstrumentCfg): PositionView {
    const entry = position.type === "STRIKE" && position.strikeRate != null
      ? position.strikeRate
      : position.openRate;
    const priceMove =
      position.side === "BUY"
        ? new Decimal(position.currentRate.toString()).sub(entry.toString())
        : new Decimal(entry.toString()).sub(position.currentRate.toString());
    const pips = Number(priceMove.div(position.appliedPipSize ?? cfg.pipSize));
    return {
      id: position.id,
      symbol: position.symbol,
      type: position.type,
      side: position.side,
      volume: position.volume,
      openRate: position.openRate,
      strikeRate: position.strikeRate,
      currentRate: position.currentRate,
      pips,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
      swap: Number(position.swap),
      commission: Number(position.commission),
      tradingCommission: Number(position.tradingCommission),
      profit: Number(position.profit),
      adminPnlAdjustment: Number(position.adminPnlAdjustment),
      netProfit: Number(position.netProfit),
      marginUsed: Number(position.marginUsed),
      appliedLeverage: position.appliedLeverage?.toNumber() ?? null,
      appliedContractSize: position.appliedContractSize?.toNumber() ?? null,
      lastQuoteToAccountRate: position.lastQuoteToAccountRate?.toNumber() ?? null,
      appliedPipSize: position.appliedPipSize?.toNumber() ?? cfg.pipSize.toNumber(),
      appliedPipValue: position.appliedPipValue?.toNumber() ?? cfg.pipValue.toNumber(),
      status: "OPEN",
      openedAt: position.openedAtMs,
      openedTill: position.openedTillMs,
    };
  }
}

export type TradingErrorCode =
  | "VALIDATION"
  | "INSUFFICIENT_FUNDS"
  | "CONFLICT"
  | "BLOCKED";

export class TradingError extends Error {
  constructor(message: string, readonly code: TradingErrorCode) {
    super(message);
    this.name = "TradingError";
  }
}

function decimal(value: Prisma.Decimal.Value): Prisma.Decimal {
  return money(value);
}

function fingerprintOpenRequest(input: OpenPositionInput): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        symbol: input.symbol.trim().toUpperCase(),
        side: input.side,
        volume: input.volume.toString(),
        type: input.type,
        strikeRate: input.strikeRate?.toString() ?? null,
        expiryMinutes: input.expiryMinutes,
        stopLoss: input.stopLoss?.toString() ?? null,
        takeProfit: input.takeProfit?.toString() ?? null,
        ...(input.leverage == null ? {} : { leverage: input.leverage.toString() }),
      }),
    )
    .digest("hex");
}

function decimalPlaces(value: number): number {
  const text = value.toString().toLowerCase();
  if (text.includes("e-")) return Number(text.split("e-")[1] ?? 0);
  return text.includes(".") ? text.split(".")[1].length : 0;
}

const hubGlobal = globalThis as typeof globalThis & {
  __blckforest_hub?: Hub;
};

export const hub: Hub = hubGlobal.__blckforest_hub ?? new Hub();
// Always cache on globalThis. The custom server (server.ts) and the Next.js
// bundled API routes resolve this module through different import paths, so
// without a shared global each bundle gets its own instance: server.ts
// initializes one (58 instruments), the route handler gets a fresh empty one,
// and hub.isReady() returns false forever → /api/health stays 503 → Caddy's
// service_healthy dependency never resolves → ports 80/443 never open.
hubGlobal.__blckforest_hub = hub;
