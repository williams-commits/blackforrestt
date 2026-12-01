import assert from "node:assert/strict";
import test from "node:test";
import {
  createFinnhubFetcher,
  parseRetryAfterMs,
  type FinnhubRequestDependencies,
  type FinnhubRequestMetrics,
} from "../src/server/engine/finnhubRequest.js";

function setup(fetch: FinnhubRequestDependencies["fetch"]) {
  let now = 1_800_000_000_000;
  const backoffs: number[] = [];
  const sleeps: number[] = [];
  const metrics: FinnhubRequestMetrics = {
    requests: 0,
    successes: 0,
    failures: 0,
    rateLimitErrors: 0,
    retries: 0,
    circuitOpenCount: 0,
    totalLatencyMs: 0,
  };
  const dependencies: FinnhubRequestDependencies = {
    fetch: async (...args) => {
      now += 10;
      return fetch(...args);
    },
    reserveSlot: async () => undefined,
    setBackoff: async (delayMs) => { backoffs.push(delayMs); },
    sleep: async (delayMs) => { sleeps.push(delayMs); now += delayMs; },
    random: () => 0.5,
    now: () => now,
  };
  return {
    fetch: createFinnhubFetcher(dependencies, metrics),
    metrics,
    backoffs,
    sleeps,
    getNow: () => now,
  };
}

test("429 Retry-After is shared and bounded retries eventually succeed", async () => {
  let attempts = 0;
  const state = setup(async () => {
    attempts += 1;
    return attempts === 1
      ? new Response("limited", { status: 429, headers: { "retry-after": "2" } })
      : new Response("ok", { status: 200 });
  });

  const response = await state.fetch("https://finnhub.invalid/quote");

  assert.equal(response.status, 200);
  assert.deepEqual(state.backoffs, [2_000]);
  assert.equal(state.metrics.requests, 2);
  assert.equal(state.metrics.successes, 1);
  assert.equal(state.metrics.rateLimitErrors, 1);
  assert.equal(state.metrics.retries, 1);
});

test("network errors retry; terminal 5xx responses are counted as failures", async () => {
  let attempts = 0;
  const state = setup(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("socket timeout");
    return new Response("upstream unavailable", { status: 503 });
  });

  const response = await state.fetch("https://finnhub.invalid/quote", {}, { maxRetries: 1 });

  assert.equal(response.status, 503);
  assert.equal(state.metrics.requests, 2);
  assert.equal(state.metrics.failures, 1);
  assert.equal(state.metrics.retries, 1);
  assert.equal(state.metrics.totalLatencyMs, 20);
});

test("repeated provider failures open a per-endpoint circuit", async () => {
  const state = setup(async () => new Response("upstream unavailable", { status: 503 }));

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await state.fetch("https://finnhub.invalid/candles", {}, {
      maxRetries: 0,
      circuitKey: "candles:forex",
    });
    assert.equal(response.status, 503);
  }

  await assert.rejects(
    state.fetch("https://finnhub.invalid/candles", {}, { circuitKey: "candles:forex" }),
    /circuit open/,
  );
  assert.equal(state.metrics.circuitOpenCount, 1);
  assert.equal(state.metrics.requests, 5);
});

test("non-retryable provider errors are counted without retrying", async () => {
  const state = setup(async () => new Response("forbidden", { status: 403 }));
  const response = await state.fetch("https://finnhub.invalid/candles");

  assert.equal(response.status, 403);
  assert.equal(state.metrics.failures, 1);
  assert.equal(state.metrics.retries, 0);
});

test("Retry-After accepts seconds and HTTP dates", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.equal(parseRetryAfterMs("2.5", now), 2_500);
  assert.equal(parseRetryAfterMs("Thu, 01 Jan 2026 00:00:03 GMT", now), 3_000);
  assert.equal(parseRetryAfterMs("invalid", now), null);
});
