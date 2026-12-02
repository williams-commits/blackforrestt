import assert from "node:assert/strict";
import test from "node:test";
import {
  estimateCfdProtectionPnl,
  estimateCrossAccountStopOutPrice,
  estimateNewCfdStopOutPrice,
} from "../src/lib/orderPreview.js";

function assertPnlNear(actual: number | null, expected: number): void {
  if (actual == null) throw new Error("Expected a P/L estimate.");
  assert.ok(Math.abs(actual - expected) < 1e-9);
}

test("estimates CFD stop-loss and take-profit P/L using contract exposure and conversion", () => {
  const common = {
    entryRate: 1.1,
    volume: 0.5,
    contractSize: 100,
    quoteToAccountRate: 1.5,
    commission: 2,
  };

  assertPnlNear(estimateCfdProtectionPnl({
    ...common,
    side: "BUY",
    levelType: "STOP_LOSS",
    targetRate: 1,
  }), -9.5);
  assertPnlNear(estimateCfdProtectionPnl({
    ...common,
    side: "SELL",
    levelType: "TAKE_PROFIT",
    targetRate: 1,
  }), 5.5);
});

test("does not estimate invalid protection direction or missing conversion", () => {
  const common = {
    side: "BUY" as const,
    entryRate: 1.1,
    targetRate: 1.2,
    volume: 1,
    contractSize: 100,
    commission: 1,
  };

  assert.equal(estimateCfdProtectionPnl({
    ...common,
    levelType: "STOP_LOSS",
    quoteToAccountRate: 1,
  }), null);
  assert.equal(estimateCfdProtectionPnl({
    ...common,
    levelType: "TAKE_PROFIT",
    quoteToAccountRate: null,
  }), null);
});

test("estimates legacy pip-model protection P/L with accrued swap", () => {
  assertPnlNear(estimateCfdProtectionPnl({
    side: "BUY",
    levelType: "STOP_LOSS",
    entryRate: 1.1,
    targetRate: 1,
    volume: 0.5,
    contractSize: null,
    quoteToAccountRate: null,
    pipSize: 0.01,
    pipValue: 2,
    commission: 2,
    accruedSwap: 1,
  }), -11);
});

test("estimates cross-account stop-out prices for long and short positions", () => {
  const common = {
    currentRate: 99,
    accountEquity: 1100,
    accountMargin: 1000,
    positionExposure: 200,
  };

  assert.equal(estimateCrossAccountStopOutPrice({ ...common, side: "BUY" }), 96);
  assert.equal(estimateCrossAccountStopOutPrice({ ...common, side: "SELL" }), 102);
  assert.equal(estimateCrossAccountStopOutPrice({
    ...common,
    side: "BUY",
    accountEquity: 500,
  }), null);
});

test("new-order stop-out estimates include opening spread, commission, and margin", () => {
  const common = {
    accountEquity: 160,
    accountMargin: 300,
    volume: 1,
    contractSize: 1,
    quoteToAccountRate: 1,
    commission: 1,
    positionMargin: 10,
  };

  assert.equal(estimateNewCfdStopOutPrice({
    ...common,
    side: "BUY",
    entryRate: 100,
    currentRate: 99,
  }), 96);
  assert.equal(estimateNewCfdStopOutPrice({
    ...common,
    side: "SELL",
    entryRate: 99,
    currentRate: 100,
  }), 103);
});
