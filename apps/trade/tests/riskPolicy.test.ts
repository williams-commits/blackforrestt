import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  configuredMinimumTradeEntryAmount,
  DEFAULT_LOT_SIZE_LIMITS,
  effectiveLotSizeLimits,
  isMinimumTradeEntryAmountMet,
  parseLotSizeLimits,
  validateLotSizePolicyConfiguration,
} from "../src/server/riskPolicy.js";

const lotLimits = {
  FOREX: { minimumLots: 0.1, maximumLots: 20, defaultLots: 0.5 },
  CRYPTO: { minimumLots: 0.01, maximumLots: 5, defaultLots: 0.1 },
  COMMODITY: { minimumLots: 0.1, maximumLots: 10, defaultLots: 1 },
  INDEX: { minimumLots: 0.01, maximumLots: 50, defaultLots: 1 },
  STOCK: { minimumLots: 0.01, maximumLots: 100, defaultLots: 0.1 },
};

test("class lot policy accepts valid limits and rejects incomplete or inconsistent values", () => {
  assert.equal(validateLotSizePolicyConfiguration({ maxLots: 100, lotLimits }), null);
  assert.match(validateLotSizePolicyConfiguration({ lotLimits: { FOREX: lotLimits.FOREX } }) ?? "", /CRYPTO/);
  assert.match(
    validateLotSizePolicyConfiguration({
      lotLimits: { ...lotLimits, FOREX: { minimumLots: 2, maximumLots: 1, defaultLots: 1 } },
    }) ?? "",
    /FOREX/,
  );
  assert.match(
    validateLotSizePolicyConfiguration({
      lotLimits: { ...lotLimits, STOCK: { minimumLots: 0.001, maximumLots: 100, defaultLots: 0.1 } },
    }) ?? "",
    /STOCK/,
  );
});

test("class lot limits parse per category and fall back safely for missing categories", () => {
  const parsed = parseLotSizeLimits({ lotLimits: { FOREX: lotLimits.FOREX } });
  assert.deepEqual(parsed.FOREX, lotLimits.FOREX);
  assert.deepEqual(parsed.CRYPTO, DEFAULT_LOT_SIZE_LIMITS.CRYPTO);
});

test("effective ticket lot bounds combine class, user, platform, and environment caps", () => {
  assert.deepEqual(
    effectiveLotSizeLimits(lotLimits.FOREX, 8, 12, 100),
    { minimumLots: 0.1, maximumLots: 8, defaultLots: 0.5, available: true },
  );
  assert.deepEqual(
    effectiveLotSizeLimits(lotLimits.FOREX, 0.05, 12, 100),
    { minimumLots: 0.1, maximumLots: 0.05, defaultLots: null, available: false },
  );
});

test("minimum trade entry amount defaults to five USD and accepts positive environment overrides", () => {
  assert.equal(configuredMinimumTradeEntryAmount(""), 5);
  assert.equal(configuredMinimumTradeEntryAmount("invalid"), 5);
  assert.equal(configuredMinimumTradeEntryAmount("0"), 5);
  assert.equal(configuredMinimumTradeEntryAmount("12.5"), 12.5);
});

test("minimum trade entry cash uses an inclusive decimal boundary", () => {
  assert.equal(isMinimumTradeEntryAmountMet(new Prisma.Decimal("4.99999999"), 5), false);
  assert.equal(isMinimumTradeEntryAmountMet(new Prisma.Decimal("5"), 5), true);
});
