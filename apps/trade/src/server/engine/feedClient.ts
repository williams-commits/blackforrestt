/**
 * FeedClient — streams Finnhub WebSocket prices and fills quiet crypto and
 * commodity instruments from fresh REST candle snapshots.
 *
 * Lifecycle:
 *   1. start(symbols) — opens wss://ws.finnhub.io?token=KEY and subscribes to
 *      every instrument's feed symbol.
 *   2. On each "trade" message, resolves the feed symbol back to our instrument
 *      symbol and calls onPrice(symbol, price).
 *   3. Periodically polls US-stock-compatible REST quotes and, when a crypto
 *      or commodity stream is quiet, its latest fresh one-minute candle.
 *   4. On close/error, reconnects with exponential backoff (up to 30s).
 *   5. Live input is used only when MARKET_DATA_MODE=finnhub. A credential by
 *      itself never changes simulation behavior.
 *
 * The Finnhub WS only sends trade prices (last price), not bid/ask. The hub's
 * simulator adds a dealing spread around the mid for quoting/fills.
 */
import WebSocket from "ws";
import { marketHoursForSymbol } from "../../lib/marketHours";
import { fetchCandles } from "./candleFetcher";
import { fetchFinnhub } from "./finnhubRequest";
import { marketDataPolicyFor } from "./marketDataPolicy";
import {
  FEED_SYMBOL_MAP,
  MAX_FINNHUB_SUBSCRIPTIONS,
} from "./symbolMap";
import { getFinnhubCandleMode, getMarketDataMode, requireFinnhubKey } from "./marketDataMode";
import type { Candle } from "./types";

const FINNHUB_WS_URL = "wss://ws.finnhub.io";
const FINNHUB_REST_URL = "https://finnhub.io/api/v1/quote";
const SNAPSHOT_INTERVAL_MS = 30_000;
const WS_HEARTBEAT_INTERVAL_MS = 30_000;
const WS_HEARTBEAT_TIMEOUT_MS = 10_000;
const SNAPSHOT_REFERENCE_REFRESH_MS = 12 * 60 * 60_000;
const MAX_SNAPSHOT_AGE_MS = 5 * 60_000;
const MAX_SNAPSHOT_FUTURE_SKEW_MS = 5_000;
const CHANGE_PERIOD_MS = 24 * 60 * 60_000;
const CHANGE_SAMPLE_INTERVAL_MS = 60_000;
const CHANGE_BASELINE_TOLERANCE_MS = 6 * CHANGE_SAMPLE_INTERVAL_MS;
const CHANGE_HISTORY_CANDLE_PLANS = [
  { interval: "1m", count: 1_445 },
  { interval: "5m", count: 305 },
] as const;
const CHANGE_HISTORY_RETRY_MS = 5 * 60_000;

export function snapshotQuoteSymbolsFor(
  symbols: readonly string[],
  endpoints?: ReadonlyMap<string, string>,
  externalByInternal?: ReadonlyMap<string, string>,
): string[] {
  return symbols.filter((symbol) => {
    const entry = FEED_SYMBOL_MAP[symbol];
    const endpoint = endpoints?.get(symbol) ?? entry?.candleEndpoint;
    const external = externalByInternal?.get(symbol) ?? entry?.feedSymbol;
    return endpoint === "stock" && external != null && !external.includes(":");
  });
}

export function snapshotCandleSymbolsFor(
  symbols: readonly string[],
  endpoints?: ReadonlyMap<string, string>,
  externalByInternal?: ReadonlyMap<string, string>,
): string[] {
  return symbols.filter((symbol) => {
    const entry = FEED_SYMBOL_MAP[symbol];
    const endpoint = endpoints?.get(symbol) ?? entry?.candleEndpoint;
    const external = externalByInternal?.get(symbol) ?? entry?.feedSymbol;
    return endpoint != null &&
      external != null &&
      !(endpoint === "stock" && !external.includes(":"));
  });
}

export function isFreshSnapshotTimestamp(
  timestamp: number,
  nowMs = Date.now(),
  maxAgeMs = MAX_SNAPSHOT_AGE_MS,
): boolean {
  return Number.isFinite(timestamp) &&
    timestamp > 0 &&
    timestamp <= nowMs + MAX_SNAPSHOT_FUTURE_SKEW_MS &&
    nowMs - timestamp <= maxAgeMs;
}

