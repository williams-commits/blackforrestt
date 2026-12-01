import assert from "node:assert/strict";
import test from "node:test";
import { useForexStore } from "../src/lib/store.js";
import type { MarketDataRecord, Quote } from "../src/lib/types.js";

function quote(
  providerTimestamp: number,
  fetchedAt: number,
  cacheUpdatedAt: number,
  mid: number,
  dataStatus: MarketDataRecord["data_status"] = "FRESH",
): Quote {
  const record: MarketDataRecord = {
    symbol: "EURUSD",
    current_price: mid,
    bid: mid - 0.0001,
    ask: mid + 0.0001,
    change_pct: 0,
    provider: "finnhub",
    provider_timestamp: providerTimestamp,
    fetched_at: fetchedAt,
    cache_updated_at: cacheUpdatedAt,
    last_successful_fetch: fetchedAt,
    price_age_seconds: 0,
    fetch_age_seconds: 0,
    fresh_after_ms: 60_000,
    stale_after_ms: 300_000,
    market_closed_max_age_ms: 72 * 60 * 60_000,
    market_status: "OPEN",
    data_status: dataStatus,
    is_stale: dataStatus === "STALE",
    is_delayed: dataStatus === "DELAYED",
    fallback_used: false,
  };
  return {
    symbol: "EURUSD",
    bid: record.bid!,
    ask: record.ask!,
    mid,
    time: providerTimestamp,
    marketData: record,
    open24h: mid,
    high24h: mid,
    low24h: mid,
    changePct: 0,
    marketHours: {
      state: "OPEN",
      isOpen: true,
      canTrade: true,
      venue: "OANDA",
      timezone: "UTC",
      nextOpenAt: null,
      nextCloseAt: null,
    },
  };
}

test("trade store rejects an older quote and accepts a newer cache-status update", () => {
  useForexStore.getState().setMarket("EURUSD", "5m");
  useForexStore.getState().applyQuote(quote(2_000, 2_100, 2_100, 1.2));
  useForexStore.getState().applyQuote(quote(1_900, 2_200, 2_200, 1.1));

  assert.equal(useForexStore.getState().quote?.mid, 1.2);

  useForexStore.getState().applyQuote(quote(2_000, 2_100, 2_300, 1.2, "MARKET_CLOSED"));
  assert.equal(useForexStore.getState().quote?.marketData.data_status, "MARKET_CLOSED");
});
