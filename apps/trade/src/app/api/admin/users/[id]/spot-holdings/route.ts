import { NextResponse } from "next/server";
import { AdminError, requireAdmin } from "@/server/admin";
import { prisma } from "@/server/db";
import { getSpotHoldings } from "@/server/spotTrading";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireAdmin("USER_READ");
    const { id } = await params;
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!user) return NextResponse.json({ error: "User not found." }, { status: 404 });

    return NextResponse.json({ holdings: await getSpotHoldings(id) });
  } catch (error) {
    if (error instanceof AdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("User spot holdings load failed:", error);
    return NextResponse.json({ error: "Unable to load user spot holdings." }, { status: 500 });
  }
}
