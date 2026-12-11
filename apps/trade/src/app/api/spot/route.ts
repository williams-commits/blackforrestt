import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { resolveUserId } from "@/server/db";
import { consumeRateLimit, RateLimitedError } from "@/server/security/rateLimit";
import { executeSpotTrade, getSpotPortfolio, SpotTradeError } from "@/server/spotTrading";
import { Prisma } from "@prisma/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SpotOrderSchema = z.object({
  side: z.enum(["BUY", "SELL"]),
  symbol: z.string().trim().min(2).max(32).transform((value) => value.toUpperCase()),
  quantity: z.string().regex(/^\d+(?:\.\d{1,8})?$/),
});

async function authenticatedUserId() {
  const session = await auth();
  try {
    return await resolveUserId(session?.user?.id);
  } catch {
    return null;
  }
}

export async function GET() {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    return NextResponse.json(await getSpotPortfolio(userId));
  } catch (error) {
    console.error("Spot portfolio load failed:", error);
    return NextResponse.json({ error: "Unable to load spot assets and holdings." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const parsed = SpotOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid spot order.", details: parsed.error.flatten() }, { status: 400 });
  }

  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey || idempotencyKey.length < 6 || idempotencyKey.length > 128) {
    return NextResponse.json({ error: "A valid Idempotency-Key header is required." }, { status: 400 });
  }

  try {
    await consumeRateLimit({ scope: "spot-orders", identifier: userId, limit: 30, windowSeconds: 60 });
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return NextResponse.json(
        { error: error.message, code: "RATE_LIMITED" },
        { status: 429, headers: { "Retry-After": String(error.retryAfterSeconds) } },
      );
    }
    console.error("Spot order rate-limit check failed:", error);
    return NextResponse.json(
      { error: "Spot order submission is unavailable because request protection could not be verified.", code: "ORDER_NOT_SUBMITTED" },
      { status: 503 },
    );
  }

  try {
    const result = await executeSpotTrade({
      userId,
      side: parsed.data.side,
      symbol: parsed.data.symbol,
      quantity: new Prisma.Decimal(parsed.data.quantity),
      idempotencyKey,
    });
    return NextResponse.json({
      trade: {
        id: result.trade.id,
        symbol: result.trade.symbol,
        side: result.trade.side,
        quantity: result.trade.quantity.toFixed(8),
        unitPriceUsd: result.trade.unitPrice.toFixed(8),
        grossAmountUsd: result.trade.grossAmountUsd.toFixed(8),
        feeUsd: result.trade.feeUsd.toFixed(8),
        cashAmountUsd: result.trade.cashAmountUsd.toFixed(8),
        createdAt: result.trade.createdAt.toISOString(),
      },
      quantityHeld: result.quantityHeld,
      availableUsd: result.availableUsd,
      metrics: result.metrics ?? null,
      replayed: result.replayed,
    }, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof SpotTradeError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("Spot order execution failed:", error);
    return NextResponse.json(
      { error: "Spot order status could not be confirmed. Retry the same order to check safely." },
      { status: 500 },
    );
  }
}
