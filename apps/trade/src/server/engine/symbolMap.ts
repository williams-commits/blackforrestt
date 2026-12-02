/**
 * Symbol map — translates our instrument symbols (e.g. "AUDCAD") into the
 * Finnhub feed symbols (e.g. "OANDA:AUD_CAD") for both the WebSocket trade
 * stream and the REST candle endpoints.
 *
 * Conventions:
 *   Forex / Commodities → OANDA: prefix, underscore pair separator.
 *   Crypto              → BINANCE: prefix, no separator, USDT quote.
 * Indices             → Finnhub OANDA CFDs where available, with ETF proxies
 *                          for the existing US benchmarks.
 *
 * Reverse map (Finnhub symbol → ours) is also built for fast lookup in the
 * WebSocket message handler, where we receive { s: "OANDA:EUR_USD", p, t }.
 */
import type { InstrumentCategory } from "./types";

export interface FeedSymbolEntry {
  /** Our internal instrument symbol, e.g. "AUDCAD". */
  symbol: string;
  /** Finnhub symbol, e.g. "OANDA:AUD_CAD" or "BINANCE:BTCUSDT". */
  feedSymbol: string;
  /** Which REST candle endpoint to use. */
  candleEndpoint: "forex" | "crypto" | "stock";
  category: InstrumentCategory;
}

export const MAX_FINNHUB_SUBSCRIPTIONS = 50;

