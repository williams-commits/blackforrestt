import { NextResponse } from "next/server";
import { AdminError, requireAdmin } from "@/server/admin";
import { prisma } from "@/server/db";
import {
  FEED_SYMBOL_MAP,
  MAX_FINNHUB_SUBSCRIPTIONS,
} from "@/server/engine/symbolMap";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin("INSTRUMENT_READ");
    const instruments = await prisma.instrument.findMany({ orderBy: [{ category: "asc" }, { symbol: "asc" }] });
    return NextResponse.json({
      finnhubSubscriptionLimit: MAX_FINNHUB_SUBSCRIPTIONS,
      instruments: instruments.map((item) => ({
        symbol: item.symbol,
        name: item.name,
        category: item.category,
        active: item.active,
        base: item.base,
        quote: item.quote,
        digits: item.digits,
        pipSize: item.pipSize.toFixed(8),
        pipValue: item.pipValue.toFixed(8),
        contractSize: item.contractSize.toFixed(4),
        marginPerLot: item.marginPerLot.toFixed(8),
        leverageEnabled: item.leverageEnabled,
        leverageDefault: item.leverageDefault?.toFixed(4) ?? null,
        leverageMax: item.leverageMax?.toFixed(4) ?? null,
        commissionPerLot: item.commissionPerLot.toFixed(8),
        swapLongPips: item.swapLongPips.toFixed(8),
        swapShortPips: item.swapShortPips.toFixed(8),
        feedSymbol: item.feedSymbol,
        finnhubFeedSymbol: FEED_SYMBOL_MAP[item.symbol]?.feedSymbol ?? null,
        finnhubSupported: Object.prototype.hasOwnProperty.call(FEED_SYMBOL_MAP, item.symbol),
        finnhubEnabled: item.finnhubEnabled,
        spotEnabled: item.spotEnabled,
        spotFeeBps: item.spotFeeBps.toFixed(4),
        updatedAt: item.updatedAt.toISOString(),
      })),
      mutationPolicy: "Instrument terms require a separate authorized reviewer. Spot approvals and the Finnhub feed allowlist are applied immediately by one authorized instrument manager and recorded in the audit chain.",
    });
  } catch (error) {
    const status = error instanceof AdminError ? error.status : 500;
    return NextResponse.json({ error: status === 500 ? "Unable to load instruments." : (error as Error).message }, { status });
  }
}
