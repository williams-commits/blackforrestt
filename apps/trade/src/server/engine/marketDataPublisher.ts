import type { MarketDataRecord } from "../../lib/types";
import { getRedis } from "../redis";

const QUOTES_HASH = "blackforest:market-data:v1:quotes";
const QUOTES_CHANNEL = "blackforest:market-data:v1:updates";
const DEFAULT_TTL_SECONDS = 7 * 24 * 60 * 60;

const STORE_IF_NEWER_SCRIPT = `
local existing = redis.call("HGET", KEYS[1], ARGV[1])
if existing then
  local ok, old = pcall(cjson.decode, existing)
  if ok and old then
    local oldOrder = tonumber(old.provider_timestamp) or tonumber(old.fetched_at) or 0
    local newOrder = tonumber(ARGV[3]) or 0
    if oldOrder > newOrder then return 0 end
    if oldOrder == newOrder then
      local oldFetched = tonumber(old.fetched_at) or 0
      local newFetched = tonumber(ARGV[4]) or 0
      if oldFetched > newFetched then return 0 end
      local oldCacheUpdated = tonumber(old.cache_updated_at) or 0
      local newCacheUpdated = tonumber(ARGV[6]) or 0
      if oldFetched == newFetched and oldCacheUpdated > newCacheUpdated then return 0 end
    end
  end
end
redis.call("HSET", KEYS[1], ARGV[1], ARGV[2])
redis.call("EXPIRE", KEYS[1], ARGV[5])
redis.call("PUBLISH", KEYS[2], ARGV[2])
return 1
`;

let writes = 0;
let rejectedAsOlder = 0;
let writeFailures = 0;
let lastWriteAt: number | null = null;
let lastErrorAt: number | null = null;
let degraded = false;

export async function publishMarketDataRecord(record: MarketDataRecord): Promise<boolean> {
  try {
    const redis = await getRedis();
    const payload = JSON.stringify(record);
    const orderTimestamp = record.provider_timestamp ?? record.fetched_at ?? 0;
    const configuredTtl = Number(process.env.MARKET_DATA_SHARED_TTL_SECONDS ?? DEFAULT_TTL_SECONDS);
    const ttlSeconds = Number.isFinite(configuredTtl) && configuredTtl > 0
      ? Math.floor(configuredTtl)
      : DEFAULT_TTL_SECONDS;
    const stored = await redis.eval(STORE_IF_NEWER_SCRIPT, {
      keys: [QUOTES_HASH, QUOTES_CHANNEL],
      arguments: [
        record.symbol,
        payload,
        String(orderTimestamp),
        String(record.fetched_at ?? 0),
        String(ttlSeconds),
        String(record.cache_updated_at ?? record.fetched_at ?? 0),
      ],
    });
    if (Number(stored) === 1) {
      writes += 1;
      lastWriteAt = Date.now();
      if (degraded) console.info("Market-data Redis publishing recovered.");
      degraded = false;
      return true;
    }
    rejectedAsOlder += 1;
    return false;
  } catch (error) {
    writeFailures += 1;
    lastErrorAt = Date.now();
    if (!degraded) console.error("Market-data Redis publishing failed.", error);
    degraded = true;
    return false;
  }
}

export function marketDataPublisherHealth() {
  return {
    status: degraded ? "DEGRADED" : "UP",
    writes,
    rejectedAsOlder,
    writeFailures,
    lastWriteAt,
    lastErrorAt,
  } as const;
}
