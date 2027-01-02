import type { InstrumentCategory } from "./types";

const POLL_INTERVAL_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const COINGECKO_BASE = "https://api.coingecko.com/api/v3/simple/price";
const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";

export type FallbackProvider = "coingecko" | "yahoo";
export type FallbackPriceCallback = (
  symbol: string,
  price: number,
  timestamp: number,
  provider: FallbackProvider,
) => void;

const COINGECKO_IDS: Record<string, string> = {
  BTCUSD: "bitcoin", ETHUSD: "ethereum", SOLUSD: "solana", XRPUSD: "ripple",
  ADAUSD: "cardano", DOGEUSD: "dogecoin", LINKUSD: "chainlink", AVAXUSD: "avalanche-2",
  POLUSD: "polygon-ecosystem-token", LTCUSD: "litecoin", BCHUSD: "bitcoin-cash",
  DOTUSD: "polkadot", UNIUSD: "uniswap", ATOMUSD: "cosmos", BNBUSD: "binancecoin",
  TRXUSD: "tron", TONUSD: "the-open-network", SHIBUSD: "shiba-inu", XLMUSD: "stellar",
  ETCUSD: "ethereum-classic", FILUSD: "filecoin", ICPUSD: "internet-computer",
  NEARUSD: "near", APTUSD: "aptos", SUIUSD: "sui", AAVEUSD: "aave",
};

const YAHOO_COMMODITY: Record<string, string> = {
  XAUUSD: "GC=F", XAGUSD: "SI=F", WTIUSD: "CL=F", XBRUSD: "BZ=F",
  XPTUSD: "PL=F", XPDUSD: "PA=F", NGUSD: "NG=F", HGUSD: "HG=F",
};

const YAHOO_INDEX: Record<string, string> = {
  US30: "^DJI", NAS100: "^NDX", SPX500: "^GSPC", US2000: "^RUT",
  GER40: "^GDAXI", UK100: "^FTSE", FRA40: "^FCHI", JPN225: "^N225", VIX: "^VIX",
};

export function coingeckoIdFor(symbol: string): string | null {
  return COINGECKO_IDS[symbol.toUpperCase()] ?? null;
}

export function yahooTickerFor(symbol: string, category: InstrumentCategory): string | null {
  const normalized = symbol.toUpperCase();
  if (category === "CRYPTO") return null;
  if (category === "STOCK") return normalized;
  if (category === "COMMODITY") return YAHOO_COMMODITY[normalized] ?? null;
  if (category === "INDEX") return YAHOO_INDEX[normalized] ?? null;
  if (category === "FOREX" && /^[A-Z]{6}$/.test(normalized)) {
    return `${normalized}=X`;
  }
  return null;
}

export function fallbackActivationFor(
  categorySymbols: readonly string[],
  failedSymbols: ReadonlySet<string>,
  stateSymbol: string,
): boolean {
  const failedCount = categorySymbols.filter((symbol) => failedSymbols.has(symbol.toUpperCase())).length;
  if (categorySymbols.length >= 2 && failedCount >= 2) return true;
  return failedSymbols.has(stateSymbol.toUpperCase());
}

function latestYahooPrice(body: unknown): { price: number; timestamp: number } | null {
  if (!body || typeof body !== "object") return null;
  const chart = (body as Record<string, unknown>).chart;
  if (!chart || typeof chart !== "object") return null;
  const result = (chart as Record<string, unknown>).result;
  if (!Array.isArray(result) || !result[0] || typeof result[0] !== "object") return null;
  const point = result[0] as Record<string, unknown>;
  const meta = point.meta;
  const regularPrice = meta && typeof meta === "object"
    ? (meta as Record<string, unknown>).regularMarketPrice
    : null;
  const regularTime = meta && typeof meta === "object"
    ? (meta as Record<string, unknown>).regularMarketTime
    : null;
  const price = typeof regularPrice === "number" || typeof regularPrice === "string"
    ? Number(regularPrice)
    : Number.NaN;
  const timestamp = typeof regularTime === "number"
    ? regularTime * 1_000
    : Number.NaN;
  if (Number.isFinite(price) && price > 0 && Number.isFinite(timestamp) && timestamp > 0) {
    return { price, timestamp };
  }
  const timestamps = point.timestamp;
  const indicators = point.indicators;
  const quote = indicators && typeof indicators === "object"
    ? (indicators as Record<string, unknown>).quote
    : null;
  const close = Array.isArray(quote) && quote[0] && typeof quote[0] === "object"
    ? (quote[0] as Record<string, unknown>).close
    : null;
  if (!Array.isArray(timestamps) || !Array.isArray(close)) return null;
  for (let index = close.length - 1; index >= 0; index -= 1) {
    const closePrice = close[index];
    const time = timestamps[index];
    if (typeof closePrice !== "number" || !Number.isFinite(closePrice) || closePrice <= 0) continue;
    if (typeof time !== "number" || !Number.isFinite(time)) continue;
    return { price: closePrice, timestamp: time * 1_000 };
  }
  return null;
}

