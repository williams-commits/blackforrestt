import assert from "node:assert/strict";
import test from "node:test";
import {
  computeATRSeries,
  computeStochasticSeries,
  computeVWAPSeries,
  type Candle,
} from "../src/lib/indicators.js";
import { DEFAULT_MARKET_DATA_INTERVAL, type CandleInterval } from "../src/lib/types.js";
import {
  CHART_HISTORY_DAYS,
  CHART_HISTORY_WINDOW_SECONDS,
  MAX_CHART_HISTORY_CANDLES,
} from "../src/lib/chartHistory.js";
import {
  aggregateFourHourCandles,
  candleCacheHealth,
  fetchCandles,
  planCandleRequestRanges,
} from "../src/server/engine/candleFetcher.js";
import { AV_SYMBOL_MAP } from "../src/server/engine/alphavantageMap.js";
import { FEED_SYMBOL_MAP } from "../src/server/engine/symbolMap.js";
import {
  freshestCandleQuote,
  FeedClient,
  isFreshSnapshotTimestamp,
  percentChangeFromReference,
  previousCloseFromFinnhubQuote,
  RollingChangeTracker,
  snapshotCandleSymbolsFor,
  snapshotQuoteMaxAgeMs,
  snapshotQuoteSymbolsFor,
} from "../src/server/engine/feedClient.js";
import { translateSymbol } from "../src/server/engine/genericFeed.js";
import { tradingViewIntervalFor, tradingViewSymbolFor } from "../src/lib/tradingViewSymbols.js";
import { ForexSimulator } from "../src/server/engine/forexSimulator.js";

test("rolling 24-hour change stays unavailable until a provider baseline exists", () => {
  const tracker = new RollingChangeTracker();
  const start = 1_800_000_000_000;

  assert.equal(percentChangeFromReference(110, 100), 10);
  assert.equal(percentChangeFromReference(110, 0), null);
  assert.equal(tracker.update("BTCUSD", 100, start), null);
  assert.equal(tracker.update("ETHUSD", 50, start), null);
  assert.equal(tracker.update("BTCUSD", 105, start + 60 * 60_000), null);
  assert.equal(tracker.update("BTCUSD", 110, start + 24 * 60 * 60_000), 10);
  assert.equal(
    tracker.update("BTCUSD", 110, start + 25 * 60 * 60_000),
    (110 - 105) / 105 * 100,
  );
});

test("rolling 24-hour change uses a seeded provider candle baseline immediately", () => {
  const tracker = new RollingChangeTracker();
  const now = 1_800_000_000_000;
  const candles: Candle[] = Array.from({ length: 1_445 }, (_, index) => {
    const time = Math.floor((now - (1_445 - index) * 60_000) / 1_000);
    return { time, open: 100, high: 100, low: 100, close: 100, volume: 1 };
  });

  assert.equal(tracker.seed("BTCUSD", candles), true);

  assert.equal(tracker.update("BTCUSD", 110, now), 10);
  assert.equal(tracker.seed("ETHUSD", candles.slice(-60)), false);
});

test("rolling 24-hour change accepts a five-minute provider baseline", () => {
  const tracker = new RollingChangeTracker();
  const now = 1_800_000_000_000;
  const candles: Candle[] = Array.from({ length: 305 }, (_, index) => {
    const time = Math.floor((now - (305 - index) * 5 * 60_000) / 1_000);
    return { time, open: 100, high: 100, low: 100, close: 100, volume: 1 };
  });

  assert.equal(tracker.seed("BTCUSD", candles), true);
  assert.equal(tracker.update("BTCUSD", 110, now), 10);
});

test("Finnhub daily percent change can seed a previous-close reference", () => {
  assert.equal(previousCloseFromFinnhubQuote(110, 100, 10), 100);
  assert.ok(Math.abs((previousCloseFromFinnhubQuote(110, null, 10) ?? 0) - 100) < 1e-10);
  assert.equal(previousCloseFromFinnhubQuote(110, null, -100), null);
  assert.equal(previousCloseFromFinnhubQuote(0, null, 10), null);
});

