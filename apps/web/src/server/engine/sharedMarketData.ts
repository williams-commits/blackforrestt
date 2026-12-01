import { getRedis } from "@/server/redis";
import { normalizeMarketSymbol } from "@/lib/marketDataFreshness";
import type { MarketDataRecord } from "@/lib/types";

const QUOTES_HASH = "blackforest:market-data:v1:quotes";

function finiteOrNull(value: unknown, min = Number.NEGATIVE_INFINITY): boolean {
  return value == null || (typeof value === "number" && Number.isFinite(value) && value >= min);
}

export function isMarketDataRecord(value: unknown): value is MarketDataRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<MarketDataRecord>;
  const statuses: MarketDataRecord["data_status"][] = [
    "FRESH", "DELAYED", "STALE", "UNAVAILABLE", "MARKET_CLOSED", "UNKNOWN", "SIMULATED",
  ];
  return typeof record.symbol === "string" &&
    record.symbol.trim().length > 0 &&
    finiteOrNull(record.current_price, Number.MIN_VALUE) &&
    finiteOrNull(record.bid, Number.MIN_VALUE) &&
    finiteOrNull(record.ask, Number.MIN_VALUE) &&
    finiteOrNull(record.change_pct) &&
    (record.provider == null || typeof record.provider === "string") &&
    finiteOrNull(record.provider_timestamp, Number.MIN_VALUE) &&
    finiteOrNull(record.fetched_at, Number.MIN_VALUE) &&
    finiteOrNull(record.cache_updated_at, Number.MIN_VALUE) &&
    finiteOrNull(record.last_successful_fetch, Number.MIN_VALUE) &&
    finiteOrNull(record.price_age_seconds, 0) &&
    finiteOrNull(record.fetch_age_seconds, 0) &&
    (record.fresh_after_ms == null || finiteOrNull(record.fresh_after_ms, Number.MIN_VALUE)) &&
    (record.stale_after_ms == null || finiteOrNull(record.stale_after_ms, Number.MIN_VALUE)) &&
    (record.market_closed_max_age_ms == null ||
      finiteOrNull(record.market_closed_max_age_ms, Number.MIN_VALUE)) &&
    (record.market_status === "OPEN" || record.market_status === "CLOSED" || record.market_status === "UNKNOWN") &&
    record.data_status != null &&
    statuses.includes(record.data_status) &&
    typeof record.is_stale === "boolean" &&
    typeof record.is_delayed === "boolean" &&
    typeof record.fallback_used === "boolean";
}

export async function readSharedMarketData(): Promise<Map<string, MarketDataRecord>> {
  const redis = await getRedis();
  const values = await redis.hGetAll(QUOTES_HASH);
  const records = new Map<string, MarketDataRecord>();
  for (const [symbol, raw] of Object.entries(values)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      console.error(`Invalid shared market-data JSON for ${symbol}.`, error);
      continue;
    }
    if (!isMarketDataRecord(parsed)) {
      console.error(`Invalid shared market-data record for ${symbol}.`);
      continue;
    }
    const normalizedSymbol = normalizeMarketSymbol(symbol);
    if (normalizeMarketSymbol(parsed.symbol) !== normalizedSymbol) {
      console.error(`Shared market-data symbol mismatch for ${symbol}.`);
      continue;
    }
    records.set(normalizedSymbol, parsed);
  }
  return records;
}
