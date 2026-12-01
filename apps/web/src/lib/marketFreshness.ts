import type { Quote } from "./types";

export const MAX_EXECUTABLE_QUOTE_AGE_MS = 60_000;

export function quoteAgeMs(quote: Quote | null, now = Date.now()): number | null {
  return quote ? Math.max(0, now - quote.time) : null;
}

export function isExecutableQuote(
  quote: Quote | null,
  symbol: string,
  now = Date.now(),
  maxAgeMs = MAX_EXECUTABLE_QUOTE_AGE_MS,
): boolean {
  const ageMs = quoteAgeMs(quote, now);
  return Boolean(
    quote &&
    quote.symbol === symbol &&
    quote.time > 0 &&
    quote.time <= now + 5_000 &&
    ageMs != null &&
    ageMs <= maxAgeMs,
  );
}
