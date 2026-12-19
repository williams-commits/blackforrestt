import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, requireAdmin } from "@/server/admin";
import { prisma } from "@/server/db";
import { adminEnrollUserInEtf, EtfInvestmentError } from "@/server/etfInvestments";
import { hub } from "@/server/engine/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const enrollmentSchema = z.object({
  userId: z.string().min(1),
  principalUsd: z.string().regex(/^\d+(?:\.\d{1,8})?$/),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{8,100}$/),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actorId = await requireAdmin("ETF_ENROLL");
    const { id: productId } = await params;
    const parsed = enrollmentSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ETF enrollment.", details: parsed.error.flatten() }, { status: 400 });
    }
    const user = await prisma.user.findUnique({ where: { id: parsed.data.userId }, select: { id: true } });
    if (!user) return NextResponse.json({ error: "Customer not found.", code: "USER_NOT_FOUND" }, { status: 404 });

    const result = await adminEnrollUserInEtf({
      actorId,
      userId: user.id,
      productId,
      principalUsd: parsed.data.principalUsd,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    try {
      await hub.publishAccountMetrics(user.id);
    } catch (error) {
      console.error(`Unable to publish admin ETF enrollment balance for user ${user.id}:`, error);
    }
    return NextResponse.json({
      enrollmentId: result.enrollment.id,
      availableUsd: result.availableUsd,
      replayed: result.replayed,
    }, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof AdminError || error instanceof EtfInvestmentError) {
      return NextResponse.json({ error: error.message, ...(error instanceof EtfInvestmentError ? { code: error.code } : {}) }, { status: error.status });
    }
    console.error("Admin ETF enrollment failed:", error);
    return NextResponse.json({ error: "Unable to enroll customer in ETF." }, { status: 500 });
  }
}
