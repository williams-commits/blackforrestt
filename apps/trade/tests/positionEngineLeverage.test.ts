import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  marginForLeverage,
  marginForPosition,
  markPosition,
  openPosition,
  type InstrumentCfg,
} from "../src/server/engine/positionEngine.js";
import {
  applyUserLeverageOverrides,
  hasValidContractSize,
  leverageForOrder,
  LeverageSettingsError,
  summarizeLeveragePolicy,
  validateLeveragePolicyConfiguration,
  type EffectiveLeverage,
} from "../src/server/leverage.js";

const instrument: InstrumentCfg = {
  symbol: "EURUSD",
  digits: 5,
  pipSize: new Prisma.Decimal("0.0001"),
  pipValue: new Prisma.Decimal(10),
  contractSize: new Prisma.Decimal(100000),
  quoteToAccountRate: new Prisma.Decimal(1),
  marginPerLot: new Prisma.Decimal(1000),
  commissionPerLot: new Prisma.Decimal(0),
  swapLongPipsPerDay: new Prisma.Decimal(0),
  swapShortPipsPerDay: new Prisma.Decimal(0),
};

function openWith(leverage: Prisma.Decimal | null, cfg = instrument) {
  return openPosition({
    userId: "test-user",
    instrument: cfg,
    side: "BUY",
    volume: 1,
    type: "CFD",
    strikeRate: null,
    expiryMinutes: null,
    stopLoss: null,
    takeProfit: null,
    marketRate: 1.1,
    leverage,
  });
}

test("margin uses entry notional divided by leverage and snapshots it on the position", () => {
  const opened = openWith(new Prisma.Decimal(20));

  assert.equal(opened.margin.toNumber(), 5500);
  assert.equal(opened.position.marginUsed.toNumber(), 5500);
  assert.equal(opened.position.appliedLeverage?.toNumber(), 20);
});

test("ADAUSD margin remains nonzero for 0.1 lots at 100x leverage", () => {
  const ada = {
    ...instrument,
    symbol: "ADAUSD",
    contractSize: new Prisma.Decimal(1),
    commissionPerLot: new Prisma.Decimal(7),
  };
  const opened = openPosition({
    userId: "test-user",
    instrument: ada,
    side: "BUY",
    volume: 0.1,
    type: "CFD",
    strikeRate: null,
    expiryMinutes: null,
    stopLoss: null,
    takeProfit: null,
    marketRate: 0.7,
    leverage: new Prisma.Decimal(100),
  });

  assert.equal(opened.margin.toNumber(), 0.0007);
  assert.equal(opened.commissionTotal.toNumber(), 0.7);
  assert.equal(opened.margin.add(opened.commissionTotal).toNumber(), 0.7007);
});

test("instruments without selected leverage retain the fixed-margin preset", () => {
  const legacyInstrument = { ...instrument };
  const opened = openWith(null, legacyInstrument);

  assert.equal(opened.margin.toNumber(), 1000);
  assert.equal(opened.position.marginUsed.toNumber(), 1000);
  assert.equal(opened.position.appliedLeverage, null);
});

test("open-position margin remains locked when the instrument margin changes", () => {
  const opened = openWith(new Prisma.Decimal(20));

  assert.equal(marginForPosition(opened.position, new Prisma.Decimal(25000)).toNumber(), 5500);
});

test("order leverage defaults to the instrument's effective configured default", () => {
  const settings: EffectiveLeverage = {
    enabled: true,
    default: new Prisma.Decimal(5),
    maximum: new Prisma.Decimal(100),
    contractSize: new Prisma.Decimal(100000),
  };

  assert.equal(leverageForOrder(settings)?.toNumber(), 5);
});

test("an order may use a slider leverage up to the configured maximum", () => {
  const settings: EffectiveLeverage = {
    enabled: true,
    default: new Prisma.Decimal(5),
    maximum: new Prisma.Decimal(100),
    contractSize: new Prisma.Decimal(100000),
  };

  assert.equal(leverageForOrder(settings, 25)?.toNumber(), 25);
});

