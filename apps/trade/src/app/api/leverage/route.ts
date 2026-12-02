import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma, resolveUserId } from "@/server/db";
import {
  applyUserLeverageOverrides,
  LeverageSettingsError,
  resolveEffectiveLeverage,
} from "@/server/leverage";
import { hub } from "@/server/engine/hub";
import { resolveUserSettings } from "@/server/userSettings";
import {
  configuredMaxPositionLots,
  configuredMinimumTradeEntryAmount,
  effectiveLotSizeLimits,
  loadTradingRiskPolicy,
} from "@/server/riskPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authenticatedUserId(): Promise<string | null> {
  const session = await auth();
  try {
    return await resolveUserId(session?.user?.id);
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const symbol = new URL(request.url).searchParams.get("symbol")?.trim().toUpperCase();
    if (!symbol) return NextResponse.json({ error: "Instrument symbol is required." }, { status: 400 });
    const [classEffective, instrument, userSettings, riskPolicy] = await Promise.all([
      resolveEffectiveLeverage(symbol),
      prisma.instrument.findUnique({ where: { symbol }, select: { category: true } }),
      resolveUserSettings(userId),
      loadTradingRiskPolicy(),
    ]);
    if (!instrument) return NextResponse.json({ error: "Instrument not found." }, { status: 404 });
    const effective = applyUserLeverageOverrides(classEffective, userSettings.trading, instrument.category);
    const quoteToAccountRate = hub.quoteToAccountRate(symbol);
    const conversionAvailable = quoteToAccountRate != null && Number.isFinite(quoteToAccountRate) && quoteToAccountRate > 0;
    const lots = effectiveLotSizeLimits(
      riskPolicy.lotLimits[instrument.category],
      userSettings.trading.maxOrderLots,
      riskPolicy.maxOrderLots,
      configuredMaxPositionLots(),
    );
    return NextResponse.json({
      symbol,
      category: instrument.category,
      enabled: effective.enabled,
      default: effective.default?.toNumber() ?? null,
      maximum: effective.maximum?.toNumber() ?? null,
      contractSize: effective.contractSize?.toNumber() ?? null,
      quoteToAccountRate,
      conversionAvailable,
      minimumTradeEntryAmount: configuredMinimumTradeEntryAmount(),
      lots,
    });
  } catch (error) {
    if (error instanceof LeverageSettingsError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Leverage settings load failed:", error);
    return NextResponse.json({ error: "Unable to load leverage settings." }, { status: 500 });
  }
}
