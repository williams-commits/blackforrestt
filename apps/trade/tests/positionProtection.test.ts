import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  markPosition,
  openPosition,
  protectionLevelError,
  type InstrumentCfg,
} from "../src/server/engine/positionEngine.js";

const instrument: InstrumentCfg = {
  symbol: "ADAUSD",
  digits: 4,
  pipSize: new Prisma.Decimal("0.0001"),
  pipValue: new Prisma.Decimal(1),
  contractSize: new Prisma.Decimal(1),
  quoteToAccountRate: new Prisma.Decimal(1),
  marginPerLot: new Prisma.Decimal(1000),
  commissionPerLot: new Prisma.Decimal(7),
  swapLongPipsPerDay: new Prisma.Decimal(0),
  swapShortPipsPerDay: new Prisma.Decimal(0),
};

test("validates BUY protection levels against the current mark", () => {
  assert.equal(protectionLevelError("BUY", 1.099, 1.102, 1.1, "current market price"), null);
  assert.equal(
    protectionLevelError("BUY", 1.1, null, 1.1, "current market price"),
    "Buy stop loss must be below the current market price.",
  );
  assert.equal(
    protectionLevelError("BUY", null, 1.1, 1.1, "current market price"),
    "Buy take profit must be above the current market price.",
  );
});

test("validates SELL protection levels and rejects unsafe values", () => {
  assert.equal(protectionLevelError("SELL", 1.101, 1.099, 1.1, "current market price"), null);
  assert.equal(
    protectionLevelError("SELL", null, 1.1, 1.1, "current market price"),
    "Sell take profit must be below the current market price.",
  );
  assert.equal(protectionLevelError("BUY", 0, null, 1.1), "Invalid stop loss.");
  assert.equal(protectionLevelError("BUY", Number.MAX_SAFE_INTEGER + 1, null, 1.1), "Invalid stop loss.");
  assert.equal(protectionLevelError("BUY", null, null, Number.NaN), "A valid reference price is required.");
});

test("SL and TP triggers close at their levels and realize contract P/L net of commission", () => {
  const cases = [
    { side: "BUY" as const, stopLoss: 0.65, takeProfit: null, target: 0.65, reason: "STOP_LOSS", pnl: -0.705 },
    { side: "BUY" as const, stopLoss: null, takeProfit: 0.75, target: 0.75, reason: "TAKE_PROFIT", pnl: -0.695 },
    { side: "SELL" as const, stopLoss: 0.75, takeProfit: null, target: 0.75, reason: "STOP_LOSS", pnl: -0.705 },
    { side: "SELL" as const, stopLoss: null, takeProfit: 0.65, target: 0.65, reason: "TAKE_PROFIT", pnl: -0.695 },
  ];

  for (const scenario of cases) {
    const opened = openPosition({
      userId: "test-user",
      instrument,
      side: scenario.side,
      volume: 0.1,
      type: "CFD",
      strikeRate: null,
      expiryMinutes: null,
      stopLoss: scenario.stopLoss,
      takeProfit: scenario.takeProfit,
      marketRate: 0.7,
    });

    const result = markPosition(opened.position, scenario.target, instrument);
    assert.equal(result.shouldClose, true);
    assert.equal(result.closeReason, scenario.reason);
    assert.equal(result.realized.toNumber(), scenario.pnl);
  }
});
