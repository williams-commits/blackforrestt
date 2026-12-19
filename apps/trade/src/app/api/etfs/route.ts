import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { resolveUserId } from "@/server/db";
import { consumeRateLimit, RateLimitedError } from "@/server/security/rateLimit";
import { enterEtf, EtfInvestmentError, getEtfPortfolio } from "@/server/etfInvestments";
import { hub } from "@/server/engine/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const enrollmentSchema = z.object({
  productId: z.string().min(1),
  principalUsd: z.string().regex(/^\d+(?:\.\d{1,8})?$/),
});

async function authenticatedUserId() {
  const session = await auth();
  try {
    return await resolveUserId(session?.user?.id);
  } catch {
    return null;
  }
}

function idempotencyKey(request: Request) {
  const key = request.headers.get("idempotency-key")?.trim();
  return key && key.length >= 8 && key.length <= 100 ? key : null;
}

export async function GET() {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  try {
    return NextResponse.json(await getEtfPortfolio(userId));
  } catch (error) {
    console.error("ETF portfolio load failed:", error);
    return NextResponse.json({ error: "Unable to load ETF investments." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const parsed = enrollmentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid ETF enrollment.", details: parsed.error.flatten() }, { status: 400 });
  }
  const key = idempotencyKey(request);
  if (!key) return NextResponse.json({ error: "A valid Idempotency-Key header is required." }, { status: 400 });

  try {
    await consumeRateLimit({ scope: "etf-enrollments", identifier: userId, limit: 10, windowSeconds: 60 });
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return NextResponse.json(
        { error: error.message, code: "RATE_LIMITED" },
        { status: 429, headers: { "Retry-After": String(error.retryAfterSeconds) } },
      );
    }
    console.error("ETF enrollment rate-limit check failed:", error);
    return NextResponse.json(
      { error: "ETF enrollment is unavailable because request protection could not be verified.", code: "REQUEST_NOT_SUBMITTED" },
      { status: 503 },
    );
  }

  try {
    const result = await enterEtf({ userId, ...parsed.data, idempotencyKey: key });
    try {
      await hub.publishAccountMetrics(userId);
    } catch (error) {
      console.error(`Unable to publish ETF enrollment balance for user ${userId}:`, error);
    }
    return NextResponse.json({
      ...(await getEtfPortfolio(userId)),
      enrollmentId: result.enrollment.id,
      replayed: result.replayed,
    }, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof EtfInvestmentError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("ETF enrollment failed:", error);
    return NextResponse.json(
      { error: "ETF enrollment status could not be confirmed. Retry with the same Idempotency-Key." },
      { status: 500 },
    );
  }
}
