/**
 * Generic REST-polling price feed for providers that use a simple REST quote
 * endpoint (TickerLayer, Sifting, London Strategic Edge). Each provider maps
 * our internal symbol to its own convention and exposes a quote endpoint that
 * returns a numeric last-price.
 *
 * Same PriceCallback contract as the Finnhub FeedClient and AlphaVantageFeed.
 * Polls one instrument per cycle, cycling through all instruments. The
 * simulator fills gaps for instruments that haven't been polled recently.
 */
import { getMarketDataMode, requireFeedKey, type MarketDataMode } from "./marketDataMode";
import { FEED_SYMBOL_MAP } from "./symbolMap";
import type { InstrumentCategory } from "./types";

export type PriceCallback = (symbol: string, price: number) => void;

const POLL_INTERVAL_MS = 12_000;
const RATE_LIMIT_BACKOFF_MS = 60_000;
const TIMEOUT_MS = 10_000;
const LISTED_COMMODITY_TICKERS: Record<string, string> = {
  CORNUSD: "CORN",
  WEATUSD: "WEAT",
  SOYBUSD: "SOYB",
};

// ── Provider config ─────────────────────────────────────────────────────────

interface ProviderConfig {
  baseUrl: string;
  /** Build the full quote URL for a symbol, or null if the provider can't serve it. */
  buildQuoteUrl: (symbol: string, externalSymbol?: string, endpoint?: string) => string | null;
  /** Extract the numeric price from the response JSON. */
  extractPrice: (body: unknown) => number | null;
}

/** Translate our symbol to the provider's convention. Returns the ticker the provider expects. */
export function translateSymbol(symbol: string, mode: MarketDataMode): { ticker: string; endpoint: string } | null {
  // All three providers accept standard tickers for stocks/ETFs/crypto.
  // For forex, the convention varies; we do best-effort mapping.
  const cat = inferCategory(symbol);
  const listedCommodityTicker = LISTED_COMMODITY_TICKERS[symbol];
  if (listedCommodityTicker) {
    return { ticker: listedCommodityTicker, endpoint: mode === "lse" ? "equity" : "stock" };
  }
  if (mode === "tickerlayer") {
    if (cat === "FOREX" || cat === "COMMODITY") {
      // TickerLayer: /forex/quote/{symbol} with OANDA-style or standard pairs
      const pair = forexToPair(symbol);
      return pair ? { ticker: pair, endpoint: "forex" } : null;
    }
    if (cat === "CRYPTO") return { ticker: symbol, endpoint: "crypto" };
    return { ticker: providerTickerForEquityQuote(symbol), endpoint: "stock" };
  }
  if (mode === "sifting") {
    if (cat === "FOREX" || cat === "COMMODITY") {
      const pair = forexToPair(symbol);
      return pair ? { ticker: pair, endpoint: "forex" } : null;
    }
    if (cat === "CRYPTO") return { ticker: symbol, endpoint: "crypto" };
    return { ticker: providerTickerForEquityQuote(symbol), endpoint: "stock" };
  }
  if (mode === "lse") {
    if (cat === "FOREX" || cat === "COMMODITY") {
      const pair = forexToPair(symbol);
      return pair ? { ticker: pair, endpoint: "fx" } : null;
    }
    if (cat === "CRYPTO") return { ticker: symbol, endpoint: "crypto" };
    return { ticker: providerTickerForEquityQuote(symbol), endpoint: "equity" };
  }
  return null;
}

const PROVIDERS: Record<string, ProviderConfig> = {
  tickerlayer: {
    baseUrl: "https://api.tickerlayer.com",
    buildQuoteUrl: (symbol, externalSymbol, endpoint) => {
      const translated = translateSymbol(symbol, "tickerlayer");
      if (!translated) return null;
      return `https://api.tickerlayer.com/${endpoint ?? translated.endpoint}/quote/${encodeURIComponent(externalSymbol ?? translated.ticker)}`;
    },
    extractPrice: (body) => {
      const b = body as Record<string, unknown>;
      const price = b["price"] ?? b["last_price"] ?? b["bid"];
      return typeof price === "number" ? price : price != null ? Number(price) : null;
    },
  },
  sifting: {
    baseUrl: "https://api.sifting.io/v1",
    buildQuoteUrl: (symbol, externalSymbol, endpoint) => {
      const translated = translateSymbol(symbol, "sifting");
      if (!translated) return null;
      return `https://api.sifting.io/v1/last/quote/${endpoint ?? translated.endpoint}/${encodeURIComponent(externalSymbol ?? translated.ticker)}`;
    },
    extractPrice: (body) => {
      const b = body as Record<string, unknown>;
      // Sifting returns { bid, ask, ... } or { last_price, ... }
      const bid = b["bid"];
      const ask = b["ask"];
      if (typeof bid === "number" && typeof ask === "number") return (bid + ask) / 2;
      const price = b["last_price"] ?? b["price"] ?? b["p"];
      return typeof price === "number" ? price : price != null ? Number(price) : null;
    },
  },
  lse: {
    baseUrl: "https://api.londonstrategicedge.com/vault",
    buildQuoteUrl: (symbol, externalSymbol, endpoint) => {
      const translated = translateSymbol(symbol, "lse");
      if (!translated) return null;
      return `https://api.londonstrategicedge.com/vault/${endpoint ?? translated.endpoint}/quote?symbol=${encodeURIComponent(externalSymbol ?? translated.ticker)}`;
    },
    extractPrice: (body) => {
      const b = body as Record<string, unknown>;
      const price = b["price"] ?? b["last"] ?? b["close"] ?? b["bid"];
      return typeof price === "number" ? price : price != null ? Number(price) : null;
    },
  },
};

