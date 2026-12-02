import assert from "node:assert/strict";
import test from "node:test";
import { filterMarketCatalog } from "../src/server/engine/marketCatalog.js";

test("market catalog contains only admin-selected instruments", () => {
  const selected = { symbol: "A", finnhubEnabled: true };
  const unselected = { symbol: "B", finnhubEnabled: false };

  assert.deepEqual(filterMarketCatalog([selected, unselected]), [selected]);
  assert.deepEqual(filterMarketCatalog([unselected]), []);
});
