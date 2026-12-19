import { Prisma } from "@prisma/client";
import { money } from "./ledger";

export const ETF_DAY_MS = 86_400_000;

export function calculateEtfDailyProfit(
  principalUsd: Prisma.Decimal.Value,
  dailyRatePercent: Prisma.Decimal.Value,
): Prisma.Decimal {
  return money(money(principalUsd).mul(new Prisma.Decimal(dailyRatePercent)).div(100));
}

export function dueEtfAccrualDays(nextAccrualAt: Date, now: Date): number {
  if (nextAccrualAt.getTime() > now.getTime()) return 0;
  return Math.floor((now.getTime() - nextAccrualAt.getTime()) / ETF_DAY_MS) + 1;
}

