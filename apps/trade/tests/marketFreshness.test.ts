import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyMarketData,
  DEFAULT_MARKET_DATA_POLICIES,
  formatQuoteAge,
  hasUsableMarketPrice,
  isMarketDataUnavailable,
  isExecutableQuote,
  MAX_EXECUTABLE_QUOTE_AGE_MS,
  marketDataRecordsHealthy,
  isValidQuoteTimestamp,
  staleQuoteDecision,
} from "../src/lib/marketFreshness.js";
import { fmtPrice } from "../src/lib/format.js";
import type { Quote } from "../src/lib/types.js";
import type { MarketHoursView } from "../src/lib/marketHours.js";

test("quote age labels remain readable for long stale intervals", () => {
  assert.equal(formatQuoteAge(42_000), "42s");
  assert.equal(formatQuoteAge(65_000), "1m 5s");
  assert.equal(formatQuoteAge(7_325_000), "2h 2m");
  assert.equal(formatQuoteAge(null), "unknown");
});

test("invalid prices are unavailable while missing provider timestamps are unknown", () => {
  const now = 1_800_000_000_000;
  const validQuote = {
    symbol: "EURUSD",
    current_price: 1.1,
    bid: 1.0999,
    ask: 1.1001,
    change_pct: 0,
    provider: "finnhub",
    provider_timestamp: now,
    fetched_at: now,
    cache_updated_at: now,
    last_successful_fetch: now,
    fallback_used: false,
  } as const;

  assert.equal(
    classifyMarketData({ ...validQuote, current_price: 0 }, "OPEN", DEFAULT_MARKET_DATA_POLICIES.FOREX, now).data_status,
    "UNAVAILABLE",
  );
  assert.equal(
    classifyMarketData({ ...validQuote, provider_timestamp: null }, "OPEN", DEFAULT_MARKET_DATA_POLICIES.FOREX, now).data_status,
    "UNKNOWN",
  );
});

test("unavailable market prices render as an em dash", () => {
  assert.equal(hasUsableMarketPrice({ current_price: 1.2 }), true);
  assert.equal(hasUsableMarketPrice({ current_price: 1.2, data_status: "UNAVAILABLE" }), false);
  assert.equal(hasUsableMarketPrice({ current_price: 0 }), false);
  assert.equal(hasUsableMarketPrice({ current_price: null }), false);
  assert.equal(fmtPrice(0, 4), "—");
  assert.equal(fmtPrice(-1, 4), "—");
  assert.equal(fmtPrice(null, 4), "—");
});

test("only unavailable market data disables asset selection", () => {
  assert.equal(isMarketDataUnavailable("UNAVAILABLE"), true);
  assert.equal(isMarketDataUnavailable("STALE"), false);
  assert.equal(isMarketDataUnavailable("MARKET_CLOSED"), false);
});

test("execution quotes remain fresh for five minutes, then become stale", () => {
  const now = 1_800_000_000_000;
  const quote: Quote = {
    symbol: "EURUSD",
    bid: 1.1,
    ask: 1.1002,
    mid: 1.1001,
    time: now - 5 * 60_000,
    marketData: classifyMarketData({
      symbol: "EURUSD",
      current_price: 1.1001,
      bid: 1.1,
      ask: 1.1002,
      change_pct: 0.1,
      provider: "finnhub",
      provider_timestamp: now - 5 * 60_000,
      fetched_at: now - 5 * 60_000,
      cache_updated_at: now - 5 * 60_000,
      last_successful_fetch: now - 5 * 60_000,
      fallback_used: false,
    }, "OPEN", DEFAULT_MARKET_DATA_POLICIES.FOREX, now),
    open24h: 1.09,
    high24h: 1.11,
    low24h: 1.08,
    changePct: 0.1,
    marketHours: {
      state: "OPEN",
      isOpen: true,
      canTrade: true,
      venue: "OANDA",
      timezone: "America/New_York",
      nextOpenAt: null,
      nextCloseAt: null,
    },
  };

  assert.equal(MAX_EXECUTABLE_QUOTE_AGE_MS, 5 * 60_000);
  assert.equal(isExecutableQuote(quote, "EURUSD", now), true);
  assert.equal(isExecutableQuote({ ...quote, time: now - (5 * 60_000 + 1) }, "EURUSD", now), false);
  assert.equal(isExecutableQuote({
    ...quote,
    time: now - 60_001,
    marketData: { ...quote.marketData, stale_after_ms: 60_000 },
  }, "EURUSD", now), false);
  assert.equal(isExecutableQuote({ ...quote, time: 0 }, "EURUSD", now), false);
  assert.equal(isExecutableQuote({ ...quote, time: now + 6_000 }, "EURUSD", now), false);
});

test("valid last-known quotes remain executable regardless of age while the market is open", () => {
  const now = 1_800_000_000_000;
  const openAndStale: Pick<MarketHoursView, "isOpen" | "canTrade"> = {
    isOpen: true,
    canTrade: false,
  };

  assert.deepEqual(staleQuoteDecision(openAndStale, now - 5 * 60_000, now), {
    allowed: true,
    useStalePrice: true,
  });
  assert.deepEqual(staleQuoteDecision(openAndStale, now - (30 * 24 * 60 * 60_000), now), {
    allowed: true,
    useStalePrice: true,
  });
  assert.deepEqual(staleQuoteDecision(openAndStale, 0, now), {
    allowed: false,
    reason: "NO_VALID_QUOTE",
  });
  assert.deepEqual(staleQuoteDecision(openAndStale, now + 6_000, now), {
    allowed: false,
    reason: "NO_VALID_QUOTE",
  });
});

test("quote timestamps must exist and cannot be materially future-dated", () => {
  const now = 1_800_000_000_000;
  assert.equal(isValidQuoteTimestamp(now - 30 * 24 * 60 * 60_000, now), true);
  assert.equal(isValidQuoteTimestamp(0, now), false);
  assert.equal(isValidQuoteTimestamp(now + 5_001, now), false);
});

test("provider health is degraded when any required market is stale", () => {
  assert.equal(marketDataRecordsHealthy([]), false);
  assert.equal(marketDataRecordsHealthy([{ data_status: "FRESH" }, { data_status: "MARKET_CLOSED" }]), true);
  assert.equal(marketDataRecordsHealthy([{ data_status: "FRESH" }, { data_status: "STALE" }]), false);
  assert.equal(marketDataRecordsHealthy([{ data_status: "UNKNOWN" }]), false);
  assert.equal(marketDataRecordsHealthy([{ data_status: "UNAVAILABLE" }]), false);
});

test("stale quotes never override a closed market", () => {
  assert.deepEqual(
    staleQuoteDecision({ isOpen: false, canTrade: false }, 900_000, 1_000_000),
    { allowed: false, reason: "MARKET_CLOSED" },
  );
});

test("fresh executable quotes use the live market price", () => {
  assert.deepEqual(
    staleQuoteDecision({ isOpen: true, canTrade: true }, 990_000, 1_000_000),
    { allowed: true, useStalePrice: false },
  );
});
