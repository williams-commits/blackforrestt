/**
 * User settings resolution — the core of the per-user/per-group settings system.
 *
 * Resolution order (first non-null wins per field):
 *   1. UserProfile.settings (per-user overrides)
 *   2. UserGroup.settings (group defaults via the user's primary group)
 *   3. Global defaults (env vars + risk rules — the existing platform config)
 *
 * Settings are stored as JSON with a nested structure:
 *   { trading: { ..., leverageByCategory: {...} }, deposits: {...}, withdrawals: {...}, pnl: {...}, balance: {...} }
 *
 * Missing fields at any layer fall through to the next layer. This means a
 * group or profile can override just one field (e.g. spreadMarkupPips) without
 * having to re-specify the entire settings object.
 */

import { prisma } from "./db";
import { brandProfileForDomain } from "../lib/branding";
import { PAYMENT_METHODS, disabledPaymentMethods } from "./paymentMethodDetails";
import { validateDepositAddress } from "@/lib/paymentNetworks";

// ─── Types ───────────────────────────────────────────────────────────────────

export const LEVERAGE_ASSET_CLASSES = ["FOREX", "CRYPTO", "COMMODITY", "INDEX", "STOCK"] as const;
export type LeverageAssetClass = (typeof LEVERAGE_ASSET_CLASSES)[number];

export interface TradingLeverageOverride {
  leverageDefault?: number | null;
  leverageMax?: number | null;
}

export interface TradingSettings {
  enabled?: boolean;
  allowedCategories?: string[];
  maxOrderLots?: number;
  marginWarningPercent?: number;
  leverageDefault?: number | null;
  leverageMax?: number | null;
  leverageByCategory?: Partial<Record<LeverageAssetClass, TradingLeverageOverride>>;
}

export interface DepositSettings {
  uiEnabled?: boolean;
  allowedMethods?: string[];
  walletAddresses?: WalletAddressEntry[];
}

/** A platform crypto wallet shown to users on the deposit screen. */
export interface WalletAddressEntry {
  /** Optional display name, e.g. "Main USDT". */
  label?: string;
  /** Asset ticker: USDT | USDC | BTC | ETH. */
  asset: string;
  /** Network name, e.g. "TRON (TRC20)". */
  network: string;
  /** The deposit address users pay to. */
  address: string;
}

/**
 * Parse DEPOSIT_WALLET_ADDRESSES (global default wallet list).
 * Format: "asset:network:address;asset:network:address" — semicolon-separated
 * entries, colon-separated fields. Addresses never contain : or ; so this
 * stays env-friendly (no quoting dance like JSON in .env files).
 * Invalid entries are ignored. Unset/empty → [].
 */
export function parseEnvWalletAddresses(raw = process.env.DEPOSIT_WALLET_ADDRESSES ?? ""): WalletAddressEntry[] {
  return raw
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const parts = entry.split(":").map((p) => p.trim());
      if (parts.length !== 3) return null;
      const [asset, network, address] = parts;
      if (!asset || !network) return null;
      // Structurally invalid addresses (placeholders, typos) must never be
      // shown to users as payable — reject them at parse time.
      if (validateDepositAddress(asset.toUpperCase(), network, address) !== null) return null;
      return { asset: asset.toUpperCase(), network, address } satisfies WalletAddressEntry;
    })
    .filter((entry): entry is WalletAddressEntry => entry !== null);
}

export interface WithdrawalSettings {
  requireKyc?: boolean;
  dailyLimit?: number | null;
  monthlyLimit?: number | null;
}

export interface PnlSettings {
  spreadMarkupPips?: number;
  commissionPerLotOverride?: number | null;
  pnlAdjustmentPercent?: number;
}

export interface BalanceSettings {
  demoStartingBalance?: number;
  maxCreditBonus?: number;
}

export interface ReferralSettings {
  enabled?: boolean;
  referrerReward?: number;
  referredReward?: number;
}

export interface UserSettingsConfig {
  trading?: TradingSettings;
  deposits?: DepositSettings;
  withdrawals?: WithdrawalSettings;
  pnl?: PnlSettings;
  balance?: BalanceSettings;
  referrals?: ReferralSettings;
}

function settingsRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export function validateUserTradingLeverageOverrides(settings: unknown): string | null {
  const trading = settingsRecord(settingsRecord(settings)?.trading);
  if (!trading) return null;
  for (const [field, label] of [["leverageDefault", "Default"], ["leverageMax", "Maximum"]] as const) {
    const value = trading[field];
    if (value == null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 500) {
      return `${label} leverage override must be between 1x and 500x.`;
    }
  }
  if (
    typeof trading.leverageDefault === "number" &&
    typeof trading.leverageMax === "number" &&
    trading.leverageDefault > trading.leverageMax
  ) {
    return "Default leverage cannot exceed the maximum leverage override.";
  }

  if (trading.leverageByCategory == null) return null;
  const classes = settingsRecord(trading.leverageByCategory);
  if (!classes) return "Asset-class leverage overrides must be an object.";
  for (const [category, value] of Object.entries(classes)) {
    if (!LEVERAGE_ASSET_CLASSES.includes(category as LeverageAssetClass)) {
      return `Unsupported leverage asset class: ${category}.`;
    }
    const overrides = settingsRecord(value);
    if (!overrides) return `${category} leverage overrides must be an object.`;
    for (const [field, label] of [["leverageDefault", "Default"], ["leverageMax", "Maximum"]] as const) {
      const override = overrides[field];
      if (override == null) continue;
      if (typeof override !== "number" || !Number.isFinite(override) || override < 1 || override > 500) {
        return `${category} ${label.toLowerCase()} leverage must be between 1x and 500x.`;
      }
    }
    if (
      typeof overrides.leverageDefault === "number" &&
      typeof overrides.leverageMax === "number" &&
      overrides.leverageDefault > overrides.leverageMax
    ) {
      return `${category} default leverage cannot exceed its maximum leverage override.`;
    }
  }
  return null;
}

/** Fully resolved settings (all fields guaranteed non-null). */
export interface ResolvedSettings {
  trading: {
    enabled: boolean;
    allowedCategories: string[];
    maxOrderLots: number;
    marginWarningPercent: number;
    leverageDefault: number | null;
    leverageMax: number | null;
    leverageByCategory: Partial<Record<LeverageAssetClass, TradingLeverageOverride>>;
  };
  deposits: {
    uiEnabled: boolean;
    allowedMethods: string[];
    walletAddresses: WalletAddressEntry[];
  };
  withdrawals: {
    requireKyc: boolean;
    dailyLimit: number | null;
    monthlyLimit: number | null;
  };
  pnl: {
    spreadMarkupPips: number;
    commissionPerLotOverride: number | null;
    pnlAdjustmentPercent: number;
  };
  balance: {
    demoStartingBalance: number;
    maxCreditBonus: number;
  };
  referrals: {
    enabled: boolean;
    referrerReward: number;
    referredReward: number;
  };
  /** The group name if resolved from a group (for UI display). */
  groupName: string | null;
  /** The group color if resolved from a group. */
  groupColor: string | null;
}

// ─── Global defaults ─────────────────────────────────────────────────────────

function getGlobalDefaults(): ResolvedSettings {
  return {
    trading: {
      enabled: true,
      allowedCategories: ["FOREX", "CRYPTO", "COMMODITY", "INDEX", "STOCK"],
      maxOrderLots: Number(process.env.MAX_POSITION_LOTS ?? 100),
      marginWarningPercent: 125,
      leverageDefault: null,
      leverageMax: null,
      leverageByCategory: {},
    },
    deposits: {
      uiEnabled: (process.env.DEPOSIT_UI_ENABLED ?? "true").toLowerCase() !== "false",
      // Derive from PAYMENT_METHODS_DISABLED so the admin UI, client wallet
      // selector, and API enforcement all agree on which methods are available.
      allowedMethods: PAYMENT_METHODS.filter((m) => !disabledPaymentMethods().has(m)),
      walletAddresses: parseEnvWalletAddresses(),
    },
    withdrawals: {
      requireKyc: (process.env.ALLOW_UNVERIFIED_WITHDRAWALS ?? "false").toLowerCase() !== "true"
        ? true
        : false,
      dailyLimit: null,
      monthlyLimit: null,
    },
    pnl: {
      spreadMarkupPips: 0,
      commissionPerLotOverride: null,
      pnlAdjustmentPercent: 0,
    },
    balance: {
      // Demo auto-credit for new accounts. 0 (or unset) preserves the legacy
      // behavior: new accounts start empty and are funded via deposits.
      demoStartingBalance: (() => {
        const value = Number(process.env.DEMO_STARTING_BALANCE ?? 0);
        return Number.isFinite(value) && value > 0 ? value : 0;
      })(),
      maxCreditBonus: 5000,
    },
    referrals: {
      enabled: true,
      referrerReward: 25,
      referredReward: 10,
    },
    groupName: null,
    groupColor: null,
  };
}

