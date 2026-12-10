import assert from "node:assert/strict";
import test from "node:test";
import { fmtAmount, fmtCountdown, fmtNum, fmtPrice, setFormatLocale } from "../src/lib/format";

test("English number and amount formatters include grouping separators", () => {
  setFormatLocale("en");
  assert.equal(fmtNum(1234567.5), "1,234,567.5");
  assert.equal(fmtAmount(1234567.5), "1,234,567.50");
  assert.equal(fmtPrice(1234567.5, 2), "1,234,567.50");
});

test("flexible number formatting preserves explicitly requested sub-cent precision", () => {
  setFormatLocale("en");
  assert.equal(fmtNum(0.0007, 8), "0.0007");
  assert.equal(fmtNum(0.7007, 8), "0.7007");
});

test("countdown formatting clamps expired durations and supports hour-long strikes", () => {
  assert.equal(fmtCountdown(-1), "00:00");
  assert.equal(fmtCountdown(59_001), "01:00");
  assert.equal(fmtCountdown(3_661_000), "1:01:01");
});

test("number and amount formatting follows the active locale", () => {
  setFormatLocale("de");
  try {
    assert.equal(fmtNum(1234567.5), "1.234.567,5");
    assert.equal(fmtAmount(1234567.5), "1.234.567,50");
  } finally {
    setFormatLocale("en");
  }
});