test("TradingView symbols map known terminal instruments to chartable markets", () => {
  assert.equal(tradingViewSymbolFor("AUDCAD", "FOREX"), "OANDA:AUDCAD");
  assert.equal(tradingViewSymbolFor("BTCUSD", "CRYPTO"), "BINANCE:BTCUSDT");
  assert.equal(tradingViewSymbolFor("US30", "INDEX"), "OANDA:US30USD");
  assert.equal(tradingViewSymbolFor("US2000", "INDEX"), "OANDA:US2000USD");
  assert.equal(tradingViewSymbolFor("VIX", "INDEX"), "CBOE:VIX");
  assert.equal(tradingViewSymbolFor("WHEATUSD", "COMMODITY"), "OANDA:WHEATUSD");
  assert.equal(tradingViewSymbolFor("SUGARUSD", "COMMODITY"), "OANDA:SUGARUSD");
  assert.equal(tradingViewSymbolFor("AAPL", "STOCK"), "NASDAQ:AAPL");
  assert.equal(tradingViewSymbolFor("VIXY", "STOCK"), "CBOE:VIXY");
  assert.equal(tradingViewSymbolFor("CORNUSD", "COMMODITY"), "AMEX:CORN");
  assert.equal(tradingViewSymbolFor("WEATUSD", "COMMODITY"), "AMEX:WEAT");
  assert.equal(tradingViewSymbolFor("SOYBUSD", "COMMODITY"), "AMEX:SOYB");
  assert.equal(tradingViewSymbolFor("POLUSD", "CRYPTO"), "BINANCE:POLUSDT");
  assert.equal(tradingViewSymbolFor("TONUSD", "CRYPTO"), "KRAKEN:TONUSDT");
  assert.equal(tradingViewSymbolFor("NGUSD", "COMMODITY"), "OANDA:NATGASUSD");
  assert.equal(tradingViewSymbolFor("HGUSD", "COMMODITY"), "OANDA:XCUUSD");
  assert.equal(tradingViewSymbolFor("JPN225", "INDEX"), "OANDA:JP225USD");
  assert.equal(tradingViewSymbolFor("UK100", "INDEX"), "OANDA:UK100GBP");
  assert.equal(tradingViewSymbolFor("GER40", "INDEX"), "OANDA:DE30EUR");
  assert.equal(tradingViewSymbolFor("SPX500", "INDEX"), "OANDA:SPX500USD");
  assert.equal(tradingViewSymbolFor("NAS100", "INDEX"), "OANDA:NAS100USD");
  assert.equal(tradingViewSymbolFor("US30", "INDEX"), "OANDA:US30USD");
  assert.equal(tradingViewSymbolFor("JPM", "STOCK"), "NYSE:JPM");
  assert.equal(tradingViewSymbolFor("FRA40", "INDEX"), "OANDA:FR40EUR");
  assert.equal(tradingViewSymbolFor("WTIUSD", "COMMODITY"), "OANDA:WTICOUSD");
  assert.equal(tradingViewSymbolFor("XBRUSD", "COMMODITY"), "OANDA:BCOUSD");
  assert.equal(tradingViewSymbolFor("UNKNOWN", "FOREX"), null);
});

test("every configured terminal instrument has a TradingView chart symbol", () => {
  for (const instrument of Object.values(FEED_SYMBOL_MAP)) {
    assert.ok(
      tradingViewSymbolFor(instrument.symbol, instrument.category),
      `${instrument.symbol} should have a TradingView symbol`,
    );
  }
});

test("every configured instrument has mappings for each app feed adapter", () => {
  const symbols = Object.keys(FEED_SYMBOL_MAP).sort();
  assert.deepEqual(Object.keys(AV_SYMBOL_MAP).sort(), symbols);

  for (const symbol of symbols) {
    for (const mode of ["tickerlayer", "sifting", "lse"] as const) {
      assert.ok(translateSymbol(symbol, mode), `${symbol} should map for ${mode}`);
    }
  }
});

