import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  calculateEtfPositionValue,
  calculateEtfPriceAfterDays,
  dueEtfPriceDays,
  ETF_DAY_MS,
} from "../src/server/etfMath";

test("ETF daily price growth compounds from the current price", () => {
  const afterOneDay = calculateEtfPriceAfterDays("254.22", "1", 1);
  const afterTwoDays = calculateEtfPriceAfterDays(afterOneDay, "1", 1);

  assert.equal(afterOneDay.toFixed(8), "256.76220000");
  assert.equal(afterTwoDays.toFixed(8), "259.32982200");
  assert.equal(calculateEtfPriceAfterDays("254.22", "1", 2).toFixed(8), "259.32982200");
});

test("ETF price periods count only complete 24-hour periods from the due cursor", () => {
  const nextPriceAt = new Date("2026-12-01T10:00:00.000Z");
  const now = new Date(nextPriceAt.getTime() + ETF_DAY_MS * 3 + 1);
  assert.equal(dueEtfPriceDays(nextPriceAt, new Date(nextPriceAt.getTime() - 1)), 0);
  assert.equal(dueEtfPriceDays(nextPriceAt, now), 4);
});

test("ETF current value rounds fractional units to account precision", () => {
  assert.equal(calculateEtfPositionValue(new Prisma.Decimal("1.234567890123456789"), "101.25").toFixed(8), "124.99999887");
});

test("ETF price periods reject invalid day counts", () => {
  assert.throws(() => calculateEtfPriceAfterDays("100", "1", -1), RangeError);
  assert.throws(() => calculateEtfPriceAfterDays("100", "1", Number.POSITIVE_INFINITY), RangeError);
});

