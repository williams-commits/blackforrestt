import assert from "node:assert/strict";
import test from "node:test";
import { validateUserTradingLeverageOverrides } from "../src/server/userSettings.js";

test("user leverage overrides are optional and bounded to the supported leverage range", () => {
  assert.equal(validateUserTradingLeverageOverrides({ trading: {} }), null);
  assert.equal(
    validateUserTradingLeverageOverrides({ trading: { leverageDefault: 10, leverageMax: 50 } }),
    null,
  );
  assert.match(
    validateUserTradingLeverageOverrides({ trading: { leverageDefault: 0 } }) ?? "",
    /between 1x and 500x/,
  );
  assert.match(
    validateUserTradingLeverageOverrides({ trading: { leverageMax: 501 } }) ?? "",
    /between 1x and 500x/,
  );
  assert.match(
    validateUserTradingLeverageOverrides({ trading: { leverageDefault: 30, leverageMax: 20 } }) ?? "",
    /cannot exceed/,
  );
});

test("asset-class leverage overrides are validated independently", () => {
  assert.equal(
    validateUserTradingLeverageOverrides({
      trading: { leverageByCategory: { FOREX: { leverageDefault: 10, leverageMax: 40 } } },
    }),
    null,
  );
  assert.match(
    validateUserTradingLeverageOverrides({
      trading: { leverageByCategory: { CRYPTO: { leverageDefault: 40, leverageMax: 20 } } },
    }) ?? "",
    /CRYPTO default leverage cannot exceed/,
  );
  assert.match(
    validateUserTradingLeverageOverrides({
      trading: { leverageByCategory: { COMMODITY: { leverageMax: 501 } } },
    }) ?? "",
    /COMMODITY maximum leverage must be between 1x and 500x/,
  );
  assert.match(
    validateUserTradingLeverageOverrides({
      trading: { leverageByCategory: { UNKNOWN: { leverageMax: 10 } } },
    }) ?? "",
    /Unsupported leverage asset class/,
  );
});