test("public AI equities are wired through every market-data adapter", () => {
  const symbols = [
    "ANT", "AI", "PLTR", "SOUN", "BBAI", "PATH", "NBIS", "CRWV", "TEM",
    "AVGO", "ARM", "TSM", "MU", "MRVL", "QCOM", "ASML", "AMAT", "LRCX",
    "SMCI", "DELL", "HPE", "VRT", "ANET", "SNPS", "CDNS", "IBM", "INTC",
    "ORCL", "CRM", "NOW", "SNOW", "ADBE",
  ];

  for (const symbol of symbols) {
    assert.equal(FEED_SYMBOL_MAP[symbol]?.category, "STOCK", `${symbol} should be a stock`);
    assert.equal(AV_SYMBOL_MAP[symbol]?.feedSymbol, symbol, `${symbol} should map for Alpha Vantage`);
    assert.ok(tradingViewSymbolFor(symbol, "STOCK"), `${symbol} should have a TradingView market`);
    for (const mode of ["tickerlayer", "sifting", "lse"] as const) {
      assert.deepEqual(translateSymbol(symbol, mode), {
        ticker: symbol,
        endpoint: mode === "lse" ? "equity" : "stock",
      });
    }
  }

  assert.equal(tradingViewSymbolFor("ANT", "STOCK"), "NASDAQ:ANT");
  assert.equal(tradingViewSymbolFor("VRT", "STOCK"), "NYSE:VRT");
  assert.equal(tradingViewSymbolFor("ANET", "STOCK"), "NYSE:ANET");
  assert.deepEqual(
    snapshotQuoteSymbolsFor(symbols),
    symbols,
    "all AI equities should be included in stock quote snapshots",
  );
});

test("new instruments use the intended provider tickers", () => {
  assert.equal(FEED_SYMBOL_MAP.POLUSD?.feedSymbol, "BINANCE:POLUSDT");
  assert.equal(AV_SYMBOL_MAP.POLUSD?.feedSymbol, "POL");
  assert.equal(FEED_SYMBOL_MAP.VIXY?.feedSymbol, "VIXY");
  assert.equal(AV_SYMBOL_MAP.VIXY?.feedSymbol, "VIXY");
  assert.deepEqual(translateSymbol("POLUSD", "tickerlayer"), {
    ticker: "POLUSD",
    endpoint: "crypto",
  });
  assert.equal(FEED_SYMBOL_MAP.LTCUSD?.feedSymbol, "BINANCE:LTCUSDT");
  assert.equal(FEED_SYMBOL_MAP.XRPUSD?.feedSymbol, "BINANCE:XRPUSDT");
  assert.equal(FEED_SYMBOL_MAP.UNIUSD?.feedSymbol, "BINANCE:UNIUSDT");
  assert.equal(FEED_SYMBOL_MAP.WTIUSD?.feedSymbol, "OANDA:WTICO_USD");
  assert.equal(FEED_SYMBOL_MAP.AMZN?.feedSymbol, "AMZN");
  assert.equal(FEED_SYMBOL_MAP.CORNUSD?.feedSymbol, "CORN");
  assert.deepEqual(translateSymbol("CORNUSD", "tickerlayer"), {
    ticker: "CORN",
    endpoint: "stock",
  });
  assert.deepEqual(translateSymbol("NGUSD", "tickerlayer"), {
    ticker: "NATGAS/USD",
    endpoint: "forex",
  });
  assert.deepEqual(translateSymbol("HGUSD", "tickerlayer"), {
    ticker: "XCU/USD",
    endpoint: "forex",
  });
});

test("Finnhub snapshots include listed commodity funds that are not categorized as stocks", () => {
  assert.deepEqual(
    snapshotQuoteSymbolsFor([
      "CORNUSD",
      "WEATUSD",
      "SOYBUSD",
      "AAPL",
      "EURUSD",
    ]),
    ["CORNUSD", "WEATUSD", "SOYBUSD", "AAPL"],
  );
});