// ─── Merge logic ─────────────────────────────────────────────────────────────

/** Deep-merge a partial config layer onto a resolved baseline. */
function mergeLeverageByCategory(
  base: Partial<Record<LeverageAssetClass, TradingLeverageOverride>>,
  layer: Partial<Record<LeverageAssetClass, TradingLeverageOverride>> | undefined,
): Partial<Record<LeverageAssetClass, TradingLeverageOverride>> {
  const merged = { ...base };
  for (const category of LEVERAGE_ASSET_CLASSES) {
    const overrides = layer?.[category];
    if (overrides) merged[category] = { ...base[category], ...overrides };
  }
  return merged;
}

function applyLayer(base: ResolvedSettings, layer: UserSettingsConfig | null): ResolvedSettings {
  if (!layer) return base;
  return {
    trading: {
      enabled: layer.trading?.enabled ?? base.trading.enabled,
      allowedCategories: layer.trading?.allowedCategories ?? base.trading.allowedCategories,
      maxOrderLots: layer.trading?.maxOrderLots ?? base.trading.maxOrderLots,
      marginWarningPercent: layer.trading?.marginWarningPercent ?? base.trading.marginWarningPercent,
      leverageDefault: layer.trading?.leverageDefault ?? base.trading.leverageDefault,
      leverageMax: layer.trading?.leverageMax ?? base.trading.leverageMax,
      leverageByCategory: mergeLeverageByCategory(
        base.trading.leverageByCategory,
        layer.trading?.leverageByCategory,
      ),
    },
    deposits: {
      uiEnabled: layer.deposits?.uiEnabled ?? base.deposits.uiEnabled,
      allowedMethods: layer.deposits?.allowedMethods ?? base.deposits.allowedMethods,
      // First non-empty list wins; an empty array means "not set" so cleared
      // lists inherit from the layer below (user → group → env default).
      walletAddresses:
        layer.deposits?.walletAddresses && layer.deposits.walletAddresses.length > 0
          ? layer.deposits.walletAddresses
          : base.deposits.walletAddresses,
    },
    withdrawals: {
      requireKyc: layer.withdrawals?.requireKyc ?? base.withdrawals.requireKyc,
      dailyLimit: layer.withdrawals?.dailyLimit ?? base.withdrawals.dailyLimit,
      monthlyLimit: layer.withdrawals?.monthlyLimit ?? base.withdrawals.monthlyLimit,
    },
    pnl: {
      spreadMarkupPips: layer.pnl?.spreadMarkupPips ?? base.pnl.spreadMarkupPips,
      commissionPerLotOverride: layer.pnl?.commissionPerLotOverride ?? base.pnl.commissionPerLotOverride,
      pnlAdjustmentPercent: layer.pnl?.pnlAdjustmentPercent ?? base.pnl.pnlAdjustmentPercent,
    },
    balance: {
      demoStartingBalance: layer.balance?.demoStartingBalance ?? base.balance.demoStartingBalance,
      maxCreditBonus: layer.balance?.maxCreditBonus ?? base.balance.maxCreditBonus,
    },
    referrals: {
      enabled: layer.referrals?.enabled ?? base.referrals.enabled,
      referrerReward: layer.referrals?.referrerReward ?? base.referrals.referrerReward,
      referredReward: layer.referrals?.referredReward ?? base.referrals.referredReward,
    },
    groupName: base.groupName,
    groupColor: base.groupColor,
  };
}

// ─── Public API ──────────────────────────────────────────────────────────────

/** Per-request cache to avoid repeated DB lookups within a single tick. */
const cache = new Map<string, { settings: ResolvedSettings; ts: number }>();
const CACHE_TTL_MS = 5_000;
const CACHE_MAX_SIZE = 500;