export function snapshotQuoteMaxAgeMs(symbol: string, nowMs = Date.now()): number {
  const marketHours = marketHoursForSymbol(symbol, nowMs, 0);
  if (marketHours.venue === "Schedule unavailable" || marketHours.isOpen) {
    return MAX_SNAPSHOT_AGE_MS;
  }
  const entry = FEED_SYMBOL_MAP[symbol];
  return entry
    ? marketDataPolicyFor(entry.category).marketClosedMaxAgeMs
    : MAX_SNAPSHOT_AGE_MS;
}

export function freshestCandleQuote(
  candles: readonly Candle[],
  nowMs = Date.now(),
): { price: number; timestamp: number } | null {
  let latest: Candle | undefined;
  for (const candle of candles) {
    if (
      !Number.isFinite(candle.time) ||
      !Number.isFinite(candle.close) ||
      candle.close <= 0
    ) continue;
    const timestamp = candle.time * 1_000;
    const age = nowMs - timestamp;
    if (age < 0 || age > MAX_SNAPSHOT_AGE_MS) continue;
    if (!latest || candle.time > latest.time) latest = candle;
  }
  return latest ? { price: latest.close, timestamp: latest.time * 1_000 } : null;
}

export interface PriceUpdateMetadata {
  provider: string;
  source: "websocket_trade" | "rest_quote" | "rest_candle" | "fallback";
  fetchedAt: number;
  fallbackUsed: boolean;
  changePct?: number | null;
}

export function percentChangeFromReference(price: number, reference: number): number | null {
  if (
    !Number.isFinite(price) || price <= 0 ||
    !Number.isFinite(reference) || reference <= 0
  ) return null;
  return ((price - reference) / reference) * 100;
}

export function previousCloseFromFinnhubQuote(
  currentPrice: number,
  previousClose: unknown,
  dailyChangePct: unknown,
): number | null {
  if (
    Number.isFinite(previousClose) &&
    typeof previousClose === "number" &&
    previousClose > 0
  ) return previousClose;

  if (
    !Number.isFinite(currentPrice) ||
    currentPrice <= 0 ||
    typeof dailyChangePct !== "number" ||
    !Number.isFinite(dailyChangePct) ||
    dailyChangePct <= -100
  ) return null;

  const inferredPreviousClose = currentPrice / (1 + dailyChangePct / 100);
  return Number.isFinite(inferredPreviousClose) && inferredPreviousClose > 0
    ? inferredPreviousClose
    : null;
}

interface PriceSample {
  timestamp: number;
  price: number;
}

interface PreviousCloseReference {
  timestamp: number;
  price: number;
}

export class RollingChangeTracker {
  private readonly samplesBySymbol = new Map<string, PriceSample[]>();

  seed(symbol: string, candles: readonly Candle[]): boolean {
    const samples = new Map<number, PriceSample>();
    for (const sample of [
      ...(this.samplesBySymbol.get(symbol) ?? []),
      ...candles.map((candle) => ({ timestamp: candle.time * 1_000, price: candle.close })),
    ]) {
      if (
        !Number.isFinite(sample.timestamp) ||
        sample.timestamp <= 0 ||
        !Number.isFinite(sample.price) ||
        sample.price <= 0
      ) continue;

      const minute = Math.floor(sample.timestamp / CHANGE_SAMPLE_INTERVAL_MS);
      const current = samples.get(minute);
      if (!current || sample.timestamp > current.timestamp) samples.set(minute, sample);
    }

    const merged = [...samples.values()].sort((left, right) => left.timestamp - right.timestamp);
    const latest = merged.at(-1);
    if (latest) {
      const firstRetained = merged.findIndex(
        (sample) => sample.timestamp >= latest.timestamp - CHANGE_PERIOD_MS - CHANGE_BASELINE_TOLERANCE_MS,
      );
      if (firstRetained > 0) merged.splice(0, firstRetained);
    }
    this.samplesBySymbol.set(symbol, merged);

    if (!latest) return false;
    const cutoff = latest.timestamp - CHANGE_PERIOD_MS;
    const baseline = merged.filter((sample) => sample.timestamp <= cutoff).at(-1);
    return baseline != null && cutoff - baseline.timestamp <= CHANGE_BASELINE_TOLERANCE_MS;
  }

  update(symbol: string, price: number, timestamp: number): number | null {
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(timestamp) || timestamp <= 0) {
      return null;
    }

