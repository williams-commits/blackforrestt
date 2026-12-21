import { redirect } from "next/navigation";
import { listInstrumentViews } from "@/server/instruments";
import { getDefaultTradeHref } from "@/lib/tradeDestination";

export const dynamic = "force-dynamic";

export default async function DefaultTradePage({
  searchParams,
}: {
  searchParams: Promise<{ panel?: string | string[] }>;
}) {
  const instruments = await listInstrumentViews();
  const { panel } = await searchParams;
  const destination = getDefaultTradeHref(instruments);
  redirect(panel === "trade" ? `${destination}?panel=trade` : destination);
}