/** Periodic sweep to evict stale entries and prevent unbounded memory growth. */
function sweepCache() {
  const now = Date.now();
  for (const [key, entry] of cache) {
    if (now - entry.ts > CACHE_TTL_MS * 2) cache.delete(key);
  }
  // Hard cap: if still too large, drop the oldest entries.
  if (cache.size > CACHE_MAX_SIZE) {
    const sorted = Array.from(cache.entries()).sort((a, b) => a[1].ts - b[1].ts);
    for (let i = 0; i < sorted.length - CACHE_MAX_SIZE; i++) {
      cache.delete(sorted[i][0]);
    }
  }
}
let sweepCounter = 0;

/**
 * Resolve the effective settings for a user by merging:
 * global defaults → group settings → per-user profile settings.
 *
 * Results are cached for 5 seconds per user to avoid hammering the DB during
 * rapid market ticks (every position mark calls this).
 */
export async function resolveUserSettings(userId: string): Promise<ResolvedSettings> {
  const cached = cache.get(userId);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.settings;
  }

  // Periodic sweep to prevent unbounded growth (every 50 lookups).
  if (++sweepCounter >= 50) { sweepCounter = 0; sweepCache(); }

  // Load the user's profile + primary group + brand family in one query.
  const profile = await prisma.userProfile.findUnique({
    where: { userId },
    include: {
      group: { select: { name: true, color: true, settings: true } },
      user: { select: { brandDomain: true } },
    },
  });

  // Also check group memberships if no profile or profile.groupId is null.
  let groupSettings: UserSettingsConfig | null = null;
  let groupName: string | null = null;
  let groupColor: string | null = null;

  if (profile?.group) {
    groupSettings = profile.group.settings as UserSettingsConfig;
    groupName = profile.group.name;
    groupColor = profile.group.color;
  } else {
    // Fallback: check memberships for the first group with settings.
    const membership = await prisma.userGroupMembership.findFirst({
      where: { userId },
      include: { group: { select: { name: true, color: true, settings: true } } },
      orderBy: { assignedAt: "desc" },
    });
    if (membership?.group) {
      groupSettings = membership.group.settings as UserSettingsConfig;
      groupName = membership.group.name;
      groupColor = membership.group.color;
    }
  }

  const profileSettings = (profile?.settings as UserSettingsConfig) ?? null;

  // Brand layer — users signed up under a mirror family (User.brandDomain)
  // get that brand's deposit wallets instead of the global list, so each
  // storefront's customers pay into that brand's addresses. Group and
  // per-user admin overrides still win over the brand layer.
  // The profile query above already includes brandDomain; only users with no
  // profile row at all need the separate user lookup (a null brandDomain from
  // the include must NOT trigger it — that re-queried every 5s per user).
  const brandDomain = profile
    ? profile.user.brandDomain
    : ((await prisma.user.findUnique({ where: { id: userId }, select: { brandDomain: true } }))?.brandDomain ?? null);
  const brandWallets = brandProfileForDomain(brandDomain).depositWallets;
  const brandLayer = brandWallets
    ? ({ deposits: { walletAddresses: parseEnvWalletAddresses(brandWallets) } } as UserSettingsConfig)
    : null;

  // Merge: global → brand → group → profile
  let resolved = getGlobalDefaults();
  resolved.groupName = groupName;
  resolved.groupColor = groupColor;
  resolved = applyLayer(resolved, brandLayer);
  resolved = applyLayer(resolved, groupSettings);
  resolved = applyLayer(resolved, profileSettings);

  cache.set(userId, { settings: resolved, ts: Date.now() });
  return resolved;
}

/** Clear the cache for a specific user (call after admin updates their settings). */
export function invalidateUserSettings(userId: string): void {
  cache.delete(userId);
}

/** Clear the entire cache (call after bulk group changes). */
export function invalidateAllSettings(): void {
  cache.clear();
}

/**
 * Whether a payment method is available to this user. Enforces the SAME
 * resolution the UI renders from (env defaults → group → per-user profile), so
 * an admin override in the console changes API behavior too — not just the
 * selector the customer sees. Case-insensitive to tolerate hand-edited group
 * settings JSON.
 */
export async function isPaymentMethodAllowed(userId: string, method: string): Promise<boolean> {
  const settings = await resolveUserSettings(userId);
  const needle = method.trim().toUpperCase();
  return settings.deposits.allowedMethods.some((allowed) => allowed.trim().toUpperCase() === needle);
}
