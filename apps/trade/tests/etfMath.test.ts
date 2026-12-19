import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { calculateEtfDailyProfit, dueEtfAccrualDays, ETF_DAY_MS } from "../src/server/etfMath";

test("ETF daily profit is simple interest on the original principal", () => {
  const principal = new Prisma.Decimal("1000");
  const rate = new Prisma.Decimal("0.5");
  const dayOne = calculateEtfDailyProfit(principal, rate);
  const dayTwo = calculateEtfDailyProfit(principal, rate);

  assert.equal(dayOne.toFixed(8), "5.00000000");
  assert.equal(dayTwo.toFixed(8), "5.00000000");
  assert.equal(dayOne.add(dayTwo).toFixed(8), "10.00000000");
});

test("ETF accrual counts only complete 24-hour periods from the due cursor", () => {
  const openedAt = new Date("2026-12-01T10:00:00.000Z");
  const now = new Date(openedAt.getTime() + ETF_DAY_MS * 3 + 1);
  assert.equal(dueEtfAccrualDays(openedAt, new Date(openedAt.getTime() - 1)), 0);
  assert.equal(dueEtfAccrualDays(openedAt, now), 4);
});

