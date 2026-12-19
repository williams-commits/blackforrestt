import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, requireAdmin } from "@/server/admin";
import { getAdminEtfHoldings } from "@/server/etfInvestments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().trim().max(120).optional(),
  cursor: z.string().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export async function GET(request: Request) {
  try {
    await requireAdmin("ETF_MANAGE");
    const url = new URL(request.url);
    const parsed = Query.safeParse({
      q: url.searchParams.get("q") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ETF holdings query." }, { status: 400 });
    }

    return NextResponse.json(await getAdminEtfHoldings({
      query: parsed.data.q || undefined,
      cursor: parsed.data.cursor,
      limit: parsed.data.limit,
    }));
  } catch (error) {
    if (error instanceof AdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Admin ETF holdings load failed:", error);
    return NextResponse.json({ error: "Unable to load ETF holdings." }, { status: 500 });
  }
}