test("Finnhub quote snapshots exclude direct OANDA indices", () => {
  assert.deepEqual(
    snapshotQuoteSymbolsFor(["XRPUSD", "WTIUSD", "UNIUSD", "EURUSD", "US30", "NAS100", "CORNUSD", "VIX"]),
    ["CORNUSD"],
  );
});

test("Finnhub candle snapshots cover quiet commodity and crypto instruments", () => {
  assert.deepEqual(
    snapshotCandleSymbolsFor([
      "XAUUSD",
      "XAGUSD",
      "XPTUSD",
      "XPDUSD",
      "NGUSD",
      "HGUSD",
      "XBRUSD",
      "WHEATUSD",
      "SUGARUSD",
      "WTIUSD",
      "CORNUSD",
      "AAPL",
      "EURUSD",
      "AAVEUSD",
      "SUIUSD",
      "APTUSD",
      "NEARUSD",
      "ICPUSD",
      "FILUSD",
      "ETCUSD",
      "XLMUSD",
      "SHIBUSD",
      "TONUSD",
      "TRXUSD",
      "BNBUSD",
      "ATOMUSD",
    ]),
    [
      "XAUUSD",
      "XAGUSD",
      "XPTUSD",
      "XPDUSD",
      "NGUSD",
      "HGUSD",
      "XBRUSD",
      "WHEATUSD",
      "SUGARUSD",
      "WTIUSD",
      "EURUSD",
      "AAVEUSD",
      "SUIUSD",
      "APTUSD",
      "NEARUSD",
      "ICPUSD",
      "FILUSD",
      "ETCUSD",
      "XLMUSD",
      "SHIBUSD",
      "TONUSD",
      "TRXUSD",
      "BNBUSD",
      "ATOMUSD",
    ],
  );
});

test("Finnhub quote and candle snapshots cover every mapped symbol exactly once", () => {
  const symbols = Object.keys(FEED_SYMBOL_MAP).sort();
  const quoteSymbols = snapshotQuoteSymbolsFor(symbols);
  const candleSymbols = snapshotCandleSymbolsFor(symbols);
  const allSnapshotSymbols = [...quoteSymbols, ...candleSymbols];

  assert.equal(new Set(allSnapshotSymbols).size, symbols.length);
  assert.deepEqual(allSnapshotSymbols.sort(), symbols);
  assert.ok(candleSymbols.includes("EURUSD"));
  assert.ok(candleSymbols.includes("US30"));
  assert.ok(candleSymbols.includes("VIX"));
});

test("Finnhub health snapshots expose each selected symbol from startup", () => {
  const client = new FeedClient(() => undefined);
  client.updateSymbols(["EURUSD", "US30", "NOT-MAPPED"]);

  const health = client.healthSnapshot();
  assert.equal(health.configuredSymbols, 2);
  assert.deepEqual(
    health.symbols.map((symbol) => symbol.symbol),
    ["EURUSD", "US30"],
  );
  assert.ok(health.symbols.every((symbol) => symbol.subscriptionSentAt === null));
});

test("Finnhub candle snapshots use only the newest fresh candle", () => {
  const nowMs = 1_800_000_000_000;
  const candles: Candle[] = [
    { time: nowMs / 1_000 - 90, open: 100, high: 102, low: 99, close: 101, volume: 1 },
    { time: nowMs / 1_000 - 30, open: 101, high: 103, low: 100, close: 102, volume: 1 },
  ];

  assert.deepEqual(freshestCandleQuote(candles, nowMs), {
    price: 102,
    timestamp: nowMs - 30_000,
  });
  assert.equal(
    freshestCandleQuote([{ ...candles[0]!, time: nowMs / 1_000 - 6 * 60 }], nowMs),
    null,
  );
  assert.equal(
    freshestCandleQuote([{ ...candles[0]!, time: nowMs / 1_000 + 1 }], nowMs),
    null,
  );
});

