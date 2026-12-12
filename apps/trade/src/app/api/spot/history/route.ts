import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma, resolveUserId } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().cuid().optional(),
});

export async function GET(request: Request) {
  const session = await auth();
  let userId: string;
  try {
    userId = await resolveUserId(session?.user?.id);
  } catch {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const search = new URL(request.url).searchParams;
  const parsed = QuerySchema.safeParse({
    limit: search.get("limit") ?? undefined,
    cursor: search.get("cursor") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid spot history query." }, { status: 400 });
  }

  const { limit, cursor } = parsed.data;
  try {
    const trades = await prisma.spotTrade.findMany({
      where: { userId },
      include: { instrument: { select: { name: true, category: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasMore = trades.length > limit;
    const page = hasMore ? trades.slice(0, limit) : trades;

    return NextResponse.json({
      trades: page.map((trade) => ({
        id: trade.id,
        symbol: trade.symbol,
        name: trade.instrument.name,
        category: trade.instrument.category,
        side: trade.side,
        quantity: trade.quantity.toFixed(8),
        unitPriceUsd: trade.unitPrice.toFixed(8),
        grossAmountUsd: trade.grossAmountUsd.toFixed(8),
        feeUsd: trade.feeUsd.toFixed(8),
        cashAmountUsd: trade.cashAmountUsd.toFixed(8),
        quoteAt: trade.quoteAt.toISOString(),
        createdAt: trade.createdAt.toISOString(),
      })),
      nextCursor: hasMore ? page.at(-1)?.id ?? null : null,
    });
  } catch (error) {
    console.error("Spot trade history load failed:", error);
    return NextResponse.json({ error: "Unable to load spot trade history." }, { status: 500 });
  }
}
