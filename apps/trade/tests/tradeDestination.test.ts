import assert from "node:assert/strict";
import test from "node:test";
import { getDefaultTradeHref } from "../src/lib/tradeDestination";

test("opens the first allowed instrument", () => {
  assert.equal(
    getDefaultTradeHref([{ symbol: "BINANCE:BTCUSDT" }, { symbol: "EURUSD" }]),
    "/trade/BINANCE%3ABTCUSDT",
  );
});

test("returns to the market browser when no instrument is allowed", () => {
  assert.equal(getDefaultTradeHref([]), "/markets");
});
