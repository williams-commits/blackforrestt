import { Prisma, type InstrumentCategory } from "@prisma/client";
import { prisma } from "@/server/db";

export interface TradingRiskPolicy {
  maxOrderLots: number;
  lotLimits: Record<InstrumentCategory, LotSizeLimits>;
}

export interface LotSizeLimits {
  minimumLots: number;
  maximumLots: number;
  defaultLots: number;
}

export interface EffectiveLotSizeLimits {
  minimumLots: number;
  maximumLots: number;
  defaultLots: number | null;
  available: boolean;
}

export const DEFAULT_LOT_SIZE_LIMITS: Record<InstrumentCategory, LotSizeLimits> = {
  FOREX: { minimumLots: 0.01, maximumLots: 100, defaultLots: 0.1 },
  CRYPTO: { minimumLots: 0.01, maximumLots: 100, defaultLots: 0.1 },
  COMMODITY: { minimumLots: 0.01, maximumLots: 100, defaultLots: 0.1 },
  INDEX: { minimumLots: 0.01, maximumLots: 100, defaultLots: 0.1 },
  STOCK: { minimumLots: 0.01, maximumLots: 100, defaultLots: 0.1 },
};

const SAFE_DEFAULTS: TradingRiskPolicy = {
  maxOrderLots: 100,
  lotLimits: DEFAULT_LOT_SIZE_LIMITS,
};
type RiskPolicyClient = Pick<Prisma.TransactionClient, "riskRule">;

export function configuredMinimumTradeEntryAmount(
  rawValue = process.env.MIN_TRADE_ENTRY_AMOUNT,
): number {
  return positiveNumber(rawValue, 5);
}

export function isMinimumTradeEntryAmountMet(
  requiredCash: Prisma.Decimal,
  minimum = configuredMinimumTradeEntryAmount(),
): boolean {
  return requiredCash.greaterThanOrEqualTo(minimum);
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function positiveNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function finiteNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function validLotLimits(value: unknown): LotSizeLimits | null {
  const row = objectValue(value);
  if (!row) return null;
  const minimumLots = finiteNumber(row.minimumLots);
  const maximumLots = finiteNumber(row.maximumLots);
  const defaultLots = finiteNumber(row.defaultLots);
  if (
    minimumLots == null ||
    maximumLots == null ||
    defaultLots == null ||
    minimumLots < 0.01 ||
    maximumLots > SAFE_DEFAULTS.maxOrderLots ||
    maximumLots < minimumLots ||
    defaultLots < minimumLots ||
    defaultLots > maximumLots
  ) return null;
  return { minimumLots, maximumLots, defaultLots };
}

export function parseLotSizeLimits(
  configuration: unknown,
): Record<InstrumentCategory, LotSizeLimits> {
  const root = objectValue(configuration);
  const configured = objectValue(root?.lotLimits);
  const result = { ...DEFAULT_LOT_SIZE_LIMITS };
  if (!configured) return result;
  for (const category of Object.keys(DEFAULT_LOT_SIZE_LIMITS) as InstrumentCategory[]) {
    const limits = validLotLimits(configured[category]);
    if (limits) result[category] = limits;
  }
  return result;
}

export function validateLotSizePolicyConfiguration(value: unknown): string | null {
  const root = objectValue(value);
  if (!root) return "Lot-size policy configuration must be an object.";
  if (root.maxLots !== undefined) {
    const maxLots = finiteNumber(root.maxLots);
    if (maxLots == null || maxLots <= 0 || maxLots > SAFE_DEFAULTS.maxOrderLots) {
      return `The platform order-volume maximum must be between 0 and ${SAFE_DEFAULTS.maxOrderLots} lots.`;
    }
  }
  if (root.lotLimits === undefined) return null;
  const configured = objectValue(root.lotLimits);
  if (!configured) return "Lot limits must be configured for each asset class.";
  for (const category of Object.keys(DEFAULT_LOT_SIZE_LIMITS) as InstrumentCategory[]) {
    if (!validLotLimits(configured[category])) {
      return `Lot limits for ${category} require minimumLots >= 0.01, maximumLots <= ${SAFE_DEFAULTS.maxOrderLots}, and defaultLots within the configured range.`;
    }
  }
  return null;
}

export function effectiveLotSizeLimits(
  classLimits: LotSizeLimits,
  userMaximumLots: number,
  policyMaximumLots: number,
  environmentMaximumLots: number,
): EffectiveLotSizeLimits {
  const maximums = [classLimits.maximumLots, userMaximumLots, policyMaximumLots, environmentMaximumLots];
  const maximumLots = maximums.every((value) => Number.isFinite(value) && value > 0)
    ? Math.min(...maximums)
    : 0;
  const available = Number.isFinite(maximumLots) && maximumLots >= classLimits.minimumLots;
  return {
    minimumLots: classLimits.minimumLots,
    maximumLots,
    defaultLots: available
      ? Math.min(maximumLots, Math.max(classLimits.minimumLots, classLimits.defaultLots))
      : null,
    available,
  };
}

export function configuredMaxPositionLots(
  rawValue = process.env.MAX_POSITION_LOTS,
): number {
  return Math.min(SAFE_DEFAULTS.maxOrderLots, positiveNumber(rawValue, SAFE_DEFAULTS.maxOrderLots));
}

/**
 * Load the operational trading policy. Missing/malformed rows never expand the
 * secure baseline: defaults remain in force until an approved maker-checker
 * change produces a valid value.
 */
export async function loadTradingRiskPolicy(
  client: RiskPolicyClient = prisma,
): Promise<TradingRiskPolicy> {
  const rules = await client.riskRule.findMany({
    where: { enabled: true, code: "MAX_ORDER_VOLUME" },
    select: { code: true, configuration: true },
  });
  const policy: TradingRiskPolicy = {
    ...SAFE_DEFAULTS,
    lotLimits: { ...DEFAULT_LOT_SIZE_LIMITS },
  };
  for (const rule of rules) {
    if (rule.code === "MAX_ORDER_VOLUME") {
      policy.maxOrderLots = Math.min(
        SAFE_DEFAULTS.maxOrderLots,
        positiveNumber(objectValue(rule.configuration)?.maxLots, SAFE_DEFAULTS.maxOrderLots),
      );
      policy.lotLimits = parseLotSizeLimits(rule.configuration);
    }
  }
  return policy;
}
