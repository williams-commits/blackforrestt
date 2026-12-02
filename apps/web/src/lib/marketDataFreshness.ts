import type {
  InstrumentCategory,
  MarketDataRecord,
} from "./types";

export interface MarketDataFreshnessPolicy {
  freshAfterMs: number;
  staleAfterMs: number;
  marketClosedMaxAgeMs: number;
}

export const DEFAULT_MARKET_DATA_POLICIES: Record<InstrumentCategory, MarketDataFreshnessPolicy> = {
  FOREX: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
  COMMODITY: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
  INDEX: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
  CRYPTO: { freshAfterMs: 15_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 5 * 60_000 },
  STOCK: { freshAfterMs: 60_000, staleAfterMs: 5 * 60_000, marketClosedMaxAgeMs: 72 * 60 * 60_000 },
};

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

export function normalizeMarketSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function classifyMarketData(
  record: MarketDataRecord,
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
