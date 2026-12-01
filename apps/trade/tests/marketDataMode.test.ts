import assert from "node:assert/strict";
import test from "node:test";
import { getFinnhubCandleMode } from "../src/server/engine/marketDataMode.js";

test("FINNHUB_CANDLE_MODE=enabled keeps best-effort Finnhub candle snapshots active", () => {
  const previous = process.env.FINNHUB_CANDLE_MODE;
  process.env.FINNHUB_CANDLE_MODE = "enabled";

  try {
    assert.equal(getFinnhubCandleMode(), "auto");
  } finally {
    if (previous === undefined) delete process.env.FINNHUB_CANDLE_MODE;
    else process.env.FINNHUB_CANDLE_MODE = previous;
  }
});

test("FINNHUB_CANDLE_MODE accepts supported modes and rejects unknown values", () => {
  const previous = process.env.FINNHUB_CANDLE_MODE;

  try {
    for (const mode of ["auto", "disabled", "required"]) {
      process.env.FINNHUB_CANDLE_MODE = mode;
      assert.equal(getFinnhubCandleMode(), mode);
    }

    process.env.FINNHUB_CANDLE_MODE = "sometimes";
    assert.throws(() => getFinnhubCandleMode(), /Invalid FINNHUB_CANDLE_MODE/);
  } finally {
    if (previous === undefined) delete process.env.FINNHUB_CANDLE_MODE;
    else process.env.FINNHUB_CANDLE_MODE = previous;
  }
});
