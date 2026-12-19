import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, requireAdmin } from "@/server/admin";
import { EtfInvestmentError, updateEtfProduct } from "@/server/etfInvestments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const usd = z.string().regex(/^\d+(?:\.\d{1,8})?$/);
const productSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().max(2000).nullable(),
  available: z.boolean(),
  minInvestmentUsd: usd,
  maxInvestmentUsd: usd,
  capacityUsd: usd.nullable(),
  dailyPriceGrowthPercent: usd,
  lockPeriodDays: z.number().int().min(0).max(3650),
});

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actorId = await requireAdmin("ETF_MANAGE");
    const { id } = await params;
    const parsed = productSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ETF product.", details: parsed.error.flatten() }, { status: 400 });
    }
    await updateEtfProduct(actorId, id, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof AdminError || error instanceof EtfInvestmentError) {
      return NextResponse.json({ error: error.message, ...(error instanceof EtfInvestmentError ? { code: error.code } : {}) }, { status: error.status });
    }
    console.error("Admin ETF product update failed:", error);
    return NextResponse.json({ error: "Unable to update ETF product." }, { status: 500 });
  }
}