export const FEED_SYMBOL_MAP: Record<string, FeedSymbolEntry> = {
  // ── Forex (majors + crosses) ─────────────────────────────────────────────
  AUDCAD: { symbol: "AUDCAD", feedSymbol: "OANDA:AUD_CAD", candleEndpoint: "forex", category: "FOREX" },
  EURUSD: { symbol: "EURUSD", feedSymbol: "OANDA:EUR_USD", candleEndpoint: "forex", category: "FOREX" },
  GBPUSD: { symbol: "GBPUSD", feedSymbol: "OANDA:GBP_USD", candleEndpoint: "forex", category: "FOREX" },
  USDJPY: { symbol: "USDJPY", feedSymbol: "OANDA:USD_JPY", candleEndpoint: "forex", category: "FOREX" },
  AUDUSD: { symbol: "AUDUSD", feedSymbol: "OANDA:AUD_USD", candleEndpoint: "forex", category: "FOREX" },
  USDCAD: { symbol: "USDCAD", feedSymbol: "OANDA:USD_CAD", candleEndpoint: "forex", category: "FOREX" },
  NZDUSD: { symbol: "NZDUSD", feedSymbol: "OANDA:NZD_USD", candleEndpoint: "forex", category: "FOREX" },
  EURGBP: { symbol: "EURGBP", feedSymbol: "OANDA:EUR_GBP", candleEndpoint: "forex", category: "FOREX" },
  USDCHF: { symbol: "USDCHF", feedSymbol: "OANDA:USD_CHF", candleEndpoint: "forex", category: "FOREX" },
  EURJPY: { symbol: "EURJPY", feedSymbol: "OANDA:EUR_JPY", candleEndpoint: "forex", category: "FOREX" },
  GBPJPY: { symbol: "GBPJPY", feedSymbol: "OANDA:GBP_JPY", candleEndpoint: "forex", category: "FOREX" },
  EURCHF: { symbol: "EURCHF", feedSymbol: "OANDA:EUR_CHF", candleEndpoint: "forex", category: "FOREX" },
  EURAUD: { symbol: "EURAUD", feedSymbol: "OANDA:EUR_AUD", candleEndpoint: "forex", category: "FOREX" },
  GBPCAD: { symbol: "GBPCAD", feedSymbol: "OANDA:GBP_CAD", candleEndpoint: "forex", category: "FOREX" },
  CHFJPY: { symbol: "CHFJPY", feedSymbol: "OANDA:CHF_JPY", candleEndpoint: "forex", category: "FOREX" },
  AUDJPY: { symbol: "AUDJPY", feedSymbol: "OANDA:AUD_JPY", candleEndpoint: "forex", category: "FOREX" },

  // ── Commodities (metals + energy) ────────────────────────────────────────
  XAUUSD: { symbol: "XAUUSD", feedSymbol: "OANDA:XAU_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  XAGUSD: { symbol: "XAGUSD", feedSymbol: "OANDA:XAG_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  WTIUSD: { symbol: "WTIUSD", feedSymbol: "OANDA:WTI_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  XBRUSD: { symbol: "XBRUSD", feedSymbol: "OANDA:BCO_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  XPTUSD: { symbol: "XPTUSD", feedSymbol: "OANDA:XPT_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  XPDUSD: { symbol: "XPDUSD", feedSymbol: "OANDA:XPD_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  NGUSD:  { symbol: "NGUSD",  feedSymbol: "OANDA:NATGAS_USD", candleEndpoint: "forex", category: "COMMODITY" },
  HGUSD:  { symbol: "HGUSD",  feedSymbol: "OANDA:XCU_USD",    candleEndpoint: "forex", category: "COMMODITY" },
  // ── Indices (US ETFs + European/Asian via OANDA CFDs) ─────────────────────
  US30:   { symbol: "US30",   feedSymbol: "DIA",            candleEndpoint: "stock", category: "INDEX" },
  NAS100: { symbol: "NAS100", feedSymbol: "QQQ",            candleEndpoint: "stock", category: "INDEX" },
  SPX500: { symbol: "SPX500", feedSymbol: "SPY",            candleEndpoint: "stock", category: "INDEX" },
  US2000: { symbol: "US2000", feedSymbol: "OANDA:US2000_USD", candleEndpoint: "forex", category: "INDEX" },
  GER40:  { symbol: "GER40",  feedSymbol: "OANDA:DE40_EUR", candleEndpoint: "forex", category: "INDEX" },
  UK100:  { symbol: "UK100",  feedSymbol: "OANDA:UK100_GBP",candleEndpoint: "forex", category: "INDEX" },
  FRA40:  { symbol: "FRA40",  feedSymbol: "OANDA:FR40_EUR", candleEndpoint: "forex", category: "INDEX" },
  JPN225: { symbol: "JPN225", feedSymbol: "OANDA:JP225_USD",candleEndpoint: "forex", category: "INDEX" },
  VIXY:   { symbol: "VIXY",   feedSymbol: "VIXY",           candleEndpoint: "stock", category: "STOCK" },
  VIX:    { symbol: "VIX",    feedSymbol: "CBOE:VIX",       candleEndpoint: "stock", category: "INDEX" },
  // ── Crypto ───────────────────────────────────────────────────────────────
  BTCUSD:   { symbol: "BTCUSD",   feedSymbol: "BINANCE:BTCUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  ETHUSD:   { symbol: "ETHUSD",   feedSymbol: "BINANCE:ETHUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  SOLUSD:   { symbol: "SOLUSD",   feedSymbol: "BINANCE:SOLUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  XRPUSD:   { symbol: "XRPUSD",   feedSymbol: "BINANCE:XRPUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  ADAUSD:   { symbol: "ADAUSD",   feedSymbol: "BINANCE:ADAUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  DOGEUSD:  { symbol: "DOGEUSD",  feedSymbol: "BINANCE:DOGEUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },
  LINKUSD:  { symbol: "LINKUSD",  feedSymbol: "BINANCE:LINKUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },
  AVAXUSD:  { symbol: "AVAXUSD",  feedSymbol: "BINANCE:AVAXUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },
  POLUSD:   { symbol: "POLUSD",   feedSymbol: "BINANCE:POLUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  LTCUSD:   { symbol: "LTCUSD",   feedSymbol: "BINANCE:LTCUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  BCHUSD:   { symbol: "BCHUSD",   feedSymbol: "BINANCE:BCHUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  DOTUSD:   { symbol: "DOTUSD",   feedSymbol: "BINANCE:DOTUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  UNIUSD:   { symbol: "UNIUSD",   feedSymbol: "BINANCE:UNIUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  ATOMUSD:  { symbol: "ATOMUSD",  feedSymbol: "BINANCE:ATOMUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },
  BNBUSD:   { symbol: "BNBUSD",   feedSymbol: "BINANCE:BNBUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  TRXUSD:   { symbol: "TRXUSD",   feedSymbol: "BINANCE:TRXUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  TONUSD:   { symbol: "TONUSD",   feedSymbol: "BINANCE:TONUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  SHIBUSD:  { symbol: "SHIBUSD",  feedSymbol: "BINANCE:SHIBUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },
  XLMUSD:   { symbol: "XLMUSD",   feedSymbol: "BINANCE:XLMUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  ETCUSD:   { symbol: "ETCUSD",   feedSymbol: "BINANCE:ETCUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  FILUSD:   { symbol: "FILUSD",   feedSymbol: "BINANCE:FILUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  ICPUSD:   { symbol: "ICPUSD",   feedSymbol: "BINANCE:ICPUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  NEARUSD:  { symbol: "NEARUSD",  feedSymbol: "BINANCE:NEARUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },
  APTUSD:   { symbol: "APTUSD",   feedSymbol: "BINANCE:APTUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  SUIUSD:   { symbol: "SUIUSD",   feedSymbol: "BINANCE:SUIUSDT",   candleEndpoint: "crypto", category: "CRYPTO" },
  AAVEUSD:  { symbol: "AAVEUSD",  feedSymbol: "BINANCE:AAVEUSDT",  candleEndpoint: "crypto", category: "CRYPTO" },

  // ── Stocks ───────────────────────────────────────────────────────────────
  AAPL: { symbol: "AAPL", feedSymbol: "AAPL", candleEndpoint: "stock", category: "STOCK" },
  MSFT: { symbol: "MSFT", feedSymbol: "MSFT", candleEndpoint: "stock", category: "STOCK" },
  NVDA: { symbol: "NVDA", feedSymbol: "NVDA", candleEndpoint: "stock", category: "STOCK" },
  TSLA: { symbol: "TSLA", feedSymbol: "TSLA", candleEndpoint: "stock", category: "STOCK" },
  AMZN: { symbol: "AMZN", feedSymbol: "AMZN", candleEndpoint: "stock", category: "STOCK" },
  GOOGL: { symbol: "GOOGL", feedSymbol: "GOOGL", candleEndpoint: "stock", category: "STOCK" },
  META: { symbol: "META", feedSymbol: "META", candleEndpoint: "stock", category: "STOCK" },
  AMD: { symbol: "AMD", feedSymbol: "AMD", candleEndpoint: "stock", category: "STOCK" },
  JPM: { symbol: "JPM", feedSymbol: "JPM", candleEndpoint: "stock", category: "STOCK" },
  ANT: { symbol: "ANT", feedSymbol: "ANT", candleEndpoint: "stock", category: "STOCK" },
  AI: { symbol: "AI", feedSymbol: "AI", candleEndpoint: "stock", category: "STOCK" },
  PLTR: { symbol: "PLTR", feedSymbol: "PLTR", candleEndpoint: "stock", category: "STOCK" },
  SOUN: { symbol: "SOUN", feedSymbol: "SOUN", candleEndpoint: "stock", category: "STOCK" },
  BBAI: { symbol: "BBAI", feedSymbol: "BBAI", candleEndpoint: "stock", category: "STOCK" },
  PATH: { symbol: "PATH", feedSymbol: "PATH", candleEndpoint: "stock", category: "STOCK" },
  NBIS: { symbol: "NBIS", feedSymbol: "NBIS", candleEndpoint: "stock", category: "STOCK" },
  CRWV: { symbol: "CRWV", feedSymbol: "CRWV", candleEndpoint: "stock", category: "STOCK" },
  TEM: { symbol: "TEM", feedSymbol: "TEM", candleEndpoint: "stock", category: "STOCK" },
  AVGO: { symbol: "AVGO", feedSymbol: "AVGO", candleEndpoint: "stock", category: "STOCK" },
  ARM: { symbol: "ARM", feedSymbol: "ARM", candleEndpoint: "stock", category: "STOCK" },
  TSM: { symbol: "TSM", feedSymbol: "TSM", candleEndpoint: "stock", category: "STOCK" },
  MU: { symbol: "MU", feedSymbol: "MU", candleEndpoint: "stock", category: "STOCK" },
  MRVL: { symbol: "MRVL", feedSymbol: "MRVL", candleEndpoint: "stock", category: "STOCK" },
  QCOM: { symbol: "QCOM", feedSymbol: "QCOM", candleEndpoint: "stock", category: "STOCK" },
  ASML: { symbol: "ASML", feedSymbol: "ASML", candleEndpoint: "stock", category: "STOCK" },
  AMAT: { symbol: "AMAT", feedSymbol: "AMAT", candleEndpoint: "stock", category: "STOCK" },
  LRCX: { symbol: "LRCX", feedSymbol: "LRCX", candleEndpoint: "stock", category: "STOCK" },
  SMCI: { symbol: "SMCI", feedSymbol: "SMCI", candleEndpoint: "stock", category: "STOCK" },
  DELL: { symbol: "DELL", feedSymbol: "DELL", candleEndpoint: "stock", category: "STOCK" },
  HPE: { symbol: "HPE", feedSymbol: "HPE", candleEndpoint: "stock", category: "STOCK" },
  VRT: { symbol: "VRT", feedSymbol: "VRT", candleEndpoint: "stock", category: "STOCK" },
  ANET: { symbol: "ANET", feedSymbol: "ANET", candleEndpoint: "stock", category: "STOCK" },
  SNPS: { symbol: "SNPS", feedSymbol: "SNPS", candleEndpoint: "stock", category: "STOCK" },
  CDNS: { symbol: "CDNS", feedSymbol: "CDNS", candleEndpoint: "stock", category: "STOCK" },
  IBM: { symbol: "IBM", feedSymbol: "IBM", candleEndpoint: "stock", category: "STOCK" },
  INTC: { symbol: "INTC", feedSymbol: "INTC", candleEndpoint: "stock", category: "STOCK" },
  ORCL: { symbol: "ORCL", feedSymbol: "ORCL", candleEndpoint: "stock", category: "STOCK" },
  CRM: { symbol: "CRM", feedSymbol: "CRM", candleEndpoint: "stock", category: "STOCK" },
  NOW: { symbol: "NOW", feedSymbol: "NOW", candleEndpoint: "stock", category: "STOCK" },
  SNOW: { symbol: "SNOW", feedSymbol: "SNOW", candleEndpoint: "stock", category: "STOCK" },
  ADBE: { symbol: "ADBE", feedSymbol: "ADBE", candleEndpoint: "stock", category: "STOCK" },

  // Listed commodity funds keep the chart and quote feed on the same market.
  CORNUSD: { symbol: "CORNUSD", feedSymbol: "CORN", candleEndpoint: "stock", category: "COMMODITY" },
  WEATUSD: { symbol: "WEATUSD", feedSymbol: "WEAT", candleEndpoint: "stock", category: "COMMODITY" },
  SOYBUSD: { symbol: "SOYBUSD", feedSymbol: "SOYB", candleEndpoint: "stock", category: "COMMODITY" },
  WHEATUSD: { symbol: "WHEATUSD", feedSymbol: "OANDA:WHEAT_USD", candleEndpoint: "forex", category: "COMMODITY" },
  SUGARUSD: { symbol: "SUGARUSD", feedSymbol: "OANDA:SUGAR_USD", candleEndpoint: "forex", category: "COMMODITY" },
};

export function selectFinnhubSymbols(symbols: readonly string[]): string[] {
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const symbol of symbols) {
    if (!Object.prototype.hasOwnProperty.call(FEED_SYMBOL_MAP, symbol) || seen.has(symbol)) continue;
    seen.add(symbol);
    selected.push(symbol);
    if (selected.length === MAX_FINNHUB_SUBSCRIPTIONS) break;
  }
  return selected;
}

/** Reverse lookup: Finnhub symbol → our symbol. */
export const FEED_REVERSE_MAP: Record<string, string> = Object.fromEntries(
  Object.values(FEED_SYMBOL_MAP).map((e) => [e.feedSymbol, e.symbol]),
);

/** Get the Finnhub symbol for our instrument (falls back to our symbol if unmapped). */
export function feedSymbolFor(symbol: string): string | null {
  return FEED_SYMBOL_MAP[symbol]?.feedSymbol ?? null;
}

/** Resolve our instrument symbol from a Finnhub feed symbol. */
export function symbolFromFeed(feedSymbol: string): string | null {
  return FEED_REVERSE_MAP[feedSymbol] ?? null;
}

/** Which REST candle endpoint category applies to this instrument. */
export function candleEndpointFor(symbol: string): FeedSymbolEntry["candleEndpoint"] | null {
  return FEED_SYMBOL_MAP[symbol]?.candleEndpoint ?? null;
}