test("Finnhub quote snapshots reject stale and future provider timestamps", () => {
  const nowMs = 1_800_000_000_000;

  assert.equal(isFreshSnapshotTimestamp(nowMs - 1_000, nowMs), true);
  assert.equal(isFreshSnapshotTimestamp(nowMs - 6 * 60_000, nowMs), false);
  assert.equal(isFreshSnapshotTimestamp(nowMs + 6_000, nowMs), false);
});

test("stock snapshots retain the last close only while the market is closed", () => {
  const previousClose = Date.parse("2026-12-02T21:00:00Z");
  const afterHours = Date.parse("2026-12-03T06:14:00Z");
  const regularHours = Date.parse("2026-12-03T15:00:00Z");

  assert.equal(
    isFreshSnapshotTimestamp(previousClose, afterHours, snapshotQuoteMaxAgeMs("AAPL", afterHours)),
    true,
  );
  assert.equal(
    isFreshSnapshotTimestamp(previousClose, regularHours, snapshotQuoteMaxAgeMs("AAPL", regularHours)),
    false,
  );
  assert.equal(snapshotQuoteMaxAgeMs("UNMAPPED", afterHours), 5 * 60_000);
});

test("a quiet live instrument holds its last market price instead of simulating a new one", () => {
  const simulator = new ForexSimulator({
    symbol: "AMZN",
    basePrice: 250,
    digits: 2,
    spread: 0.02,
    volatility: 0.22,
    reversion: 0.02,
  });
  simulator.setPrice(266.93);
  const originalNow = Date.now;
  try {
    Date.now = () => originalNow() + 60_000;
    simulator.tick();
    assert.equal(simulator.getQuote().mid, 266.93);
  } finally {
    Date.now = originalNow;
  }
});

test("TradingView intervals map correctly and the initial chart uses 5 minutes", () => {
  const intervals = ["1m", "5m", "15m", "1h", "4h", "1d"] as const satisfies readonly CandleInterval[];
  assert.deepEqual(
    intervals.map(tradingViewIntervalFor),
    ["1", "5", "15", "60", "240", "D"],
  );
  assert.equal(tradingViewIntervalFor(DEFAULT_MARKET_DATA_INTERVAL), "5");
});

test("chart history bounds include a full 360 days of one-minute candles", () => {
  assert.equal(CHART_HISTORY_DAYS, 360);
  assert.equal(CHART_HISTORY_WINDOW_SECONDS, 360 * 24 * 60 * 60);
  assert.ok(MAX_CHART_HISTORY_CANDLES >= 360 * 24 * 60);
});

test("four-hour history coverage fits inside the chart candle limit", () => {
  for (const intervalSeconds of [300, 900, 3_600, 14_400, 86_400]) {
    assert.ok(
      MAX_CHART_HISTORY_CANDLES >= Math.ceil(CHART_HISTORY_WINDOW_SECONDS / intervalSeconds),
      `history limit should cover ${intervalSeconds}-second candles`,
    );
  }
});

test("provider request plans cover all 360-day intervals without gaps", () => {
  const providerIntervals = [
    { seconds: 60, providerSeconds: 60 },
    { seconds: 300, providerSeconds: 300 },
    { seconds: 900, providerSeconds: 900 },
    { seconds: 3_600, providerSeconds: 3_600 },
    { seconds: 14_400, providerSeconds: 3_600 },
    { seconds: 86_400, providerSeconds: 86_400 },
  ];

  for (const { seconds, providerSeconds } of providerIntervals) {
    const from = 1_000_000;
    const targetBars = Math.ceil(CHART_HISTORY_WINDOW_SECONDS / seconds);
    const providerBars = targetBars * (seconds / providerSeconds);
    const to = from + providerBars * providerSeconds;
    const ranges = planCandleRequestRanges(from, to, providerSeconds);
    assert.equal(ranges[0]?.from, from);
    assert.equal(ranges.at(-1)?.to, to);
    for (let index = 1; index < ranges.length; index += 1) {
      assert.equal(ranges[index - 1]?.to, ranges[index]?.from);
    }
  }
});

