import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { resolveUserId } from "@/server/db";
import { consumeRateLimit, RateLimitedError } from "@/server/security/rateLimit";
import { closeEtfEnrollment, EtfInvestmentError } from "@/server/etfInvestments";
import { hub } from "@/server/engine/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authenticatedUserId() {
  const session = await auth();
  try {
    return await resolveUserId(session?.user?.id);
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await authenticatedUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { id: enrollmentId } = await params;
  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 100) {
    return NextResponse.json({ error: "A valid Idempotency-Key header is required." }, { status: 400 });
  }

  try {
    await consumeRateLimit({ scope: "etf-closes", identifier: userId, limit: 10, windowSeconds: 60 });
  } catch (error) {
    if (error instanceof RateLimitedError) {
      return NextResponse.json(
        { error: error.message, code: "RATE_LIMITED" },
        { status: 429, headers: { "Retry-After": String(error.retryAfterSeconds) } },
      );
    }
    console.error("ETF close rate-limit check failed:", error);
    return NextResponse.json(
      { error: "ETF close is unavailable because request protection could not be verified.", code: "REQUEST_NOT_SUBMITTED" },
      { status: 503 },
    );
  }

  try {
    const result = await closeEtfEnrollment({ userId, enrollmentId, idempotencyKey });
    try {
      await hub.publishAccountMetrics(userId);
    } catch (error) {
      console.error(`Unable to publish ETF close balance for user ${userId}:`, error);
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof EtfInvestmentError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("ETF close failed:", error);
    return NextResponse.json(
      { error: "ETF close status could not be confirmed. Retry with the same Idempotency-Key." },
      { status: 500 },
    );
  }
}
