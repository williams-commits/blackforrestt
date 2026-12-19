import { Prisma } from "@prisma/client";
import { money } from "./ledger";

export const ETF_DAY_MS = 86_400_000;

export function calculateEtfPriceAfterDays(
  currentPriceUsd: Prisma.Decimal.Value,
  dailyGrowthPercent: Prisma.Decimal.Value,
  days: number,
): Prisma.Decimal {
  if (!Number.isSafeInteger(days) || days < 0) {
    throw new RangeError("ETF price days must be a non-negative safe integer.");
  }
  const multiplier = new Prisma.Decimal(1).add(new Prisma.Decimal(dailyGrowthPercent).div(100));
  let price = money(currentPriceUsd);
  for (let day = 0; day < days; day += 1) {
    price = money(price.mul(multiplier));
  }
  return price;
}

export function calculateEtfPositionValue(
  units: Prisma.Decimal.Value,
  currentPriceUsd: Prisma.Decimal.Value,
): Prisma.Decimal {
  return money(new Prisma.Decimal(units).mul(new Prisma.Decimal(currentPriceUsd)));
}

export function dueEtfPriceDays(nextPriceAt: Date, now: Date): number {
  if (nextPriceAt.getTime() > now.getTime()) return 0;
  return Math.floor((now.getTime() - nextPriceAt.getTime()) / ETF_DAY_MS) + 1;
}

