import { redirect } from "next/navigation";
import { listInstrumentViews } from "@/server/instruments";
import { getDefaultTradeHref } from "@/lib/tradeDestination";

export const dynamic = "force-dynamic";

export default async function DefaultTradePage() {
  const instruments = await listInstrumentViews();
  redirect(getDefaultTradeHref(instruments));
}
