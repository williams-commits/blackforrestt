import assert from "node:assert/strict";
import test from "node:test";
import {
  assertPlaceholdersPreserved,
  chunkByCharacterLimit,
  splitInterpolatedText,
} from "../src/i18n/catalogTranslation";
import { LOCALE_DISPLAY, normalizeLocale, TRADE_UI_LOCALES } from "../src/i18n/config";

test("interpolation placeholders are isolated from translated catalog text", () => {
  const parts = splitInterpolatedText("Market: {price}, expires in {minutes} min");
  assert.deepEqual(parts, [
    { type: "text", value: "Market: " },
    { type: "placeholder", value: "{price}" },
    { type: "text", value: ", expires in " },
    { type: "placeholder", value: "{minutes}" },
    { type: "text", value: " min" },
  ]);
  const output = parts.map((part) => part.type === "placeholder" ? part.value : "translated").join("");
  assert.doesNotThrow(() => assertPlaceholdersPreserved("Market: {price}, expires in {minutes} min", output));
});

test("placeholder validation rejects missing or reordered interpolation variables", () => {
  assert.throws(() => assertPlaceholdersPreserved("Market: {price}", "Marché"), /did not preserve/);
  assert.throws(
    () => assertPlaceholdersPreserved("{symbol} at {price}", "{price} à {symbol}"),
    /did not preserve/,
  );
});

test("translation batches respect the character limit", () => {
  const batches = chunkByCharacterLimit(
    [{ text: "abc" }, { text: "de" }, { text: "fgh" }],
    5,
  );
  assert.deepEqual(batches.map((batch) => batch.map((entry) => entry.text)), [["abc", "de"], ["fgh"]]);
});

test("locale normalization preserves Swiss German and maps regional German variants", () => {
  assert.deepEqual(TRADE_UI_LOCALES, ["en", "fr", "de", "es", "nl", "de-CH", "sv", "pl"]);
  assert.equal(LOCALE_DISPLAY["de-CH"].native, "Deutsch (Schweiz)");
  assert.equal(normalizeLocale("de-CH"), "de-CH");
  assert.equal(normalizeLocale("de-ch"), "de-CH");
  assert.equal(normalizeLocale("de_CH"), "de-CH");
  assert.equal(normalizeLocale("de-CH-1996"), "de-CH");
  assert.equal(normalizeLocale("de-AT"), "de");
  assert.equal(normalizeLocale("nl-NL"), "nl");
  assert.equal(normalizeLocale("sv-SE"), "sv");
  assert.equal(normalizeLocale("pl-PL"), "pl");
});
