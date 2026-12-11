import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  calculateSpotAmounts,
  realizedSpotPnl,
  weightedSpotCostBasis,
} from "../src/server/spotMath";

const decimal = (value: string) => new Prisma.Decimal(value);

test("spot order amounts calculate notional and per-instrument basis-point fees", () => {
  const amounts = calculateSpotAmounts(decimal("0.125"), decimal("64000"), decimal("25"));

  assert.equal(amounts.gross.toFixed(8), "8000.00000000");
  assert.equal(amounts.fee.toFixed(8), "20.00000000");
});

test("spot buys update average cost using the total cash cost including fees", () => {
  const result = weightedSpotCostBasis({
    existingQuantity: decimal("2"),
    existingAverageCostUsd: decimal("10"),
    addedQuantity: decimal("1"),
    addedCostUsd: decimal("35"),
  });

  assert.equal(result.quantity.toFixed(8), "3.00000000");
  assert.equal(result.averageCostUsd.toFixed(8), "18.33333333");
});

test("spot sales realize proceeds net of fee against the stored average cost", () => {
  const pnl = realizedSpotPnl({
    quantitySold: decimal("2"),
    averageCostUsd: decimal("10"),
    grossProceedsUsd: decimal("25"),
    feeUsd: decimal("0.25"),
  });

  assert.equal(pnl.toFixed(8), "4.75000000");
});
