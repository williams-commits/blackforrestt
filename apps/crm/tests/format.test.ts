import assert from "node:assert/strict";
import test from "node:test";
import { formatAmount, formatDecimal } from "../src/lib/format";

test("amounts are grouped and keep fixed decimal precision", () => {
  assert.equal(formatAmount(1234567.5), "1,234,567.50");
});

test("decimal strings are grouped without losing their stored precision", () => {
  assert.equal(formatDecimal("1234567.5000"), "1,234,567.5000");
  assert.equal(formatDecimal("123456789012345.12345678"), "123,456,789,012,345.12345678");
});
