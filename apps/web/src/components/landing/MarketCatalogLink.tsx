"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useInstruments } from "./useInstruments";
import type { InstrumentView } from "@/lib/types";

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
  const symbol = instruments[0]?.symbol;

  return symbol ? (
    <Link href={`/trade/${encodeURIComponent(symbol)}`} className={className}>
      {children}
    </Link>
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
