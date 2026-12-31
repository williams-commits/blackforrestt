import assert from "node:assert/strict";
import test from "node:test";
import {
  coingeckoIdFor,
  fallbackActivationFor,
  yahooTickerFor,
} from "../src/server/engine/fallbackFeed";

test("CoinGecko mapping covers supported crypto assets", () => {
  assert.equal(coingeckoIdFor("BTCUSD"), "bitcoin");
  assert.equal(coingeckoIdFor("ETHUSD"), "ethereum");
  assert.equal(coingeckoIdFor("AAVEUSD"), "aave");
  assert.equal(coingeckoIdFor("UNKNOWN"), null);
});

test("Yahoo mapping covers forex, stocks, commodities and indices", () => {
  assert.equal(yahooTickerFor("EURUSD", "FOREX"), "EURUSD=X");
  assert.equal(yahooTickerFor("AAPL", "STOCK"), "AAPL");
  assert.equal(yahooTickerFor("XAUUSD", "COMMODITY"), "GC=F");
  assert.equal(yahooTickerFor("SPX500", "INDEX"), "^GSPC");
  assert.equal(yahooTickerFor("BTCUSD", "CRYPTO"), null);
});

test("category outage activates all category assets after 2 failures", () => {
  const failed = new Set(["BTCUSD", "ETHUSD"]);
  assert.equal(fallbackActivationFor(["BTCUSD", "ETHUSD", "SOLUSD"], failed, "SOLUSD"), true);
});

test("one asset failure activates only that asset", () => {
  const failed = new Set(["BTCUSD"]);
  assert.equal(fallbackActivationFor(["BTCUSD", "ETHUSD", "SOLUSD"], failed, "BTCUSD"), true);
  assert.equal(fallbackActivationFor(["BTCUSD", "ETHUSD", "SOLUSD"], failed, "ETHUSD"), false);
});