test("full intraday history is split into contiguous provider-safe requests", () => {
  const from = 1_000;
  const to = from + 10_001 * 300;
  const ranges = planCandleRequestRanges(from, to, 300, 10_000);

  assert.deepEqual(ranges, [
    { from, to: from + 10_000 * 300 },
    { from: from + 10_000 * 300, to },
  ]);
});

test("Finnhub fetches every provider-sized page in a long intraday range", async () => {
  const priorMode = process.env.MARKET_DATA_MODE;
  const priorCandleMode = process.env.FINNHUB_CANDLE_MODE;
  const priorKey = process.env.FINNHUB_API_KEY;
  const priorDelay = process.env.FINNHUB_CANDLE_DELAY_MS;
  const priorFetch = globalThis.fetch;
  const requestRanges: Array<{ from: number; to: number }> = [];
  process.env.MARKET_DATA_MODE = "finnhub";
  process.env.FINNHUB_CANDLE_MODE = "auto";
  process.env.FINNHUB_API_KEY = "unit-test-key";
  process.env.FINNHUB_CANDLE_DELAY_MS = "250";
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const range = {
      from: Number(url.searchParams.get("from")),
      to: Number(url.searchParams.get("to")),
    };
    requestRanges.push(range);
    return new Response(JSON.stringify({
      s: "ok",
      t: [range.from],
      o: [1],
      h: [2],
      l: [0.5],
      c: [1.5],
      v: [3],
    }), { status: 200 });
  }) as typeof fetch;

  try {
    const to = 1_800_000_000;
    const candles = await fetchCandles("GBPUSD", "5m", 10_001, to);
    assert.equal(requestRanges.length, 2);
    assert.equal(candles?.length, 2);
    assert.ok(requestRanges[0]!.from < requestRanges[1]!.from);
    assert.equal(requestRanges[0]!.to + 1, requestRanges[1]!.from);
  } finally {
    globalThis.fetch = priorFetch;
    if (priorMode === undefined) delete process.env.MARKET_DATA_MODE;
    else process.env.MARKET_DATA_MODE = priorMode;
    if (priorCandleMode === undefined) delete process.env.FINNHUB_CANDLE_MODE;
    else process.env.FINNHUB_CANDLE_MODE = priorCandleMode;
    if (priorKey === undefined) delete process.env.FINNHUB_API_KEY;
    else process.env.FINNHUB_API_KEY = priorKey;
    if (priorDelay === undefined) delete process.env.FINNHUB_CANDLE_DELAY_MS;
    else process.env.FINNHUB_CANDLE_DELAY_MS = priorDelay;
  }
});

test("a denied forex candle entitlement does not disable crypto candles", async () => {
  const priorMode = process.env.MARKET_DATA_MODE;
  const priorCandleMode = process.env.FINNHUB_CANDLE_MODE;
  const priorKey = process.env.FINNHUB_API_KEY;
  const priorDelay = process.env.FINNHUB_CANDLE_DELAY_MS;
  const priorFetch = globalThis.fetch;
  const requestedEndpoints: string[] = [];
  process.env.MARKET_DATA_MODE = "finnhub";
  process.env.FINNHUB_CANDLE_MODE = "auto";
  process.env.FINNHUB_API_KEY = "unit-test-key";
  process.env.FINNHUB_CANDLE_DELAY_MS = "250";
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    requestedEndpoints.push(url.pathname);
    if (url.pathname === "/api/v1/forex/candle") {
      return new Response(null, { status: 403 });
    }
    return new Response(JSON.stringify({
      s: "ok",
      t: [Number(url.searchParams.get("from"))],
      o: [1],
      h: [2],
      l: [0.5],
      c: [1.5],
      v: [3],
    }), { status: 200 });
  }) as typeof fetch;

  try {
    const [forexDenied, queuedForex, cryptoCandles] = await Promise.all([
      fetchCandles("XAUUSD", "1m", 1),
      fetchCandles("XAGUSD", "1m", 1),
      fetchCandles("AAVEUSD", "1m", 1),
    ]);
    assert.equal(forexDenied, null);
    assert.equal(queuedForex, null);
    assert.equal(cryptoCandles?.length, 1);
    assert.ok(requestedEndpoints.includes("/api/v1/forex/candle"));
    assert.ok(requestedEndpoints.includes("/api/v1/crypto/candle"));
    assert.equal(candleCacheHealth().restCapabilities.forex, "denied");
    assert.equal(candleCacheHealth().restCapabilities.crypto, "available");
  } finally {
    globalThis.fetch = priorFetch;
    if (priorMode === undefined) delete process.env.MARKET_DATA_MODE;
    else process.env.MARKET_DATA_MODE = priorMode;
    if (priorCandleMode === undefined) delete process.env.FINNHUB_CANDLE_MODE;
    else process.env.FINNHUB_CANDLE_MODE = priorCandleMode;
    if (priorKey === undefined) delete process.env.FINNHUB_API_KEY;
    else process.env.FINNHUB_API_KEY = priorKey;
    if (priorDelay === undefined) delete process.env.FINNHUB_CANDLE_DELAY_MS;
    else process.env.FINNHUB_CANDLE_DELAY_MS = priorDelay;
  }
});

