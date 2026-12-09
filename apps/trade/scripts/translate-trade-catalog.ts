import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertPlaceholdersPreserved,
  chunkByCharacterLimit,
  splitInterpolatedText,
} from "../src/i18n/catalogTranslation";
import { TRADE_UI_LOCALES, type Locale, type TradeUiLocale } from "../src/i18n/config";

type Catalog = Record<string, unknown> & { trade?: Record<string, unknown> };
type TranslationSegment = { key: string; partIndex: number; text: string; leading: string; trailing: string };

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const messagesDir = path.resolve(scriptDir, "../src/messages");
const CHARACTER_LIMIT = 3_500;
const TRANSLATION_TIMEOUT_MS = 300_000;
const LIBRETRANSLATE_TARGET: Record<TradeUiLocale, string> = {
  en: "en",
  fr: "fr",
  de: "de",
  es: "es",
  nl: "nl",
  "de-CH": "de",
  sv: "sv",
  pl: "pl",
};

async function translateTradeCatalog(): Promise<void> {
  const endpoint = process.env.LIBRETRANSLATE_URL?.replace(/\/+$/, "");
  if (!endpoint) throw new Error("Set LIBRETRANSLATE_URL to a trusted LibreTranslate endpoint.");
  const apiKey = process.env.LIBRETRANSLATE_API_KEY;
  const write = process.argv.includes("--write");
  const source = await readCatalog("en");
  const sourceTrade = source.trade;
  if (!sourceTrade || Object.values(sourceTrade).some((value) => typeof value !== "string")) {
    throw new Error("The English trade catalog must contain only string values.");
  }
  await verifyLanguages(endpoint);

  let translatedCount = 0;
  let updatedCatalogs = 0;
  for (const locale of TRADE_UI_LOCALES.filter((value) => value !== "en")) {
    const catalog = await readCatalog(locale);
    const trade = catalog.trade;
    if (!trade) throw new Error(`Missing trade catalog in ${locale}.`);

    const pending = Object.entries(sourceTrade)
      .filter(([key, value]) => typeof value === "string" && (trade[key] === undefined || trade[key] === value))
      .map(([key, value]) => {
        const sourceValue = value as string;
        return { key, source: sourceValue, parts: splitInterpolatedText(sourceValue) };
      });

    const entriesByKey = new Map(pending.map((entry) => [entry.key, entry]));
    const segments: TranslationSegment[] = pending.flatMap((entry) =>
      entry.parts.flatMap((part, partIndex) => {
        if (part.type !== "text") return [];
        const leading = part.value.match(/^\s*/)?.[0] ?? "";
        const trailing = part.value.match(/\s*$/)?.[0] ?? "";
        const text = part.value.slice(leading.length, part.value.length - trailing.length || undefined);
        return text ? [{ key: entry.key, partIndex, text, leading, trailing }] : [];
      }),
    );

    for (const batch of chunkByCharacterLimit(segments, CHARACTER_LIMIT)) {
      const translations = await translateBatch(endpoint, batch, locale, apiKey);
      for (let index = 0; index < batch.length; index += 1) {
        const segment = batch[index];
        const translated = translations[index];
        const entry = segment ? entriesByKey.get(segment.key) : undefined;
        const part = entry?.parts[segment?.partIndex ?? -1];
        if (!segment || !entry || !part || part.type !== "text" || typeof translated !== "string" || translated.trim() === "") {
          throw new Error(`LibreTranslate returned an empty translation for ${locale}.${segment?.key ?? "unknown"}.`);
        }
        part.value = `${segment.leading}${translated.trim()}${segment.trailing}`;
      }
    }

    for (const entry of pending) {
      const translated = entry.parts.map((part) => part.value).join("");
      try {
        assertPlaceholdersPreserved(entry.source, translated);
      } catch (error) {
        throw new Error(`Invalid interpolation placeholders in ${locale}.${entry.key}.`, { cause: error });
      }
      trade[entry.key] = translated;
    }
    translatedCount += pending.length;
    if (write && pending.length > 0) {
      await writeFile(
        path.join(messagesDir, `${locale}.json`),
        `${JSON.stringify(catalog, null, 2)}\n`,
      );
      updatedCatalogs += 1;
    }
    console.log(`${locale}: ${pending.length} untranslated trade strings translated`);
  }

  if (write) {
    console.log(`Updated ${updatedCatalogs} locale catalogs.`);
  } else {
    console.log("Preview only; rerun with --write to save the translations.");
  }

  console.log(`${translatedCount} trade strings translated across supported locales.`);
}

async function readCatalog(locale: Locale): Promise<Catalog> {
  return JSON.parse(await readFile(path.join(messagesDir, `${locale}.json`), "utf8")) as Catalog;
}

async function verifyLanguages(endpoint: string): Promise<void> {
  const response = await fetch(`${endpoint}/languages`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`LibreTranslate /languages returned HTTP ${response.status}.`);
  const languages = await response.json() as Array<{ code?: string; targets?: string[] }>;
  const english = languages.find((language) => language.code === "en");
  const unsupported = TRADE_UI_LOCALES.filter(
    (locale) => locale !== "en" && !english?.targets?.includes(LIBRETRANSLATE_TARGET[locale]),
  );
  if (unsupported.length > 0) {
    throw new Error(`LibreTranslate does not support en→${unsupported.join(", en→")} at this endpoint.`);
  }
}

async function translateBatch(
  endpoint: string,
  batch: TranslationSegment[],
  target: TradeUiLocale,
  apiKey?: string,
): Promise<string[]> {
  let response: Response;
  try {
    response = await fetch(`${endpoint}/translate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        q: batch.map((entry) => entry.text),
        source: "en",
        target: LIBRETRANSLATE_TARGET[target],
        format: "text",
        ...(apiKey ? { api_key: apiKey } : {}),
      }),
      signal: AbortSignal.timeout(TRANSLATION_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`LibreTranslate request failed for ${target} (${batch.length} catalog segments).`, { cause: error });
  }
  if (!response.ok) {
    throw new Error(`LibreTranslate returned HTTP ${response.status} translating to ${target}.`);
  }
  const result = await response.json() as { translatedText?: string | string[] };
  if (Array.isArray(result.translatedText) && result.translatedText.length === batch.length) {
    return result.translatedText;
  }
  if (batch.length === 1 && typeof result.translatedText === "string") {
    return [result.translatedText];
  }
  throw new Error(`LibreTranslate returned an unexpected response shape for ${target}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--help")) {
    console.log("Translate static English Trade UI strings to French, German, Spanish, Dutch, Swiss German, Swedish, and Polish.");
    console.log("Set LIBRETRANSLATE_URL and optionally LIBRETRANSLATE_API_KEY for your LibreTranslate endpoint.");
    console.log("Preview is the default; add -- --write to save catalog changes. Account data is never sent.");
  } else {
    translateTradeCatalog().catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
  }
}
