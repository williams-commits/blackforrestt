"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { InstrumentLogo } from "@/components/landing/InstrumentLogo";
import { Sparkline } from "../visuals/Sparkline";
import { useInstruments } from "@/components/landing/useInstruments";
import type { MoversContent } from "@/content/contracts";
import type { InstrumentView } from "@/lib/types";
import { MarketDataStatusBadge } from "@/components/landing/MarketDataStatusBadge";
import { hasUsableMarketPrice, isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { MarketAssetLink } from "@/components/landing/MarketAssetLink";
import { fmtPrice } from "@/lib/format";

/**
 * Movers — the discovery strip: the feed's biggest 24h moves as horizontal
 * "blotter" cards, each carrying a large performance numeral, the live last
 * price and a direction sparkline. Real data, ranked by |change|, no
 * fabricated trader profiles.
 */
export function MoversSection({
  initial,
  content,
}: {
  initial: InstrumentView[];
  content: MoversContent;
}) {
  const instruments = useInstruments(initial, 4_000);

  const movers = useMemo(
    () =>
      [...instruments]
        .sort((a, b) => Math.abs(b.changePct ?? 0) - Math.abs(a.changePct ?? 0))
        .slice(0, 8),
    [instruments],
  );

  return (
    <section id="movers" className="ag-section scroll-mt-24 bg-[#0d0d0f]">
      <div className="ag-container">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <span className="ag-eyebrow">{content.eyebrow}</span>
            <h2 className="ag-h2 mt-4 text-balance">{content.title}</h2>
            <p className="ag-sub mt-4">{content.subtitle}</p>
          </div>
          <Link href="/tools/informers" className="ag-btn ag-btn-ghost">
            {content.ctaLabel} <ArrowRight size={15} strokeWidth={2} aria-hidden />
          </Link>
        </div>

        <div className="mt-14 lg:max-w-5xl lg:mx-auto grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {movers.map((instrument) => {
            const hasPrice = hasUsableMarketPrice(instrument.marketData);
            const unavailable = isMarketDataUnavailable(instrument.marketData.data_status);
            const changePct = instrument.changePct;
            const hasChange = hasPrice && changePct != null;
            const up = hasChange && changePct >= 0;
            return (
              <MarketAssetLink
                key={instrument.symbol}
                href={`/trade/${instrument.symbol}`}
                unavailable={unavailable}
                className={`ag-bento-cell group flex h-full flex-col p-6 ${
                  unavailable ? "" : "hover:border-white/20"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <InstrumentLogo
                      symbol={instrument.symbol}
                      base={instrument.base}
                      quote={instrument.quote}
                      category={instrument.category}
                      className="h-10 shrink-0"
                    />
                    <div>
                      <div className="font-mono text-xs font-extrabold text-[#f1f3ef]">{instrument.symbol}</div>
                      <div className="text-[8px] font-semibold text-[#75757b]">{instrument.name}</div>
                      <MarketDataStatusBadge record={instrument.marketData} />
                    </div>
                  </div>
                  {hasChange ? (
                    <Sparkline
                      symbol={instrument.symbol}
                      changePct={changePct}
                      width={72}
                      height={26}
                      className="opacity-80 transition-opacity group-hover:opacity-100"
                    />
                  ) : null}
                </div>
                <div className="mt-6 flex items-end justify-between border-t border-white/5 pt-5">
                  <div>
                    <div className={`text-xl font-semibold tracking-[-0.03em] tnum ${hasChange ? (up ? "ag-up" : "ag-down") : "text-[#75757b]"}`}>
                      {hasChange ? `${up ? "+" : ""}${changePct.toFixed(2)}%` : "—"}
                    </div>
                    <div className="mt-1.5 text-[8px] font-semibold uppercase tracking-[0.16em] text-[#75757b]">
                      {content.metric}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-xs font-semibold tnum text-[#f1f3ef]">
                      {hasPrice ? fmtPrice(instrument.mid, instrument.digits) : "—"}
                    </div>
                    <div className="mt-0.5 text-[8px] font-semibold uppercase tracking-[0.16em] text-[#75757b]">
                      {content.last}
                    </div>
                  </div>
                </div>
              </MarketAssetLink>
            );
          })}
        </div>
      </div>
    </section>
  );
}
