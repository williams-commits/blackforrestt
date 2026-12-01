import assert from "node:assert/strict";
import test from "node:test";

test("candle requests coalesce and expire from the local cache", async () => {
  const env = {
    mode: process.env.MARKET_DATA_MODE,
    apiKey: process.env.FINNHUB_API_KEY,
    cacheTtl: process.env.FINNHUB_CANDLE_CACHE_TTL_SECONDS,
    interval: process.env.FINNHUB_REST_MIN_INTERVAL_MS,
    redisUrl: process.env.REDIS_URL,
  };
  const originalFetch = globalThis.fetch;
  let requests = 0;
  const from = Math.floor(Date.now() / 60_000) * 60 - 60;

  process.env.MARKET_DATA_MODE = "finnhub";
  process.env.FINNHUB_API_KEY = "test-key";
  process.env.FINNHUB_CANDLE_CACHE_TTL_SECONDS = "1";
  process.env.FINNHUB_REST_MIN_INTERVAL_MS = "250";
  delete process.env.REDIS_URL;
  globalThis.fetch = async () => {
    requests += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return Response.json({
      s: "ok",
      t: [from],
      o: [1],
      h: [1.2],
      l: [0.9],
      c: [1.1],
      v: [100],
    });
  };

  try {
    const { fetchCandles } = await import("../src/server/engine/candleFetcher.js");
    const [first, concurrent] = await Promise.all([
      fetchCandles("EURUSD", "1m", 1, from + 60),
      fetchCandles("EURUSD", "1m", 1, from + 60),
    ]);

    assert.equal(requests, 1);
    assert.deepEqual(first, concurrent);
    assert.equal((await fetchCandles("EURUSD", "1m", 1, from + 60))?.length, 1);
    assert.equal(requests, 1);

    await new Promise((resolve) => setTimeout(resolve, 1_050));
    assert.equal((await fetchCandles("EURUSD", "1m", 1, from + 60))?.length, 1);
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
    if (env.mode == null) delete process.env.MARKET_DATA_MODE;
    else process.env.MARKET_DATA_MODE = env.mode;
    if (env.apiKey == null) delete process.env.FINNHUB_API_KEY;
    else process.env.FINNHUB_API_KEY = env.apiKey;
    if (env.cacheTtl == null) delete process.env.FINNHUB_CANDLE_CACHE_TTL_SECONDS;
    else process.env.FINNHUB_CANDLE_CACHE_TTL_SECONDS = env.cacheTtl;
    if (env.interval == null) delete process.env.FINNHUB_REST_MIN_INTERVAL_MS;
    else process.env.FINNHUB_REST_MIN_INTERVAL_MS = env.interval;
    if (env.redisUrl == null) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = env.redisUrl;
  }
});
