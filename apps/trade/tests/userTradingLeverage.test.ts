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
