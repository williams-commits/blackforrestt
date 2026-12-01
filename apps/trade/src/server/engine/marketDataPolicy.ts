import {
  DEFAULT_MARKET_DATA_POLICIES,
  type MarketDataFreshnessPolicy,
} from "../../lib/marketFreshness";
import type { InstrumentCategory } from "../../lib/types";

function positiveNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function marketDataPolicyFor(category: InstrumentCategory): MarketDataFreshnessPolicy {
  const defaults = DEFAULT_MARKET_DATA_POLICIES[category];
  const prefix = `MARKET_DATA_${category}_`;
  const freshAfterMs = positiveNumber(`${prefix}FRESH_AFTER_MS`, defaults.freshAfterMs);
  return {
    freshAfterMs,
    staleAfterMs: Math.max(freshAfterMs, positiveNumber(`${prefix}STALE_AFTER_MS`, defaults.staleAfterMs)),
    marketClosedMaxAgeMs: positiveNumber(
      `${prefix}CLOSED_MAX_AGE_MS`,
      defaults.marketClosedMaxAgeMs,
    ),
  };
}
