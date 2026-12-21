import { notFound, redirect } from "next/navigation";
import { resolveUserId } from "@/server/db";
import { listInstrumentViews } from "@/server/instruments";
import { Dashboard } from "@/components/trade/Dashboard";
import type { InstrumentView } from "@/lib/types";
import { getMarketDataMode } from "@/server/engine/marketDataMode";
import { resolveUserSettings } from "@/server/userSettings";
import { getTradeSymbolRedirect } from "@/lib/tradeSymbolRedirects";

export const dynamic = "force-dynamic";

import type { Metadata } from "next";

export async function generateMetadata({ params }: { params: Promise<{ symbol: string }> }): Promise<Metadata> {
  const { symbol } = await params;
  return {
    title: `${symbol.toUpperCase()} Chart`,
    description: `Live ${symbol.toUpperCase()} trading chart with real-time prices, technical indicators and order execution.`,
    robots: { index: false, follow: false },
  };
}


interface PageProps {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<{ panel?: string | string[] }>;
}

export default async function TradePage({ params, searchParams }: PageProps) {
  const [{ symbol: symbolParam }, { panel }] = await Promise.all([params, searchParams]);
  const redirectedSymbol = getTradeSymbolRedirect(symbolParam);
  if (redirectedSymbol) {
    redirect(`/trade/${redirectedSymbol}${panel === "trade" ? "?panel=trade" : ""}`);
  }
  const instruments: InstrumentView[] = await listInstrumentViews();

  const instrument = instruments.find((i) => i.symbol.toUpperCase() === symbolParam.toUpperCase());
  if (!instrument) notFound();

  // Resolve per-user settings (trading enabled, deposit UI, payment methods).
  const session = await import("@/auth").then((m) => m.auth());
  if (!session?.user?.id) redirect("/login");
  const userId = await resolveUserId(session?.user?.id);
  const settings = await resolveUserSettings(userId);

  return (
    <Dashboard
      instrument={instrument}
      instruments={instruments}
      marketDataMode={getMarketDataMode()}
      depositUiEnabled={settings.deposits.uiEnabled}
      disabledPaymentMethods={["CARD", "BANK_TRANSFER", "CRYPTO"].filter(
        (m) => !settings.deposits.allowedMethods.includes(m),
      )}
      walletAddresses={settings.deposits.walletAddresses}
      marginWarningPercent={settings.trading.marginWarningPercent}
      openTradePanel={panel === "trade"}
    />
  );
}
