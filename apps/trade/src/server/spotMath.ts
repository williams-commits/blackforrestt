import { Prisma } from "@prisma/client";
import { money } from "./ledger";

const { Decimal } = Prisma;

export function calculateSpotAmounts(
  quantity: Prisma.Decimal,
  unitPriceUsd: Prisma.Decimal,
  feeBps: Prisma.Decimal,
) {
  const gross = money(quantity.mul(unitPriceUsd));
  const fee = money(gross.mul(feeBps).div(10_000));
  return { gross, fee };
}

export function weightedSpotCostBasis(input: {
  existingQuantity: Prisma.Decimal;
  existingAverageCostUsd: Prisma.Decimal;
  addedQuantity: Prisma.Decimal;
  addedCostUsd: Prisma.Decimal;
}) {
  const quantity = input.existingQuantity.add(input.addedQuantity);
  if (!quantity.greaterThan(0)) return { quantity: money(0), averageCostUsd: money(0) };
  const existingCost = input.existingQuantity.mul(input.existingAverageCostUsd);
  return {
    quantity: money(quantity),
    averageCostUsd: money(existingCost.add(input.addedCostUsd).div(quantity)),
  };
}

export function realizedSpotPnl(input: {
  quantitySold: Prisma.Decimal;
  averageCostUsd: Prisma.Decimal;
  grossProceedsUsd: Prisma.Decimal;
  feeUsd: Prisma.Decimal;
}): Prisma.Decimal {
  return money(input.grossProceedsUsd.sub(input.feeUsd).sub(input.quantitySold.mul(input.averageCostUsd)));
}

export function decimalQuantity(value: string): Prisma.Decimal {
  return new Decimal(value);
}
