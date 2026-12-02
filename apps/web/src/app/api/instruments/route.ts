import { NextResponse } from "next/server";
import { hub } from "@/server/engine/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/instruments — return the admin-selected market catalog. */
export async function GET() {
  if (!hub.isReady()) {
    return NextResponse.json({ error: "Market data is still starting. Retry shortly." }, { status: 503 });
  }
  const instruments = hub.listMarketInstruments().map((s) => hub.instrumentView(s));
  return NextResponse.json({ instruments });
}
