/**
 * Historical OHLC adapter for Finnhub.
 *
 * Finnhub candle routes require the corresponding market-data entitlement. In
 * `auto` mode the adapter probes normally, opens a circuit only for the denied
 * endpoint after a 401/403, logs one actionable message, and keeps the
 * simulator's deterministic history.
 */
import { candleEndpointFor, feedSymbolFor, type FeedSymbolEntry } from "./symbolMap";
import {
  getFinnhubCandleMode,
  getMarketDataMode,
  requireFinnhubKey,
} from "./marketDataMode";
import { fetchFinnhub } from "./finnhubRequest";
import type { Candle, CandleInterval } from "./types";
import { INTERVAL_SECONDS } from "./types";
import { cacheGet, cacheSet } from "../cache";

const FINNHUB_BASE = "https://finnhub.io/api/v1";
const FOUR_HOUR_SECONDS = 4 * 60 * 60;
const FINNHUB_PAGE_CANDLES = 10_000;
const RESOLUTION_MAP: Record<Exclude<CandleInterval, "4h">, string> = {
  "1m": "1",
  "5m": "5",
  "15m": "15",
  "1h": "60",
  "1d": "D",
};
type RestCapability = "unknown" | "available" | "denied";
type CandleEndpoint = FeedSymbolEntry["candleEndpoint"];
const restCapability: Record<CandleEndpoint, RestCapability> = {
  forex: "unknown",
  crypto: "unknown",
  stock: "unknown",
};
const entitlementWarningsLogged = new Set<CandleEndpoint>();

interface FinnhubCandleResponse {
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v?: number[];
  t: number[];
  s: string;
}

export interface CandleRequestRange {
  from: number;
  to: number;
}

const localCache = new Map<string, { expiresAt: number; candles: Candle[] }>();
const inFlightRequests = new Map<string, Promise<Candle[] | null>>();
const MAX_LOCAL_CACHE_ENTRIES = 1_000;
let cacheHits = 0;
let cacheMisses = 0;
let deduplicatedRequests = 0;

function setLocalCache(key: string, candles: Candle[], ttlMs: number): void {
  const now = Date.now();
  for (const [cachedKey, value] of localCache) {
    if (value.expiresAt <= now) localCache.delete(cachedKey);
  }
  while (localCache.size >= MAX_LOCAL_CACHE_ENTRIES && !localCache.has(key)) {
    const oldestKey = localCache.keys().next().value;
    if (oldestKey == null) break;
    localCache.delete(oldestKey);
  }
  localCache.set(key, { expiresAt: now + ttlMs, candles });
}

export function planCandleRequestRanges(
  from: number,
  to: number,
  candleSeconds: number,
  maxCandles = FINNHUB_PAGE_CANDLES,
): CandleRequestRange[] {
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(to) ||
    !Number.isFinite(candleSeconds) ||
    !Number.isInteger(maxCandles) ||
    from >= to ||
    candleSeconds <= 0 ||
    maxCandles <= 0
  ) return [];

  const ranges: CandleRequestRange[] = [];
  const chunkSeconds = candleSeconds * maxCandles;
  for (let rangeFrom = from; rangeFrom < to;) {
    const rangeTo = Math.min(to, rangeFrom + chunkSeconds);
    ranges.push({ from: rangeFrom, to: rangeTo });
    rangeFrom = rangeTo;
  }
  return ranges;
}

export function aggregateFourHourCandles(hourlyCandles: Candle[]): Candle[] {
  const buckets = new Map<number, Candle>();
  const orderedCandles = [...hourlyCandles].sort((left, right) => left.time - right.time);

  for (const candle of orderedCandles) {
    const time = Math.floor(candle.time / FOUR_HOUR_SECONDS) * FOUR_HOUR_SECONDS;
    const bucket = buckets.get(time);
    if (bucket) {
      bucket.high = Math.max(bucket.high, candle.high);
      bucket.low = Math.min(bucket.low, candle.low);
      bucket.close = candle.close;
      bucket.volume += candle.volume;
    } else {
      buckets.set(time, { ...candle, time });
    }
  }

  return [...buckets.values()];
}