test("admin user leverage overrides set the ticket default and only reduce the class maximum", () => {
  const classSettings: EffectiveLeverage = {
    enabled: true,
    default: new Prisma.Decimal(5),
    maximum: new Prisma.Decimal(100),
    contractSize: new Prisma.Decimal(100000),
  };
  const overridden = applyUserLeverageOverrides(classSettings, { leverageDefault: 25, leverageMax: 40 });

  assert.equal(overridden.default?.toNumber(), 25);
  assert.equal(overridden.maximum?.toNumber(), 40);
  assert.equal(applyUserLeverageOverrides(classSettings, { leverageDefault: 80, leverageMax: 20 }).default?.toNumber(), 20);
  assert.equal(applyUserLeverageOverrides(classSettings, { leverageDefault: 150, leverageMax: 200 }).maximum?.toNumber(), 100);
});

test("per-asset-class leverage overrides apply only to their class and can inherit class policy", () => {
  const classSettings: EffectiveLeverage = {
    enabled: true,
    default: new Prisma.Decimal(5),
    maximum: new Prisma.Decimal(100),
    contractSize: new Prisma.Decimal(100000),
  };
  const userOverrides = {
    leverageDefault: 30,
    leverageMax: 80,
    leverageByCategory: {
      CRYPTO: { leverageDefault: 10, leverageMax: 20 },
      FOREX: { leverageDefault: null, leverageMax: null },
    },
  };

  const crypto = applyUserLeverageOverrides(classSettings, userOverrides, "CRYPTO");
  assert.equal(crypto.default?.toNumber(), 10);
  assert.equal(crypto.maximum?.toNumber(), 20);

  const forex = applyUserLeverageOverrides(classSettings, userOverrides, "FOREX");
  assert.equal(forex.default?.toNumber(), 5);
  assert.equal(forex.maximum?.toNumber(), 100);

  const stock = applyUserLeverageOverrides(classSettings, userOverrides, "STOCK");
  assert.equal(stock.default?.toNumber(), 30);
  assert.equal(stock.maximum?.toNumber(), 80);
});

test("admin leverage summary exposes validated platform values by asset class", () => {
  const summary = summarizeLeveragePolicy(true, {
    defaults: { FOREX: "20", CRYPTO: "5" },
    maximums: { FOREX: "100", CRYPTO: 25 },
  });

  assert.equal(summary.enabled, true);
  assert.deepEqual(summary.defaults, { FOREX: 20, CRYPTO: 5 });
  assert.deepEqual(summary.maximums, { FOREX: 100, CRYPTO: 25 });
});

test("order leverage rejects values above the configured maximum", () => {
  const settings: EffectiveLeverage = {
    enabled: true,
    default: new Prisma.Decimal(5),
    maximum: new Prisma.Decimal(100),
    contractSize: new Prisma.Decimal(100000),
  };

  assert.throws(() => leverageForOrder(settings, 100.01), LeverageSettingsError);
});

test("disabled leverage cannot be selected by an order", () => {
  const settings: EffectiveLeverage = {
    enabled: false,
    default: null,
    maximum: null,
    contractSize: new Prisma.Decimal(100000),
  };

  assert.equal(leverageForOrder(settings), null);
  assert.throws(() => leverageForOrder(settings, 2), LeverageSettingsError);
});

test("class leverage policy requires valid defaults and maxima for every class", () => {
  const configuration = {
    defaults: { FOREX: "1", CRYPTO: "1", COMMODITY: "1", INDEX: "1", STOCK: "1" },
    maximums: { FOREX: "100", CRYPTO: "100", COMMODITY: "25", INDEX: "25", STOCK: "100" },
  };
  assert.equal(validateLeveragePolicyConfiguration(configuration), null);
  assert.match(
    validateLeveragePolicyConfiguration({
      ...configuration,
      maximums: { ...configuration.maximums, CRYPTO: "0" },
    }) ?? "",
    /CRYPTO/,
  );
});