// ── Symbol helpers ─────────────────────────────────────────────────────────

function inferCategory(symbol: string): InstrumentCategory {
  return FEED_SYMBOL_MAP[symbol]?.category ?? "FOREX";
}

/** Map our forex/commodity symbol to a slash pair (e.g. EURUSD → EUR/USD). */
function forexToPair(symbol: string): string | null {
  const commodityPairs: Record<string, string> = {
    NGUSD: "NATGAS/USD",
    HGUSD: "XCU/USD",
    WHEATUSD: "WHEAT/USD",
    SUGARUSD: "SUGAR/USD",
  };
  if (commodityPairs[symbol]) return commodityPairs[symbol];
  if (symbol.length !== 6) return null;
  return `${symbol.slice(0, 3)}/${symbol.slice(3)}`;
}

/** Map a market symbol to the ticker expected by stock/equity quote endpoints. */
function providerTickerForEquityQuote(symbol: string): string {
  const map: Record<string, string> = {
    US30: "DIA", NAS100: "QQQ", SPX500: "SPY", US2000: "US2000", VIX: "VIX",
    GER40: "EWG", UK100: "EWU",
    FRA40: "EWQ", JPN225: "EWJ", VIXY: "VIXY",
    WTIUSD: "USO", XBRUSD: "BNO", XPTUSD: "PLT", XPDUSD: "PALL",
    NGUSD: "UNG", HGUSD: "CPER",
    XAUUSD: "GLD", XAGUSD: "SLV",
    AAPL: "AAPL", MSFT: "MSFT", NVDA: "NVDA", TSLA: "TSLA",
  };
  return map[symbol] ?? symbol;
}

// ── Feed client ─────────────────────────────────────────────────────────────

export class GenericFeed {
  private symbols: string[] = [];
  private categories: InstrumentCategory[] = [];
  private onPrice: PriceCallback;
  private pollTimer: NodeJS.Timeout | null = null;
  private currentIndex = 0;
  private rateLimited = false;
  private rateLimitTimer: NodeJS.Timeout | null = null;
  private intentionallyStopped = false;
  private mode: MarketDataMode;
  private provider: ProviderConfig | null;
  private mappings = new Map<string, string>();
  private endpoints = new Map<string, string>();

  constructor(onPrice: PriceCallback) {
    this.onPrice = onPrice;
    this.mode = getMarketDataMode();
    this.provider = PROVIDERS[this.mode] ?? null;
  }

  start(
    symbols: string[],
    mappings?: ReadonlyMap<string, string>,
    endpoints?: ReadonlyMap<string, string>,
    categories?: ReadonlyMap<string, InstrumentCategory>,
  ): void {
    this.symbols = symbols;
    this.mappings = new Map(mappings ?? []);
    this.endpoints = new Map(endpoints ?? []);
    this.categories = symbols.map((symbol) => categories?.get(symbol) ?? inferCategory(symbol));
    if (this.mode === "simulation" || !this.provider) {
      console.log(`📊 MARKET_DATA_MODE=${this.mode} — no REST polling provider active.`);
      return;
    }
    if (this.pollTimer || this.intentionallyStopped) return;
    this.intentionallyStopped = false;
    console.log(`📊 ${this.mode} feed started — polling ${symbols.length} instruments.`);
    void this.pollNext();
    this.pollTimer = setInterval(() => void this.pollNext(), POLL_INTERVAL_MS);
  }

  stop(): void {
    this.intentionallyStopped = true;
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    if (this.rateLimitTimer) { clearTimeout(this.rateLimitTimer); this.rateLimitTimer = null; }
  }

  private async pollNext(): Promise<void> {
    if (this.intentionallyStopped || this.rateLimited || this.symbols.length === 0 || !this.provider) return;
    const apiKey = requireFeedKey(this.mode);
    const symbol = this.symbols[this.currentIndex % this.symbols.length];
    this.currentIndex++;
    try {
      const url = this.provider.buildQuoteUrl(
        symbol,
        this.mappings.get(symbol),
        this.endpoints.get(symbol),
      );
      if (!url) return;
      const headers: Record<string, string> = {};
      if (this.mode === "tickerlayer") headers["x-api-key"] = apiKey;
      else if (this.mode === "sifting") headers["X-API-Key"] = apiKey;
      else if (this.mode === "lse") headers["Authorization"] = `Bearer ${apiKey}`;
      const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
      if (response.status === 429) throw new Error("429 rate limit");
      if (!response.ok) throw new Error(`${this.mode} returned ${response.status}`);
      const body = await response.json();
      const price = this.provider.extractPrice(body);
      if (price != null && Number.isFinite(price) && price > 0) {
        this.onPrice(symbol, price);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("429") || message.includes("rate limit")) {
        console.warn(`📊 ${this.mode} rate-limited — backing off for 60s.`);
        this.rateLimited = true;
        this.rateLimitTimer = setTimeout(() => { this.rateLimited = false; this.rateLimitTimer = null; }, RATE_LIMIT_BACKOFF_MS);
      } else {
        console.warn(`📊 ${this.mode} poll failed for ${symbol}:`, message);
      }
    }
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let _genericFeed: GenericFeed | null = null;

export function getGenericFeed(onPrice: PriceCallback): GenericFeed {
  if (!_genericFeed) {
    _genericFeed = new GenericFeed(onPrice);
  }
  return _genericFeed;
}