async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export class FallbackFeed {
  private active = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private pollRunning = false;
  private coingeckoMappings = new Map<string, string>();
  private yahooMappings = new Map<string, string>();
  private categories = new Map<string, InstrumentCategory>();

  constructor(private readonly onPrice: FallbackPriceCallback) {}

  start(
    coingeckoMappings: ReadonlyMap<string, string>,
    yahooMappings: ReadonlyMap<string, string>,
    categories: ReadonlyMap<string, InstrumentCategory>,
  ): void {
    this.coingeckoMappings = new Map(coingeckoMappings);
    this.yahooMappings = new Map(yahooMappings);
    this.categories = new Map(categories);
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.active.clear();
  }

  activate(symbol: string): void {
    const normalized = symbol.toUpperCase();
    if (this.active.has(normalized)) return;
    this.active.add(normalized);
    void this.poll();
  }

  deactivate(symbol: string): void {
    this.active.delete(symbol.toUpperCase());
  }

  private async poll(): Promise<void> {
    if (this.pollRunning || this.active.size === 0) return;
    this.pollRunning = true;
    try {
      const active = [...this.active];
      const crypto = active.filter((symbol) => this.categories.get(symbol) === "CRYPTO");
      const nonCrypto = active.filter((symbol) => this.categories.get(symbol) !== "CRYPTO");
      await this.pollCoinGecko(crypto);
      for (const symbol of nonCrypto) {
        await this.pollYahoo(symbol);
      }
    } finally {
      this.pollRunning = false;
    }
  }

  private async pollCoinGecko(symbols: string[]): Promise<void> {
    const ids = symbols.map((symbol) => this.coingeckoMappings.get(symbol)).filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;
    try {
      const body = await fetchJson(`${COINGECKO_BASE}?ids=${encodeURIComponent(ids.join(","))}&vs_currencies=usd&include_last_updated_at=true`);
      if (!body || typeof body !== "object") return;
      const data = body as Record<string, unknown>;
      for (const symbol of symbols) {
        const id = this.coingeckoMappings.get(symbol);
        if (!id) continue;
        const entry = data[id];
        if (!entry || typeof entry !== "object") continue;
        const price = (entry as Record<string, unknown>).usd;
        const updated = (entry as Record<string, unknown>).last_updated_at;
        if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) continue;
        const timestamp = typeof updated === "number" ? updated * 1_000 : Date.now();
        this.onPrice(symbol, price, timestamp, "coingecko");
      }
    } catch {
      // Silent fallback: the primary feed remains authoritative when this request fails.
    }
  }

  private async pollYahoo(symbol: string): Promise<void> {
    const category = this.categories.get(symbol);
    if (!category) return;
    const ticker = this.yahooMappings.get(symbol);
    if (!ticker) return;
    try {
      const body = await fetchJson(`${YAHOO_BASE}/${encodeURIComponent(ticker)}?interval=1m&range=1d`);
      const latest = latestYahooPrice(body);
      if (latest) this.onPrice(symbol, latest.price, latest.timestamp, "yahoo");
    } catch {
      // Silent fallback: the primary feed remains authoritative when this request fails.
    }
  }
}

let fallbackFeed: FallbackFeed | null = null;

export function getFallbackFeed(onPrice: FallbackPriceCallback): FallbackFeed {
  if (!fallbackFeed) fallbackFeed = new FallbackFeed(onPrice);
  return fallbackFeed;
}