function handleEntitlementDenied(status: number, endpoint: CandleEndpoint): never | null {
  restCapability[endpoint] = "denied";
  const mode = getFinnhubCandleMode();
  const message =
    `Finnhub ${endpoint} candles returned HTTP ${status}. This endpoint requires the appropriate Finnhub market-data entitlement. ` +
    "Live WebSocket prices remain enabled; deterministic simulated history will be used for this endpoint.";
  if (!entitlementWarningsLogged.has(endpoint)) {
    entitlementWarningsLogged.add(endpoint);
    console.warn(`📊 ${message}`);
  }
  if (mode === "required") throw new Error(message);
  return null;
}

/** Fetch historical candles for one instrument at one interval. */
export async function fetchCandles(
  symbol: string,
  interval: CandleInterval,
  count: number,
  before?: number,
): Promise<Candle[] | null> {
  if (getMarketDataMode() !== "finnhub") return null;
  const entry = candleEndpointFor(symbol);
  if (!entry || !feedSymbolFor(symbol)) return null;
  const bucketSeconds = INTERVAL_SECONDS[interval];
  const cacheBefore = before ?? Math.floor(Date.now() / (bucketSeconds * 1_000)) * bucketSeconds;
  const key = `${symbol.toUpperCase()}:${interval}:${count}:${cacheBefore}`;
  const local = localCache.get(key);
  if (local && local.expiresAt > Date.now()) {
    cacheHits += 1;
    return local.candles.map((candle) => ({ ...candle }));
  }
  const inFlight = inFlightRequests.get(key);
  if (inFlight) {
    deduplicatedRequests += 1;
    return inFlight;
  }

  const sharedCacheKey = `market:candles:v1:${key}`;
  const request = (async () => {
    const shared = await cacheGet<Candle[]>(sharedCacheKey);
    if (shared && shared.length > 0) {
      cacheHits += 1;
      setLocalCache(key, shared, 10_000);
      return shared.map((candle) => ({ ...candle }));
    }

    cacheMisses += 1;
    const candles = await fetchCandlesUncached(symbol, interval, count, before);
    if (!candles?.length) return candles;
    const configuredTtl = Number(process.env.FINNHUB_CANDLE_CACHE_TTL_SECONDS ?? 60);
    const ttlSeconds = Number.isFinite(configuredTtl) && configuredTtl > 0
      ? Math.floor(configuredTtl)
      : 60;
    setLocalCache(key, candles, ttlSeconds * 1_000);
    await cacheSet(sharedCacheKey, candles, ttlSeconds);
    return candles;
  })()
    .finally(() => inFlightRequests.delete(key));
  inFlightRequests.set(key, request);
  return request;
}