test("four-hour candles aggregate ordered hourly OHLCV into UTC buckets", () => {
  const hourly: Candle[] = [
    { time: 14_400, open: 14, high: 18, low: 13, close: 17, volume: 4 },
    { time: 3_600, open: 11, high: 14, low: 10, close: 13, volume: 2 },
    { time: 0, open: 10, high: 12, low: 9, close: 11, volume: 1 },
    { time: 10_800, open: 13, high: 15, low: 12, close: 14, volume: 3 },
    { time: 7_200, open: 12, high: 16, low: 11, close: 15, volume: 2 },
  ];

  assert.deepEqual(aggregateFourHourCandles(hourly), [
    { time: 0, open: 10, high: 16, low: 9, close: 14, volume: 8 },
    { time: 14_400, open: 14, high: 18, low: 13, close: 17, volume: 4 },
  ]);
});

test("ATR series uses true range and Wilder smoothing", () => {
  const candles: Candle[] = [
    { time: 1, open: 10, high: 10, low: 10, close: 10, volume: 1 },
    { time: 2, open: 10, high: 12, low: 9, close: 11, volume: 1 },
    { time: 3, open: 11, high: 13, low: 11, close: 12, volume: 1 },
    { time: 4, open: 12, high: 15, low: 12, close: 14, volume: 1 },
  ];

  assert.deepEqual(computeATRSeries(candles, 2), [
    { time: 3, value: 2.5 },
    { time: 4, value: 2.75 },
  ]);
});

test("Stochastic returns %K and a smoothed %D after warmup", () => {
  const candles: Candle[] = [
    { time: 1, open: 5, high: 10, low: 0, close: 5, volume: 1 },
    { time: 2, open: 5, high: 12, low: 2, close: 8, volume: 1 },
    { time: 3, open: 8, high: 11, low: 3, close: 10, volume: 1 },
    { time: 4, open: 10, high: 14, low: 4, close: 12, volume: 1 },
  ];
  const result = computeStochasticSeries(candles, 3, 2);

  assert.equal(result.length, 2);
  assert.equal(result[0]?.k, (10 / 12) * 100);
  assert.equal(result[0]?.d, null);
  assert.equal(result[1]?.d, (result[0]!.k + result[1]!.k) / 2);
});

test("VWAP is volume-weighted and resets at UTC midnight", () => {
  const candles: Candle[] = [
    { time: 86_398, open: 10, high: 10, low: 10, close: 10, volume: 1 },
    { time: 86_399, open: 12, high: 12, low: 12, close: 12, volume: 3 },
    { time: 86_400, open: 20, high: 20, low: 20, close: 20, volume: 1 },
  ];

  assert.deepEqual(computeVWAPSeries(candles), [
    { time: 86_398, value: 10 },
    { time: 86_399, value: 11.5 },
    { time: 86_400, value: 20 },
  ]);
});