    const samples = this.samplesBySymbol.get(symbol) ?? [];
    const latest = samples.at(-1);
    if (latest && timestamp < latest.timestamp) return null;
    if (latest && timestamp - latest.timestamp < CHANGE_SAMPLE_INTERVAL_MS) {
      latest.timestamp = timestamp;
      latest.price = price;
    } else if (!latest || timestamp > latest.timestamp) {
      samples.push({ timestamp, price });
    }

    const cutoff = timestamp - CHANGE_PERIOD_MS;
    const firstRetained = samples.findIndex(
      (sample) => sample.timestamp >= cutoff - CHANGE_BASELINE_TOLERANCE_MS,
    );
    if (firstRetained > 0) samples.splice(0, firstRetained);
    this.samplesBySymbol.set(symbol, samples);

    let baseline: PriceSample | undefined;
    for (const sample of samples) {
      if (sample.timestamp > cutoff) break;
      baseline = sample;
    }
    if (!baseline || cutoff - baseline.timestamp > CHANGE_BASELINE_TOLERANCE_MS) return null;
    return percentChangeFromReference(price, baseline.price);
  }
}

export type PriceCallback = (
  symbol: string,
  price: number,
  volume?: number,
  timestamp?: number,
  metadata?: PriceUpdateMetadata,
) => void;

export interface FeedHealthSnapshot {
  state: "STOPPED" | "CONNECTING" | "CONNECTED" | "RECONNECTING";
  connected: boolean;
  configuredSymbols: number;
  subscriptionLimit: number;
  lastMessageAt: number | null;
  lastPongAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  malformedMessages: number;
  symbols: FeedSymbolHealth[];
  requestsSucceeded: number;
  requestsFailed: number;
  rateLimitErrors: number;
  reconnectAttempts: number;
}

export interface FeedSymbolHealth {
  symbol: string;
  subscriptionSentAt: number | null;
  lastWebSocketTradeAt: number | null;
  lastSnapshotAttemptAt: number | null;
  lastSnapshotSuccessAt: number | null;
  lastProviderTimestamp: number | null;
  lastSource: PriceUpdateMetadata["source"] | null;
  lastError: string | null;
  lastErrorAt: number | null;
}

export class FeedClient {
  private ws: WebSocket | null = null;
  private symbols: string[] = [];
  private onPrice: PriceCallback;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isStarting = false;
  private intentionallyClosed = false;
  private readonly lastTimestampBySymbol = new Map<string, number>();
  private readonly lastWebSocketTradeAt = new Map<string, number>();
  private readonly lastSnapshotQuoteAt = new Map<string, number>();
  private readonly lastSnapshotReferenceAt = new Map<string, number>();
  private readonly lastSnapshotAttemptAt = new Map<string, number>();
  private readonly snapshotFailures = new Set<string>();
  private readonly snapshotCandleFailures = new Set<string>();
  private readonly previousCloseBySymbol = new Map<string, PreviousCloseReference>();
  private readonly symbolHealth = new Map<string, FeedSymbolHealth>();
  private readonly rollingChange = new RollingChangeTracker();
  private readonly changeHistorySeeded = new Set<string>();
  private readonly changeHistoryAttemptedAt = new Map<string, number>();
  private snapshotSymbols: string[] = [];
  private snapshotCandleSymbols: string[] = [];
  private snapshotTimer: NodeJS.Timeout | null = null;
  private snapshotQuotePollRunning = false;
  private snapshotCandlePollRunning = false;
  private changeHistorySeedRunning = false;
  private candleSnapshotsEnabled = true;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private heartbeatTimeout: NodeJS.Timeout | null = null;
  private connectionState: FeedHealthSnapshot["state"] = "STOPPED";
  private lastMessageAt: number | null = null;
  private lastPongAt: number | null = null;
  private lastError: string | null = null;
  private lastErrorAt: number | null = null;
  private malformedMessages = 0;
  private requestsSucceeded = 0;
  private requestsFailed = 0;
  private rateLimitErrors = 0;
  private externalByInternal = new Map<string, string>();
  private internalByExternal = new Map<string, string>();
  private endpointByInternal = new Map<string, string>();

  constructor(onPrice: PriceCallback) {
    this.onPrice = onPrice;
  }