async function fetchCandlesUncached(
  symbol: string,
  interval: CandleInterval,
  count: number,
  before?: number,
): Promise<Candle[] | null> {
  if (getMarketDataMode() !== "finnhub") return null;
  const candleMode = getFinnhubCandleMode();
  const entry = candleEndpointFor(symbol);
  const feedSymbol = feedSymbolFor(symbol);
  if (!entry || !feedSymbol) return null;
  if (candleMode === "disabled" || restCapability[entry] === "denied") return null;
  const apiKey = requireFinnhubKey();

  const seconds = INTERVAL_SECONDS[interval];
  const to = Math.min(before ?? Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000));
  const requestedFrom = to - seconds * count;
  const isFourHour = interval === "4h";
  const sourceSeconds = isFourHour ? INTERVAL_SECONDS["1h"] : seconds;
  const from = isFourHour
    ? Math.floor(requestedFrom / FOUR_HOUR_SECONDS) * FOUR_HOUR_SECONDS
    : requestedFrom;
  const resolution = isFourHour ? "60" : RESOLUTION_MAP[interval];
  const endpoint =
    entry === "forex"
      ? `${FINNHUB_BASE}/forex/candle`
      : entry === "crypto"
        ? `${FINNHUB_BASE}/crypto/candle`
        : `${FINNHUB_BASE}/stock/candle`;

  try {
    const requests = planCandleRequestRanges(from, to, sourceSeconds);
    const candlesByTime = new Map<number, Candle>();
    for (const range of requests) {
      const url = `${endpoint}?symbol=${encodeURIComponent(feedSymbol)}&resolution=${resolution}&from=${range.from}&to=${range.to - 1}&token=${apiKey}`;
      const response = await fetchFinnhub(url, {
        headers: { "User-Agent": "blckforest-market-adapter/1.0" },
      }, { timeoutMs: 10_000, circuitKey: `candles:${entry}` });
      if (response.status === 401 || response.status === 403) {
        return handleEntitlementDenied(response.status, entry);
      }

      if (!response.ok) {
        console.warn(`📉 Finnhub candle request ${symbol} ${interval} failed with HTTP ${response.status}; simulated history retained.`);
        return null;
      }

      const data = (await response.json()) as FinnhubCandleResponse;
      if (data.s === "no_data") {
        restCapability[entry] = "available";
        continue;
      }
      const length = data.t?.length ?? 0;
      if (
        data.s !== "ok" ||
        data.o?.length !== length ||
        data.h?.length !== length ||
        data.l?.length !== length ||
        data.c?.length !== length ||
        (data.v != null && data.v.length !== length)
      ) {
        console.warn(`📉 Finnhub candle request ${symbol} ${interval} returned an invalid response; simulated history retained.`);
        return null;
      }
      restCapability[entry] = "available";

      for (let index = 0; index < length; index += 1) {
        const point = {
          time: data.t[index],
          open: data.o[index],
          high: data.h[index],
          low: data.l[index],
          close: data.c[index],
          volume: data.v?.[index] ?? 0,
        };
        if (
          !Number.isFinite(point.time) ||
          point.time < range.from ||
          point.time >= range.to ||
          !Number.isFinite(point.open) ||
          !Number.isFinite(point.high) ||
          !Number.isFinite(point.low) ||
          !Number.isFinite(point.close) ||
          !Number.isFinite(point.volume) ||
          point.open <= 0 || point.high <= 0 || point.low <= 0 || point.close <= 0 ||
          point.volume < 0 ||
          point.low > point.high ||
          point.open < point.low || point.open > point.high ||
          point.close < point.low || point.close > point.high
        ) continue;
        candlesByTime.set(point.time, point);
      }
    }

    const candles = [...candlesByTime.values()].sort((left, right) => left.time - right.time);
    const result = isFourHour ? aggregateFourHourCandles(candles) : candles;
    return result.length > 0 ? result : null;
  } catch (error) {
    if (getFinnhubCandleMode() === "required") throw error;
    console.warn(`📉 Finnhub candle adapter unavailable (${error instanceof Error ? error.message : String(error)}); simulated history retained.`);
    return null;
  }
}

export function candleCacheHealth() {
  return {
    mode: getFinnhubCandleMode(),
    cacheHits,
    cacheMisses,
    deduplicatedRequests,
    inFlightRequests: inFlightRequests.size,
    localEntries: localCache.size,
    restCapabilities: { ...restCapability },
  };
}

/** Seed all instruments without repeating entitlement failures. */
export async function seedCandleHistory(
  symbols: string[],
  onCandles: (symbol: string, interval: CandleInterval, candles: Candle[]) => void,
): Promise<void> {
  if (getMarketDataMode() === "simulation") {
    console.log("📊 MARKET_DATA_MODE=simulation — using deterministic simulated candle history.");
    return;
  }
  requireFinnhubKey();
  const candleMode = getFinnhubCandleMode();
  if (candleMode === "disabled") {
    console.log("📊 FINNHUB_CANDLE_MODE=disabled — using simulated history with Finnhub live prices.");
    return;
  }

  console.log(`📊 Checking Finnhub historical-candle access for ${symbols.length} instruments…`);
  let fetched = 0;
  const endpoints = new Set(
    symbols.flatMap((symbol) => {
      const endpoint = candleEndpointFor(symbol);
      return endpoint ? [endpoint] : [];
    }),
  );

  for (let index = 0; index < symbols.length; index += 1) {
    const symbol = symbols[index];
    const candles = await fetchCandles(symbol, "1m", 300);
    if (!candles?.length) continue;
    onCandles(symbol, "1m", candles);
    fetched += 1;
  }

  const deniedEndpoints = [...endpoints].filter((endpoint) => restCapability[endpoint] === "denied");
  if (endpoints.size > 0 && deniedEndpoints.length === endpoints.size) {
    console.log(`📊 Historical source: simulated fallback for all ${symbols.length} instruments; Finnhub WebSocket remains independent.`);
  } else {
    const denied = deniedEndpoints.length > 0
      ? `; unavailable endpoints: ${deniedEndpoints.join(", ")}`
      : "";
    console.log(`📊 Historical source: ${fetched}/${symbols.length} instruments seeded from Finnhub; remaining instruments use simulation${denied}.`);
  }
}
