import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyMarketData,
  DEFAULT_MARKET_DATA_POLICIES,
  hasUsableMarketPrice,
  isMarketDataUnavailable,
  unavailableMarketData,
} from "../src/lib/marketDataFreshness.js";
import { isMarketDataRecord } from "../src/server/engine/sharedMarketData.js";
import type { MarketDataRecord } from "../src/lib/types.js";

function record(now: number, providerTimestamp: number | null): MarketDataRecord {
  return {
    symbol: " eurusd ",
    current_price: 1.1,
    bid: 1.0999,
    ask: 1.1001,
    change_pct: 0.1,
    provider: "finnhub",
    provider_timestamp: providerTimestamp,
    fetched_at: now,
    cache_updated_at: now,
    last_successful_fetch: now,
    price_age_seconds: null,
    fetch_age_seconds: null,
    market_status: "OPEN",
    data_status: "UNKNOWN",
    is_stale: false,
    is_delayed: false,
    fallback_used: false,
  };
}

test("shared market records distinguish fresh, delayed, and stale provider timestamps", () => {
  const now = 1_800_000_000_000;
  const policy = DEFAULT_MARKET_DATA_POLICIES.FOREX;

  assert.equal(classifyMarketData(record(now, now - 20_000), "OPEN", policy, now).data_status, "FRESH");
  assert.equal(classifyMarketData(record(now, now - 90_000), "OPEN", policy, now).data_status, "DELAYED");
  assert.equal(classifyMarketData(record(now, now - 6 * 60_000), "OPEN", policy, now).data_status, "STALE");
});

test("missing and invalid prices are unavailable, while missing timestamps remain unknown", () => {
  const now = 1_800_000_000_000;

  assert.equal(classifyMarketData(record(now, null), "OPEN", DEFAULT_MARKET_DATA_POLICIES.FOREX, now).data_status, "UNKNOWN");
  assert.equal(
    classifyMarketData({ ...record(now, now), current_price: 0 }, "OPEN", DEFAULT_MARKET_DATA_POLICIES.FOREX, now).data_status,
    "UNAVAILABLE",
  );
  assert.equal(unavailableMarketData(" eurusd ").current_price, null);
});

test("UI availability rejects null, zero, and non-finite market prices", () => {
  assert.equal(hasUsableMarketPrice({ current_price: 1.1 }), true);
  assert.equal(hasUsableMarketPrice({ current_price: 1.1, data_status: "UNAVAILABLE" }), false);
  assert.equal(hasUsableMarketPrice({ current_price: null }), false);
  assert.equal(hasUsableMarketPrice({ current_price: 0 }), false);
  assert.equal(hasUsableMarketPrice({ current_price: Number.NaN }), false);
});

test("only unavailable market data disables asset selection", () => {
  assert.equal(isMarketDataUnavailable("UNAVAILABLE"), true);
  assert.equal(isMarketDataUnavailable("STALE"), false);
  assert.equal(isMarketDataUnavailable("MARKET_CLOSED"), false);
});

test("a recent last-known quote is market-closed, not stale", () => {
  const now = 1_800_000_000_000;
  const closed = classifyMarketData(
    record(now, now - 2 * 60 * 60_000),
    "CLOSED",
    DEFAULT_MARKET_DATA_POLICIES.FOREX,
    now,
  );

  assert.equal(closed.data_status, "MARKET_CLOSED");
  assert.equal(closed.is_stale, false);
});

test("shared Redis records reject invalid prices and tolerate unknown provider timestamps", () => {
  const now = 1_800_000_000_000;
  assert.equal(isMarketDataRecord(record(now, null)), true);
  assert.equal(isMarketDataRecord({ ...record(now, now), current_price: 0 }), false);
  assert.equal(isMarketDataRecord({ ...record(now, now), bid: Number.NaN }), false);
});