  /** Subscribe to live prices for the given instrument symbols. No-op if no API key. */
  start(
    symbols: string[],
    mappings?: ReadonlyMap<string, string>,
    endpoints?: ReadonlyMap<string, string>,
  ): void {
    if (getMarketDataMode() === "simulation") {
      console.log("📡 MARKET_DATA_MODE=simulation — external trade feed disabled.");
      return;
    }
    requireFinnhubKey();
    this.externalByInternal = new Map(mappings ?? []);
    this.internalByExternal = new Map([...this.externalByInternal].map(([symbol, external]) => [external, symbol]));
    this.endpointByInternal = new Map(endpoints ?? []);
    this.updateSymbols(symbols);
    this.candleSnapshotsEnabled = getFinnhubCandleMode() !== "disabled";
    this.intentionallyClosed = false;
    if (this.candleSnapshotsEnabled) void this.seedRollingChangeHistory();
    if (this.isStarting || (this.ws && this.ws.readyState <= WebSocket.OPEN)) return;
    if (this.symbols.length === 0) {
      this.connectionState = "STOPPED";
      console.warn("📡 Finnhub allowlist is empty; no external market-data subscriptions are active.");
      return;
    }
    this.isStarting = true;
    this.connectionState = "CONNECTING";
    this.connect();
    void this.pollSnapshots();
    this.snapshotTimer = setInterval(() => {
      void this.pollSnapshots();
      if (this.candleSnapshotsEnabled) void this.seedRollingChangeHistory();
    }, SNAPSHOT_INTERVAL_MS);
  }

  updateSymbols(symbols: readonly string[]): void {
    const requestedCount = new Set(
      symbols.filter((symbol) => this.externalByInternal.has(symbol)),
    ).size;
    const nextSymbols = symbols
      .filter((symbol) => this.externalByInternal.has(symbol))
      .filter((symbol, index, all) => all.indexOf(symbol) === index)
      .slice(0, MAX_FINNHUB_SUBSCRIPTIONS);
    if (requestedCount > MAX_FINNHUB_SUBSCRIPTIONS) {
      console.warn(
        `📡 Finnhub received ${requestedCount} allowlisted symbols; limiting subscriptions to ${MAX_FINNHUB_SUBSCRIPTIONS}.`,
      );
    }

    const previousSymbols = new Set(this.symbols);
    const nextSymbolSet = new Set(nextSymbols);
    this.symbols = nextSymbols;
    this.snapshotSymbols = snapshotQuoteSymbolsFor(nextSymbols, this.endpointByInternal, this.externalByInternal);
    this.snapshotCandleSymbols = snapshotCandleSymbolsFor(nextSymbols, this.endpointByInternal, this.externalByInternal);
    for (const symbol of previousSymbols) {
      if (!nextSymbolSet.has(symbol)) this.symbolHealth.delete(symbol);
    }
    for (const symbol of nextSymbols) {
      if (!this.symbolHealth.has(symbol)) {
        this.symbolHealth.set(symbol, {
          symbol,
          subscriptionSentAt: null,
          lastWebSocketTradeAt: null,
          lastSnapshotAttemptAt: null,
          lastSnapshotSuccessAt: null,
          lastProviderTimestamp: null,
          lastSource: null,
          lastError: null,
          lastErrorAt: null,
        });
      }
    }

    if (this.ws?.readyState === WebSocket.OPEN) {
      for (const symbol of previousSymbols) {
        if (nextSymbolSet.has(symbol)) continue;
        const feedSymbol = this.externalByInternal.get(symbol);
        if (feedSymbol) this.ws.send(JSON.stringify({ type: "unsubscribe", symbol: feedSymbol }));
      }
      for (const symbol of nextSymbols) {
        if (previousSymbols.has(symbol)) continue;
        const feedSymbol = this.externalByInternal.get(symbol);
        if (feedSymbol) {
          this.ws.send(JSON.stringify({ type: "subscribe", symbol: feedSymbol }));
          this.updateSymbolHealth(symbol, { subscriptionSentAt: Date.now() });
        }
      }
      void this.pollSnapshots();
    }
  }

