import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { boundedLegacyMarginRelease } from "../src/server/ledger";

test("legacy margin release uses the expected amount when the ledger covers it", () => {
  const amount = boundedLegacyMarginRelease(
    new Prisma.Decimal("40.25"),
    new Prisma.Decimal("125.50"),
  );

  assert.equal(amount.toFixed(8), "40.25000000");
});

test("legacy margin release is capped at the existing ledger balance", () => {
  const amount = boundedLegacyMarginRelease(
    new Prisma.Decimal("125.50"),
    new Prisma.Decimal("40.25"),
  );

  assert.equal(amount.toFixed(8), "40.25000000");
});

test("legacy margin release does not create funds from zero or negative balances", () => {
  assert.equal(
    boundedLegacyMarginRelease(
      new Prisma.Decimal("125.50"),
      new Prisma.Decimal("0"),
    ).toFixed(8),
    "0.00000000",
  );
  assert.equal(
    boundedLegacyMarginRelease(
      new Prisma.Decimal("125.50"),
      new Prisma.Decimal("-10"),
    ).toFixed(8),
    "0.00000000",
  );
});
