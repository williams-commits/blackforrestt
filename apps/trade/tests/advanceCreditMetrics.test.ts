import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { computeMetrics } from "../src/server/engine/positionEngine.js";

test("advance credit is displayed but not double-counted in account metrics", () => {
  const amount = (value: number) => new Prisma.Decimal(value);
  const metrics = computeMetrics({
    balance: amount(1_000),
    credit: amount(200),
    available: amount(800),
    positions: [{ profit: amount(25), swap: amount(-5) }],
    margins: [amount(100)],
  });

  assert.equal(metrics.credit.toFixed(2), "200.00");
  assert.equal(metrics.equity.toFixed(2), "1020.00");
  assert.equal(metrics.free.toFixed(2), "820.00");
});

test("spot market value contributes to equity but not available or free margin", () => {
  const amount = (value: number) => new Prisma.Decimal(value);
  const accountAtSpotValue = (spotMarketValueUsd: number) => computeMetrics({
    balance: amount(23_000),
    credit: amount(0),
    spotMarketValueUsd: amount(spotMarketValueUsd),
    available: amount(23_000),
    positions: [],
    margins: [],
  });
  const atCost = accountAtSpotValue(2_000);
  const appreciated = accountAtSpotValue(2_100);
  const depreciated = accountAtSpotValue(1_900);

  assert.equal(atCost.balance.toFixed(2), "23000.00");
  assert.equal(atCost.equity.toFixed(2), "25000.00");
  assert.equal(appreciated.equity.toFixed(2), "25100.00");
  assert.equal(depreciated.equity.toFixed(2), "24900.00");
  assert.equal(appreciated.free.toFixed(2), "23000.00");
});

test("ETF price appreciation contributes to equity but not balance or free margin", () => {
  const amount = (value: number) => new Prisma.Decimal(value);
  const metrics = computeMetrics({
    balance: amount(5_000),
    credit: amount(0),
    etfUnrealizedPnlUsd: amount(125),
    available: amount(0),
    positions: [],
    margins: [],
  });

  assert.equal(metrics.balance.toFixed(2), "5000.00");
  assert.equal(metrics.etfUnrealizedPnlUsd.toFixed(2), "125.00");
  assert.equal(metrics.equity.toFixed(2), "5125.00");
  assert.equal(metrics.free.toFixed(2), "0.00");
});