  /** Gracefully stop and clean up. */
  stop(): void {
    this.intentionallyClosed = true;
    this.connectionState = "STOPPED";
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.snapshotTimer) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    this.clearHeartbeat();
    if (this.ws) {
      this.ws.removeAllListeners();
      if (this.ws.readyState === WebSocket.OPEN) this.ws.close();
      this.ws = null;
    }
  }

  healthSnapshot(): FeedHealthSnapshot {
    return {
      state: this.connectionState,
      connected: this.connectionState === "CONNECTED",
      configuredSymbols: this.symbols.length,
      subscriptionLimit: MAX_FINNHUB_SUBSCRIPTIONS,
      lastMessageAt: this.lastMessageAt,
      lastPongAt: this.lastPongAt,
      lastError: this.lastError,
      lastErrorAt: this.lastErrorAt,
      malformedMessages: this.malformedMessages,
      symbols: this.symbols.map((symbol) => ({ ...this.symbolHealth.get(symbol)! })),
      requestsSucceeded: this.requestsSucceeded,
      requestsFailed: this.requestsFailed,
      rateLimitErrors: this.rateLimitErrors,
      reconnectAttempts: this.reconnectAttempts,
    };
  }

  private connect(): void {
    const url = `${FINNHUB_WS_URL}?token=${requireFinnhubKey()}`;
    console.log("📡 Connecting to Finnhub WebSocket…");

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on("open", () => {
      this.isStarting = false;
      this.reconnectAttempts = 0;
      this.connectionState = "CONNECTED";
      this.lastPongAt = null;
      this.lastError = null;
      this.lastErrorAt = null;
      this.startHeartbeat(ws);
      console.log("📡 Finnhub WS connected — sending feed subscriptions…");

      // Subscribe only to the selected, capped allowlist.
      let subscribed = 0;
      for (const symbol of this.symbols) {
        const feedSymbol = this.externalByInternal.get(symbol);
        if (!feedSymbol) continue;
        ws.send(JSON.stringify({ type: "subscribe", symbol: feedSymbol }));
        this.updateSymbolHealth(symbol, { subscriptionSentAt: Date.now() });
        subscribed++;
      }
      console.log(`📡 Sent Finnhub subscriptions for ${subscribed} symbols.`);
    });

    ws.on("message", (raw: WebSocket.RawData) => {
      try {
        const parsed: unknown = JSON.parse(raw.toString());
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
        const msg = parsed as Record<string, unknown>;
        this.lastMessageAt = Date.now();
        if (msg.type === "error") {
          const providerMessage = typeof msg.msg === "string"
            ? msg.msg
            : typeof msg.message === "string"
              ? msg.message
              : "Finnhub rejected a WebSocket subscription.";
          this.recordFeedError(providerMessage);
          const rejectedSymbol = typeof msg.s === "string" ? this.internalByExternal.get(msg.s) ?? null : null;
          if (rejectedSymbol) this.recordSymbolError(rejectedSymbol, providerMessage);
          console.error(`📡 Finnhub WebSocket error: ${providerMessage}`);
          return;
        }
        if (msg.type !== "trade" || !Array.isArray(msg.data)) return;

        // Use the newest valid trade per symbol. WebSocket batches are not
        // guaranteed to be sorted and stale trades must not move the market
        // backwards after a reconnect.
        const latestBySymbol = new Map<string, { price: number; timestamp: number; volume: number }>();
        for (const value of msg.data) {
          if (!value || typeof value !== "object" || Array.isArray(value)) continue;
          const trade = value as Record<string, unknown>;
          const ourSymbol = typeof trade.s === "string" ? this.internalByExternal.get(trade.s) ?? null : null;
          const price = typeof trade.p === "number" ? trade.p : Number.NaN;
          const timestamp = typeof trade.t === "number" ? trade.t : Number.NaN;
          if (
            !ourSymbol ||
            !this.symbols.includes(ourSymbol) ||
            !Number.isFinite(price) ||
            price <= 0 ||
            !Number.isFinite(timestamp)
          ) continue;
          const current = latestBySymbol.get(ourSymbol);
          const volume = typeof trade.v === "number" && Number.isFinite(trade.v) && trade.v > 0
            ? trade.v
            : 0;
          if (!current) {
            latestBySymbol.set(ourSymbol, { price, timestamp, volume });
          } else {
            const isNewer = timestamp > current.timestamp;
            latestBySymbol.set(ourSymbol, {
              price: isNewer ? price : current.price,
              timestamp: isNewer ? timestamp : current.timestamp,
              volume: current.volume + volume,
            });
          }
        }
        for (const [symbol, trade] of latestBySymbol) {
          const previousTimestamp = this.lastTimestampBySymbol.get(symbol) ?? 0;
          if (trade.timestamp < previousTimestamp) continue;
          this.lastTimestampBySymbol.set(symbol, trade.timestamp);
          this.lastWebSocketTradeAt.set(symbol, Date.now());
          this.updateSymbolHealth(symbol, {
            lastWebSocketTradeAt: Date.now(),
            lastProviderTimestamp: trade.timestamp,
            lastSource: "websocket_trade",
            lastError: null,
            lastErrorAt: null,
          });
          this.lastError = null;
          this.lastErrorAt = null;
          this.snapshotCandleFailures.delete(symbol);
          this.onPrice(symbol, trade.price, trade.volume, trade.timestamp, {
            provider: "finnhub",
            source: "websocket_trade",
            fetchedAt: Date.now(),
            fallbackUsed: false,
            changePct: this.changePctFor(symbol, trade.price, trade.timestamp),
          });
        }
      } catch (error) {
        this.malformedMessages += 1;
        this.recordFeedError(error instanceof Error ? error.message : "Malformed Finnhub WebSocket message.");
        if (this.malformedMessages === 1) {
          console.warn("📡 Ignoring a malformed Finnhub WebSocket message.");
        }
      }
    });

    ws.on("error", (err: Error) => {
      this.recordFeedError(err.message);
      console.warn(`📡 Finnhub WS error: ${err.message}`);
      ws.terminate();
    });

    ws.on("close", (code: number, reason: Buffer) => {
      this.clearHeartbeat();
      this.ws = null;
      this.isStarting = false;
      if (this.intentionallyClosed) {
        this.connectionState = "STOPPED";
        return;
      }
      this.connectionState = "RECONNECTING";
      console.warn(`📡 Finnhub WS closed (code ${code}: ${reason.toString()}) — reconnecting…`);
      this.scheduleReconnect();
    });
  }

  private async pollSnapshotQuotes(): Promise<void> {
    if (this.snapshotQuotePollRunning) return;
    const token = requireFinnhubKey();
    this.snapshotQuotePollRunning = true;
    try {
      for (const symbol of this.snapshotSymbols) {
        if (!this.symbols.includes(symbol)) continue;
        const feedSymbol = this.externalByInternal.get(symbol);
        if (!feedSymbol) continue;
        const now = Date.now();
        const lastTradeAt = this.lastWebSocketTradeAt.get(symbol) ?? 0;
        const lastAttemptAt = this.lastSnapshotAttemptAt.get(symbol) ?? 0;
        const hasRecentTrade = now - lastTradeAt < SNAPSHOT_INTERVAL_MS;
        const referenceRefreshDue =
          now - (this.lastSnapshotReferenceAt.get(symbol) ?? 0) >= SNAPSHOT_REFERENCE_REFRESH_MS &&
          marketHoursForSymbol(symbol, now, 0).isOpen;
        const priceSnapshotDue =
          !hasRecentTrade &&
          now - (this.lastSnapshotQuoteAt.get(symbol) ?? 0) >= SNAPSHOT_INTERVAL_MS;
        if (
          (!referenceRefreshDue && !priceSnapshotDue) ||
          now - lastAttemptAt < SNAPSHOT_INTERVAL_MS
        ) continue;
        this.lastSnapshotAttemptAt.set(symbol, now);
        this.updateSymbolHealth(symbol, { lastSnapshotAttemptAt: now });

        try {
          const params = new URLSearchParams({ symbol: feedSymbol, token });
          const response = await fetchFinnhub(`${FINNHUB_REST_URL}?${params}`, {
            cache: "no-store",
          }, { timeoutMs: 8_000, circuitKey: "quote" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const quote = await response.json() as {
            c?: unknown;
            dp?: unknown;
            pc?: unknown;
            t?: unknown;
          };
          if (
            typeof quote.c !== "number" || !Number.isFinite(quote.c) || quote.c <= 0 ||
            typeof quote.t !== "number" || !Number.isFinite(quote.t) || quote.t <= 0
          ) {
            throw new Error("Finnhub returned no current quote");
          }
          const timestamp = quote.t * 1_000;
          const fetchedAt = Date.now();
          if (!this.symbols.includes(symbol)) continue;
          if (!isFreshSnapshotTimestamp(
            timestamp,
            fetchedAt,
            snapshotQuoteMaxAgeMs(symbol, fetchedAt),
          )) {
            throw new Error("Finnhub returned a stale quote");
          }
          this.snapshotFailures.delete(symbol);
          this.snapshotCandleFailures.delete(symbol);
          this.lastSnapshotQuoteAt.set(symbol, fetchedAt);
          this.lastSnapshotReferenceAt.set(symbol, fetchedAt);
          this.updateSymbolHealth(symbol, {
            lastSnapshotSuccessAt: fetchedAt,
            lastProviderTimestamp: timestamp,
            lastError: null,
            lastErrorAt: null,
          });
          const previousClose = previousCloseFromFinnhubQuote(quote.c, quote.pc, quote.dp);
          if (previousClose != null) {
            this.previousCloseBySymbol.set(symbol, { price: previousClose, timestamp });
          }
          this.requestsSucceeded += 1;
          if (!hasRecentTrade) {
            const changePct = this.changePctFor(symbol, quote.c, timestamp) ??
              (typeof quote.dp === "number" && Number.isFinite(quote.dp) ? quote.dp : null);
            this.updateSymbolHealth(symbol, { lastSource: "rest_quote" });
            this.onPrice(symbol, quote.c, undefined, timestamp, {
              provider: "finnhub",
              source: "rest_quote",
              fetchedAt,
              fallbackUsed: false,
              changePct,
            });
          }
        } catch (error) {
          this.requestsFailed += 1;
          if (error instanceof Error && error.message.includes("429")) this.rateLimitErrors += 1;
          const message = error instanceof Error ? error.message : String(error);
          this.recordSymbolError(symbol, message);
          if (this.snapshotFailures.has(symbol)) continue;
          this.snapshotFailures.add(symbol);
          console.warn(`📡 Finnhub quote snapshot failed for ${symbol}: ${message}`);
        }
      }
    } finally {
      this.snapshotQuotePollRunning = false;
    }
  }

  private async pollSnapshots(): Promise<void> {
    await this.pollSnapshotQuotes();
    await this.pollSnapshotCandles();
  }

  private async seedRollingChangeHistory(): Promise<void> {
    if (this.changeHistorySeedRunning || this.intentionallyClosed) return;
    this.changeHistorySeedRunning = true;
    try {
      for (const symbol of this.snapshotCandleSymbols) {
        if (this.intentionallyClosed) break;
        if (!this.symbols.includes(symbol)) continue;
        if (this.changeHistorySeeded.has(symbol)) continue;

        const now = Date.now();
        const lastAttemptAt = this.changeHistoryAttemptedAt.get(symbol) ?? 0;
        if (now - lastAttemptAt < CHANGE_HISTORY_RETRY_MS) continue;
        this.changeHistoryAttemptedAt.set(symbol, now);

        try {
          for (const plan of CHANGE_HISTORY_CANDLE_PLANS) {
            const candles = await fetchCandles(symbol, plan.interval, plan.count);
            if (!candles?.length || !this.rollingChange.seed(symbol, candles)) continue;
            this.changeHistorySeeded.add(symbol);

            const latestQuote = freshestCandleQuote(candles, Date.now());
            if (latestQuote) {
              const changePct = this.rollingChange.update(symbol, latestQuote.price, latestQuote.timestamp);
              if (changePct != null) {
                this.onPrice(symbol, latestQuote.price, undefined, latestQuote.timestamp, {
                  provider: "finnhub",
                  source: "rest_candle",
                  fetchedAt: Date.now(),
                  fallbackUsed: true,
                  changePct,
                });
              }
            }
            break;
          }
        } catch (error) {
          console.warn(
            `📊 Unable to seed 24-hour change history for ${symbol}:`,
            error instanceof Error ? error.message : error,
          );
        }
      }
    } finally {
      this.changeHistorySeedRunning = false;
    }
  }

  private async pollSnapshotCandles(): Promise<void> {
    if (!this.candleSnapshotsEnabled || this.snapshotCandlePollRunning) return;
    this.snapshotCandlePollRunning = true;
    try {
      for (const symbol of this.snapshotCandleSymbols) {
        if (!this.symbols.includes(symbol)) continue;
        const now = Date.now();
        const lastTradeAt = this.lastWebSocketTradeAt.get(symbol) ?? 0;
        const lastSnapshotAt = this.lastSnapshotQuoteAt.get(symbol) ?? 0;
        const lastAttemptAt = this.lastSnapshotAttemptAt.get(symbol) ?? 0;
        if (
          now - lastTradeAt < SNAPSHOT_INTERVAL_MS ||
          now - lastSnapshotAt < SNAPSHOT_INTERVAL_MS ||
          now - lastAttemptAt < SNAPSHOT_INTERVAL_MS ||
          !marketHoursForSymbol(symbol, now, 0).isOpen
        ) continue;
        this.lastSnapshotAttemptAt.set(symbol, now);
        this.updateSymbolHealth(symbol, { lastSnapshotAttemptAt: now });

        try {
          const candles = await fetchCandles(symbol, "1m", 2);
          const fetchedAt = Date.now();
          if (!this.symbols.includes(symbol)) continue;
          const quote = freshestCandleQuote(candles ?? [], Date.now());
          if (!quote) {
            this.requestsFailed += 1;
            this.recordSymbolError(symbol, "Finnhub returned no fresh candle snapshot.");
            if (this.snapshotCandleFailures.has(symbol)) continue;
            this.snapshotCandleFailures.add(symbol);
            console.warn(`📡 Finnhub candle snapshot unavailable for ${symbol}; no candle price was applied.`);
            continue;
          }
          this.snapshotCandleFailures.delete(symbol);
          this.lastSnapshotQuoteAt.set(symbol, fetchedAt);
          this.updateSymbolHealth(symbol, {
            lastSnapshotSuccessAt: fetchedAt,
            lastProviderTimestamp: quote.timestamp,
            lastSource: "rest_candle",
            lastError: null,
            lastErrorAt: null,
          });
          this.requestsSucceeded += 1;
          this.onPrice(symbol, quote.price, undefined, quote.timestamp, {
            provider: "finnhub",
            source: "rest_candle",
            fetchedAt,
            fallbackUsed: true,
            changePct: this.changePctFor(symbol, quote.price, quote.timestamp),
          });
        } catch (error) {
          this.requestsFailed += 1;
          if (error instanceof Error && error.message.includes("429")) this.rateLimitErrors += 1;
          const message = error instanceof Error ? error.message : String(error);
          this.recordSymbolError(symbol, message);
          if (this.snapshotCandleFailures.has(symbol)) continue;
          this.snapshotCandleFailures.add(symbol);
          console.warn(`📡 Finnhub candle snapshot failed for ${symbol}: ${message}`);
        }
      }
    } finally {
      this.snapshotCandlePollRunning = false;
    }
  }

  private startHeartbeat(ws: WebSocket): void {
    this.clearHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws || ws.readyState !== WebSocket.OPEN || this.heartbeatTimeout) return;
      this.heartbeatTimeout = setTimeout(() => {
        this.heartbeatTimeout = null;
        if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        this.recordFeedError("Finnhub WebSocket heartbeat timed out.");
        console.error("📡 Finnhub WebSocket heartbeat timed out; reconnecting.");
        ws.terminate();
      }, WS_HEARTBEAT_TIMEOUT_MS);
      try {
        ws.ping();
      } catch (error) {
        this.recordFeedError(error instanceof Error ? error.message : "Finnhub WebSocket ping failed.");
        ws.terminate();
      }
    }, WS_HEARTBEAT_INTERVAL_MS);

    ws.on("pong", () => {
      this.lastPongAt = Date.now();
      if (this.heartbeatTimeout) {
        clearTimeout(this.heartbeatTimeout);
        this.heartbeatTimeout = null;
      }
    });
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.heartbeatTimeout) {
      clearTimeout(this.heartbeatTimeout);
      this.heartbeatTimeout = null;
    }
  }

  private updateSymbolHealth(symbol: string, update: Partial<FeedSymbolHealth>): void {
    const current = this.symbolHealth.get(symbol);
    if (current) Object.assign(current, update);
  }

  private recordSymbolError(symbol: string, message: string): void {
    this.updateSymbolHealth(symbol, {
      lastError: message.slice(0, 240),
      lastErrorAt: Date.now(),
    });
  }

  private recordFeedError(message: string): void {
    this.lastError = message.slice(0, 240);
    this.lastErrorAt = Date.now();
  }

  private changePctFor(symbol: string, price: number, timestamp: number): number | null {
    const rollingChangePct = this.rollingChange.update(symbol, price, timestamp);
    const previousClose = this.previousCloseBySymbol.get(symbol);
    if (
      previousClose &&
      timestamp >= previousClose.timestamp &&
      timestamp - previousClose.timestamp <= CHANGE_PERIOD_MS
    ) {
      return percentChangeFromReference(price, previousClose.price);
    }
    return rollingChangePct;
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectAttempts++;
    this.connectionState = "RECONNECTING";
    // Exponential backoff: 1s, 2s, 4s, 8s, … capped at 30s.
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts - 1), 30_000);
    console.log(`📡 Reconnecting in ${(delay / 1000).toFixed(0)}s (attempt ${this.reconnectAttempts})…`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionallyClosed) this.connect();
    }, delay);
  }
}

/** Process-level singleton — one Finnhub connection per app instance. */
let _feedClient: FeedClient | null = null;

export function getFeedClient(onPrice: PriceCallback): FeedClient {
  if (!_feedClient) {
    _feedClient = new FeedClient(onPrice);
  }
  return _feedClient;
}
