import assert from "node:assert/strict";
import test from "node:test";
import {
  coingeckoIdFor,
  fallbackActivationFor,
  yahooTickerFor,
} from "../src/server/engine/fallbackFeed";
import { krakenSymbolFor } from "../src/server/engine/krakenFeed";
import { getBinanceFeed } from "../src/server/engine/binanceFeed";
import { getCoinbaseFeed } from "../src/server/engine/coinbaseFeed";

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

test("Kraken mapping covers supported crypto pairs", () => {
  assert.equal(krakenSymbolFor("BTCUSD"), "BTC/USD");
  assert.equal(krakenSymbolFor("ETHUSD"), "ETH/USD");
  assert.equal(krakenSymbolFor("SOLUSD"), "SOL/USD");
  assert.equal(krakenSymbolFor("BNBUSD"), null);
});

test("Binance feed factory returns a reusable feed", () => {
  const first = getBinanceFeed(() => undefined);
  const second = getBinanceFeed(() => undefined);
  assert.equal(first, second);
});

test("Coinbase feed factory returns a reusable feed", () => {
  const first = getCoinbaseFeed(() => undefined);
  const second = getCoinbaseFeed(() => undefined);
  assert.equal(first, second);
});