test("leverage requires a positive contract size", () => {
  assert.equal(hasValidContractSize(new Prisma.Decimal(1)), true);
  assert.equal(hasValidContractSize(new Prisma.Decimal(0)), false);
  assert.equal(hasValidContractSize(new Prisma.Decimal(-1)), false);
});

test("margin calculation uses contract units and quote-currency conversion", () => {
  const btc = {
    ...instrument,
    contractSize: new Prisma.Decimal(1),
    quoteToAccountRate: new Prisma.Decimal(1),
  };
  const opened = openPosition({
    userId: "test-user",
    instrument: btc,
    side: "BUY",
    volume: 0.1,
    type: "CFD",
    strikeRate: null,
    expiryMinutes: null,
    stopLoss: null,
    takeProfit: null,
    marketRate: 64_000,
    leverage: new Prisma.Decimal(5),
  });

  assert.equal(opened.margin.toNumber(), 1280);
  const marked = markPosition(opened.position, 64_001, btc).position;
  assert.equal(marked.profit.toNumber(), 0.1);
});

test("non-USD quote exposure converts both margin and P/L to USD", () => {
  const eurGbp = {
    ...instrument,
    contractSize: new Prisma.Decimal(100000),
    quoteToAccountRate: new Prisma.Decimal("1.25"),
  };
  const opened = openPosition({
    userId: "test-user",
    instrument: eurGbp,
    side: "BUY",
    volume: 0.1,
    type: "CFD",
    strikeRate: null,
    expiryMinutes: null,
    stopLoss: null,
    takeProfit: null,
    marketRate: 0.85,
    leverage: new Prisma.Decimal(5),
  });

  assert.equal(opened.margin.toNumber(), 2125);
  const updatedConversion = {
    ...eurGbp,
    quoteToAccountRate: new Prisma.Decimal("1.30"),
  };
  const marked = markPosition(opened.position, 0.86, updatedConversion).position;
  assert.equal(marked.profit.toNumber(), 130);
  assert.equal(marked.lastQuoteToAccountRate?.toNumber(), 1.3);
});

test("leveraged margin uses the same rounded entry rate stored on the position", () => {
  const btc = {
    ...instrument,
    digits: 2,
    contractSize: new Prisma.Decimal(1),
    quoteToAccountRate: new Prisma.Decimal(1),
  };
  const opened = openPosition({
    userId: "test-user",
    instrument: btc,
    side: "BUY",
    volume: 0.1,
    type: "CFD",
    strikeRate: null,
    expiryMinutes: null,
    stopLoss: null,
    takeProfit: null,
    marketRate: 64_000.126,
    leverage: new Prisma.Decimal(5),
  });

  assert.equal(opened.position.openRate, 64_000.13);
  assert.equal(opened.margin.toNumber(), 1280.0026);
});

test("legacy open positions keep their snapshotted pip-based P/L", () => {
  const btc = {
    ...instrument,
    symbol: "BTCUSD",
    digits: 2,
    pipSize: new Prisma.Decimal("0.1"),
    pipValue: new Prisma.Decimal(1),
    contractSize: new Prisma.Decimal(1),
  };
  const legacyPosition = {
    ...openPosition({
      userId: "test-user",
      instrument: btc,
      side: "BUY",
      volume: 0.1,
      type: "CFD",
      strikeRate: null,
      expiryMinutes: null,
      stopLoss: null,
      takeProfit: null,
      marketRate: 64_000,
    }).position,
    appliedContractSize: null,
    lastQuoteToAccountRate: null,
  };
  const marked = markPosition(legacyPosition, 64_001, btc).position;

  assert.equal(marked.profit.toNumber(), 1);
});

test("margin calculation rejects missing or invalid exposure inputs", () => {
  assert.throws(
    () => marginForLeverage(1, 1.1, new Prisma.Decimal(100000), null, new Prisma.Decimal(20)),
    RangeError,
  );
  assert.throws(
    () => marginForLeverage(1, 1.1, new Prisma.Decimal(100000), new Prisma.Decimal(1), new Prisma.Decimal("0.5")),
    RangeError,
  );
});
