import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, requireAdmin } from "@/server/admin";
import { EtfInvestmentError, createEtfProduct, getAdminEtfProducts } from "@/server/etfInvestments";
import { Prisma } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const usd = z.string().regex(/^\d+(?:\.\d{1,8})?$/);
const productSchema = z.object({
  code: z.string().trim().min(2).max(16),
  name: z.string().trim().min(2).max(120),
  description: z.string().max(2000).nullable().optional(),
  available: z.boolean(),
  minInvestmentUsd: usd,
  maxInvestmentUsd: usd,
  capacityUsd: usd.nullable().optional(),
  startingPriceUsd: usd,
  dailyPriceGrowthPercent: usd,
  lockPeriodDays: z.number().int().min(0).max(3650),
});

export async function GET() {
  try {
    await requireAdmin("ETF_MANAGE");
    return NextResponse.json(await getAdminEtfProducts());
  } catch (error) {
    const status = error instanceof AdminError ? error.status : 500;
    if (status === 500) console.error("Admin ETF products load failed:", error);
    return NextResponse.json({ error: status === 500 ? "Unable to load ETF products." : (error as Error).message }, { status });
  }
}

export async function POST(request: Request) {
  try {
    const actorId = await requireAdmin("ETF_MANAGE");
    const parsed = productSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ETF product.", details: parsed.error.flatten() }, { status: 400 });
    }
    const product = await createEtfProduct(actorId, {
      ...parsed.data,
      description: parsed.data.description ?? null,
      capacityUsd: parsed.data.capacityUsd ?? null,
    });
    return NextResponse.json({ id: product.id }, { status: 201 });
  } catch (error) {
    if (error instanceof AdminError || error instanceof EtfInvestmentError) {
      return NextResponse.json({ error: error.message, ...(error instanceof EtfInvestmentError ? { code: error.code } : {}) }, { status: error.status });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "An ETF product with this code already exists.", code: "ETF_CODE_EXISTS" }, { status: 409 });
    }
    console.error("Admin ETF product creation failed:", error);
    return NextResponse.json({ error: "Unable to create ETF product." }, { status: 500 });
  }
}
