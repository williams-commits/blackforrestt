import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, requireAdmin } from "@/server/admin";
import { getAdminSpotHoldings } from "@/server/spotTrading";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().trim().max(120).optional(),
  category: z.enum(["STOCK", "CRYPTO"]).optional(),
  cursor: z.string().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export async function GET(request: Request) {
  try {
    await requireAdmin("USER_READ");
    const url = new URL(request.url);
    const parsed = Query.safeParse({
      q: url.searchParams.get("q") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid Spot holdings query." }, { status: 400 });
    }

    return NextResponse.json(await getAdminSpotHoldings({
      query: parsed.data.q || undefined,
      category: parsed.data.category,
      cursor: parsed.data.cursor,
      limit: parsed.data.limit,
    }));
  } catch (error) {
    if (error instanceof AdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Admin Spot holdings load failed:", error);
    return NextResponse.json({ error: "Unable to load Spot holdings." }, { status: 500 });
  }
}
