import type { InstrumentCategory, MarketDataRecord, Quote } from "./types";
import type { MarketHoursView } from "./marketHours";

export const MAX_EXECUTABLE_QUOTE_AGE_MS = 5 * 60_000;

export interface MarketDataFreshnessPolicy {
  freshAfterMs: number;
  staleAfterMs: number;
  marketClosedMaxAgeMs: number;
}

export function hasUsableMarketPrice(
  record: Pick<MarketDataRecord, "current_price"> &
    Partial<Pick<MarketDataRecord, "data_status">>,
): boolean {
  return record.data_status !== "UNAVAILABLE" &&
    typeof record.current_price === "number" &&
    Number.isFinite(record.current_price) &&
    record.current_price > 0;
}

export function isMarketDataUnavailable(status: MarketDataRecord["data_status"]): boolean {
  return status === "UNAVAILABLE";
}

export function marketDataRecordsHealthy(
  records: readonly Pick<MarketDataRecord, "data_status">[],
): boolean {
  return records.length > 0 && records.every((record) =>
    ["FRESH", "DELAYED", "MARKET_CLOSED"].includes(record.data_status),
  );
}

export const DEFAULT_MARKET_DATA_POLICIES: Record<InstrumentCategory, MarketDataFreshnessPolicy> = {
  FOREX: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
  COMMODITY: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
  INDEX: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
  CRYPTO: { freshAfterMs: 15_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 5 * 60_000 },
  STOCK: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
};

export type StaleQuoteDecision =
  | { allowed: true; useStalePrice: boolean }
  | { allowed: false; reason: "MARKET_CLOSED" | "NO_VALID_QUOTE" };

export function normalizeMarketSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function unavailableMarketData(
  symbol: string,
  marketStatus: MarketDataRecord["market_status"] = "UNKNOWN",
): MarketDataRecord {
  return {
    symbol: normalizeMarketSymbol(symbol),
    current_price: null,
    bid: null,
    ask: null,
    change_pct: null,
    provider: null,
    provider_timestamp: null,
    fetched_at: null,
    cache_updated_at: null,
    last_successful_fetch: null,
    price_age_seconds: null,
    fetch_age_seconds: null,
    market_status: marketStatus,
    data_status: "UNAVAILABLE",
    is_stale: false,
    is_delayed: false,
    fallback_used: false,
  };
}

export function classifyMarketData(
  record: Pick<
    MarketDataRecord,
    | "symbol"
    | "current_price"
    | "bid"
    | "ask"
    | "change_pct"
    | "provider"
    | "provider_timestamp"
    | "fetched_at"
    | "cache_updated_at"
    | "last_successful_fetch"
    | "fallback_used"
  >,
  marketStatus: MarketDataRecord["market_status"],
  policy: MarketDataFreshnessPolicy,
  now = Date.now(),
): MarketDataRecord {
  const providerTimestamp = record.provider_timestamp;
  const fetchedAt = record.fetched_at;
  const priceAgeMs = providerTimestamp == null ? null : now - providerTimestamp;
  const fetchAgeMs = fetchedAt == null ? null : now - fetchedAt;
  let dataStatus: MarketDataRecord["data_status"];

  if (record.provider === "simulation") {
    dataStatus = "SIMULATED";
  } else if (
    record.current_price == null ||
    !Number.isFinite(record.current_price) ||
    record.current_price <= 0
  ) {
    dataStatus = "UNAVAILABLE";
  } else if (
    providerTimestamp == null ||
    !Number.isFinite(providerTimestamp) ||
    providerTimestamp <= 0 ||
    priceAgeMs == null ||
    priceAgeMs < -5_000
  ) {
    dataStatus = "UNKNOWN";
  } else if (
    marketStatus === "CLOSED" &&
    priceAgeMs <= policy.marketClosedMaxAgeMs
  ) {
    dataStatus = "MARKET_CLOSED";
  } else if (priceAgeMs > policy.staleAfterMs) {
    dataStatus = "STALE";
  } else if (priceAgeMs > policy.freshAfterMs) {
    dataStatus = "DELAYED";
  } else {
    dataStatus = "FRESH";
  }

  return {
    ...record,
    symbol: normalizeMarketSymbol(record.symbol),
    market_status: marketStatus,
    data_status: dataStatus,
    price_age_seconds: priceAgeMs == null ? null : Math.max(0, Math.floor(priceAgeMs / 1_000)),
    fetch_age_seconds: fetchAgeMs == null ? null : Math.max(0, Math.floor(fetchAgeMs / 1_000)),
    is_stale: dataStatus === "STALE",
    is_delayed: dataStatus === "DELAYED",
    fresh_after_ms: policy.freshAfterMs,
    stale_after_ms: policy.staleAfterMs,
    market_closed_max_age_ms: policy.marketClosedMaxAgeMs,
  };
}

export function quoteAgeMs(quote: Quote | null, now = Date.now()): number | null {
  return quote && quote.time > 0 ? Math.max(0, now - quote.time) : null;
}

export function formatQuoteAge(ageMs: number | null): string {
  if (ageMs == null || !Number.isFinite(ageMs)) return "unknown";
  const totalSeconds = Math.floor(Math.max(0, ageMs) / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function isValidQuoteTimestamp(timestamp: number, now = Date.now()): boolean {
  return Number.isFinite(timestamp) &&
    timestamp > 0 &&
    timestamp <= now + 5_000;
}

export function staleQuoteDecision(
  marketHours: Pick<MarketHoursView, "isOpen" | "canTrade">,
  quoteTimestamp: number,
  now = Date.now(),
): StaleQuoteDecision {
  if (!marketHours.isOpen) return { allowed: false, reason: "MARKET_CLOSED" };
  if (!isValidQuoteTimestamp(quoteTimestamp, now)) {
    return { allowed: false, reason: "NO_VALID_QUOTE" };
  }
  if (marketHours.canTrade) return { allowed: true, useStalePrice: false };
  return { allowed: true, useStalePrice: true };
}

export function isExecutableQuote(
  quote: Quote | null,
  symbol: string,
  now = Date.now(),
  maxAgeMs?: number,
): boolean {
  const ageMs = quoteAgeMs(quote, now);
  const maximumAgeMs = maxAgeMs ?? quote?.marketData.stale_after_ms ?? MAX_EXECUTABLE_QUOTE_AGE_MS;
  return Boolean(
    quote &&
    quote.symbol === symbol &&
    quote.time <= now + 5_000 &&
    ageMs != null &&
    ageMs <= maximumAgeMs,
  );
}
