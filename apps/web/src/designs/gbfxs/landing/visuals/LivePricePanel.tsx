"use client";

import { useState } from "react";
import { useInstruments } from "@/components/landing/useInstruments";
import { Sparkline } from "./Sparkline";
import type { InstrumentView } from "@/lib/types";
import { MarketDataStatusBadge } from "@/components/landing/MarketDataStatusBadge";
import { hasUsableMarketPrice, isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { MarketAssetLink } from "@/components/landing/MarketAssetLink";
import { fmtPrice } from "@/lib/format";

/**
 * Hero right-hand module: the desk's live quote panel in a hairline frame —
 * real data from the same /api/instruments feed every island uses. The
 * selected symbol shows a large last price with bid/ask/spread and a
 * direction sparkline; a row of switchable instruments makes it interactive.
 * No mock data.
 */
export function LivePricePanel({
  initial,
  labels,
}: {
  initial: InstrumentView[];
  labels: { bid: string; ask: string; spread: string; trade: string };
}) {
  const instruments = useInstruments(initial, 2_000);
  const [selected, setSelected] = useState<string | null>(null);

  const bySymbol = new Map(instruments.map((instrument) => [instrument.symbol, instrument]));
  const tabs = instruments.slice(0, 4);
  const requestedInstrument = bySymbol.get(selected ?? "");
  const activeInstrument =
    (requestedInstrument && !isMarketDataUnavailable(requestedInstrument.marketData.data_status)
      ? requestedInstrument
      : tabs.find((instrument) => !isMarketDataUnavailable(instrument.marketData.data_status))) ??
    requestedInstrument ??
    tabs[0];

  if (!activeInstrument) return null;

  const hasPrice = hasUsableMarketPrice(activeInstrument.marketData);
  const changePct = activeInstrument.changePct;
  const hasChange = hasPrice && changePct != null;
  const up = hasChange && changePct >= 0;
  const spread = hasPrice ? activeInstrument.ask - activeInstrument.bid : 0;

  return (
    <div className="ag-frame w-full max-w-md p-6 sm:p-7" role="group" aria-label={`Market data — ${activeInstrument.symbol}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5" aria-live="polite">
          <MarketDataStatusBadge record={activeInstrument.marketData} />
        </div>
        <nav className="flex gap-1" aria-label={activeInstrument.symbol}>
          {tabs.map((tab) => (
            <button
              key={tab.symbol}
              type="button"
              disabled={isMarketDataUnavailable(tab.marketData.data_status)}
              title={isMarketDataUnavailable(tab.marketData.data_status) ? "Market data unavailable" : undefined}
              onClick={() => setSelected(tab.symbol)}
              aria-pressed={tab.symbol === activeInstrument.symbol}
              className={`rounded-md px-2.5 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                tab.symbol === activeInstrument.symbol
                  ? "bg-[#0ecb81]/15 text-[#0ecb81]"
                  : "text-[#75757b] hover:text-[#a9a9ae]"
              } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-[#75757b]`}
            >
              {tab.symbol}
            </button>
          ))}
        </nav>
      </div>

      <div className="mt-7 flex items-end justify-between gap-4">
        <div>
          <div className="font-mono text-[2.6rem] font-bold leading-none tracking-[-0.02em] tnum text-[#f1f3ef]">
            {hasPrice ? fmtPrice(activeInstrument.mid, activeInstrument.digits) : "—"}
          </div>
          <div className={`mt-3 text-sm font-semibold tnum ${hasChange ? (up ? "ag-up" : "ag-down") : "text-[#75757b]"}`}>
            {hasChange ? `${up ? "▲" : "▼"} ${Math.abs(changePct).toFixed(2)}%` : "—"}
          </div>
        </div>
        {hasChange ? <Sparkline symbol={activeInstrument.symbol} changePct={changePct} width={128} height={52} /> : null}
      </div>

      <dl className="mt-7 grid grid-cols-4 divide-x divide-white/10 border-t border-white/10 pt-5">
        <div className="pr-3">
          <dt className="text-[10px] uppercase tracking-widest text-[#75757b]">{labels.bid}</dt>
          <dd className="mt-1 font-mono text-sm tnum text-[#a9a9ae]">{hasPrice ? fmtPrice(activeInstrument.bid, activeInstrument.digits) : "—"}</dd>
        </div>
        <div className="px-3">
          <dt className="text-[10px] uppercase tracking-widest text-[#75757b]">{labels.ask}</dt>
          <dd className="mt-1 font-mono text-sm tnum text-[#a9a9ae]">{hasPrice ? fmtPrice(activeInstrument.ask, activeInstrument.digits) : "—"}</dd>
        </div>
        <div className="px-3">
          <dt className="text-[10px] uppercase tracking-widest text-[#75757b]">{labels.spread}</dt>
          <dd className="mt-1 font-mono text-sm tnum text-[#f0b90b]">{hasPrice ? fmtPrice(spread, activeInstrument.digits) : "—"}</dd>
        </div>
        <div className="flex items-center justify-end pl-3">
          <MarketAssetLink
            href={`/trade/${activeInstrument.symbol}`}
            unavailable={isMarketDataUnavailable(activeInstrument.marketData.data_status)}
            className="ag-btn ag-btn-primary min-h-0! px-4 py-2.5 text-[13px]"
          >
            {labels.trade}
          </MarketAssetLink>
        </div>
      </dl>
    </div>
  );
}
