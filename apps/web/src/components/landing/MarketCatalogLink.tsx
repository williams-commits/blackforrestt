"use client";

import type { ReactNode } from "react";
import { useInstruments } from "./useInstruments";
import type { InstrumentView } from "@/lib/types";
import { isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { MarketAssetLink } from "./MarketAssetLink";

export function MarketCatalogLink({
  initial,
  children,
  className,
}: {
  initial: InstrumentView[];
  children: ReactNode;
  className: string;
}) {
  const instruments = useInstruments(initial);
  const instrument =
    instruments.find((item) => !isMarketDataUnavailable(item.marketData.data_status)) ??
    instruments[0];

  return instrument ? (
    <MarketAssetLink
      href={`/trade/${encodeURIComponent(instrument.symbol)}`}
      unavailable={isMarketDataUnavailable(instrument.marketData.data_status)}
      className={className}
    >
      {children}
    </MarketAssetLink>
  ) : null;
}

export function MarketCatalogSymbol({
  initial,
  fallback = "MARKET",
}: {
  initial: InstrumentView[];
  fallback?: string;
}) {
  const instruments = useInstruments(initial);
  return <>{instruments[0]?.symbol ?? fallback}</>;
}
