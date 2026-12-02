import assert from "node:assert/strict";
import test from "node:test";
import { fmtAmount, fmtNum, fmtPrice, setFormatLocale } from "../src/lib/format";

test("English number and amount formatters include grouping separators", () => {
  setFormatLocale("en");
  assert.equal(fmtNum(1234567.5), "1,234,567.5");
  assert.equal(fmtAmount(1234567.5), "1,234,567.50");
  assert.equal(fmtPrice(1234567.5, 2), "1,234,567.50");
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
