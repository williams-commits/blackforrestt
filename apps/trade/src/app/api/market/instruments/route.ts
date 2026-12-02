import { NextResponse } from "next/server";
import { listInstrumentViews } from "@/server/instruments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public market catalog used by landing widgets and market displays. */
export async function GET() {
  const instruments = await listInstrumentViews();
  return NextResponse.json({ instruments });
}
