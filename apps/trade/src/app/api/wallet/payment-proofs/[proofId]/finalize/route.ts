import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Customer payment-document finalization is no longer supported. */
export async function POST() {
  return NextResponse.json({ error: "Payment document uploads are no longer supported." }, { status: 410 });
}
