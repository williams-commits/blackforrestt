"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Clock } from "lucide-react";
import { InstrumentLogo } from "@/components/landing/InstrumentLogo";
import { Reveal } from "@/components/landing/Reveal";
import { useInstruments } from "@/components/landing/useInstruments";
import type { MarketsBoardContent } from "@/content/contracts";
import type { InstrumentCategory, InstrumentView } from "@/lib/types";
import { CATEGORY_LABEL } from "@/lib/landingUi";
import { MarketDataStatusBadge } from "@/components/landing/MarketDataStatusBadge";
import { hasUsableMarketPrice, isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { MarketAssetLink } from "@/components/landing/MarketAssetLink";
import { fmtPrice } from "@/lib/format";

/** Instruments shown per category tab (and for the default view). */
const VISIBLE = 3;

/** Fixed category order for the pills — Stocks first, then the natural
 *  discovery flow. Categories absent from the feed drop out automatically. */
const TAB_ORDER: InstrumentCategory[] = ["STOCK", "CRYPTO", "FOREX", "COMMODITY", "INDEX"];

/**
 * Markets — category-led composition: the left panel carries the selected
 * market's story (headline, mint-dot bullets, CTA) and swaps with the active
 * category pill; the right side lists that category's top instruments —
 * circular category mark, symbol + name, dominant price with a "Today"
 * change line. Real feed, three instruments per category, a last-update
 * caption closing the list.
 */
export function MarketsSection({
  initial,
  content,
}: {
  initial: InstrumentView[];
  content: MarketsBoardContent;
}) {
  const instruments = useInstruments(initial, 3_000);
  const [selected, setSelected] = useState<InstrumentCategory | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const available = useMemo(() => {
    const present = new Set(instruments.map((instrument) => instrument.category));
    return TAB_ORDER.filter((category) => present.has(category));
  }, [instruments]);
  // No "All" tab: the section header carries the general pitch; the first
  // category in the fixed order is the default selection until the visitor
  // chooses.
  const active = selected && available.includes(selected) ? selected : (available[0] ?? "");
  const filtered = useMemo(
    () => instruments.filter((i) => i.category === active).slice(0, VISIBLE),
    [instruments, active],
  );
  const panel = content.panels[active.toLowerCase()] ?? Object.values(content.panels)[0];

  // Show provider time, never the local render/fetch time as a quote timestamp.
  useEffect(() => {
    const newestProviderTimestamp = filtered.reduce<number | null>((newest, instrument) => {
      const timestamp = instrument.marketData.provider_timestamp;
      return timestamp == null ? newest : Math.max(newest ?? timestamp, timestamp);
    }, null);
    setUpdatedAt(newestProviderTimestamp == null
      ? null
      : new Date(newestProviderTimestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  }, [filtered]);

  return (
    <section
      id="markets"
      className="ag-section relative scroll-mt-24 overflow-hidden bg-[#111113]"
    >
      <div className="ag-container relative">
        {/* Section header — the general pitch, with the explore CTA right */}
        <Reveal className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <span className="ag-eyebrow">{content.eyebrow}</span>
            <h2 className="ag-h2 mt-4 text-balance">{content.title}</h2>
            <p className="ag-sub mt-4">{content.subtitle}</p>
          </div>
          <Link href="/tools/informers" className="ag-btn ag-btn-ghost shrink-0">
            {content.ctaLabel} <ArrowRight size={15} strokeWidth={2} aria-hidden />
          </Link>
        </Reveal>

        {/* Category pills — one per asset class in the feed */}
        <div className="mt-10 flex flex-wrap gap-2" role="tablist" aria-label={content.eyebrow}>
          {available.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={active === tab}
              onClick={() => setSelected(tab)}
              className={`rounded-xl border px-4 py-1.5 text-xs font-semibold transition-colors ${
                active === tab
                  ? "border-[#f0b90b]/60 bg-[#f0b90b]/15 text-[#f0b90b]"
                  : "border-white/10 text-[#a9a9ae] hover:border-white/25 hover:text-[#f1f3ef]"
              }`}
            >
              {content.categories[tab.toLowerCase()] ?? CATEGORY_LABEL[tab]}
            </button>
          ))}
        </div>

        <div className="mt-8 grid items-stretch gap-5 sm:mt-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-10">
          {/* Market panel — the selected category's story on the yellow
              statement surface; ink text keeps AA contrast on brand yellow. */}
          <div
            key={active}
            className="ag-cell-yellow relative flex flex-col overflow-hidden rounded-2xl p-6 sm:p-9 lg:p-10"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{ background: "radial-gradient(100% 70% at 90% -10%, rgba(255,255,255,0.3), transparent 60%)" }}
            />
            <div className="relative flex h-full flex-col">
              <h3 className="text-[clamp(1.5rem,2.6vw,2.3rem)] font-bold leading-[1.12] tracking-[-0.02em] text-[#0d0d0f] text-balance">
                {panel.title}
              </h3>
              <ul className="mt-5 space-y-3 sm:mt-6 sm:space-y-3.5">
                {panel.bullets.map((bullet) => (
                  <li key={bullet} className="ag-body flex items-start gap-3 text-[#0d0d0f]/82">
                    <span className="mt-1.75 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0d0d0f]" aria-hidden />
                    {bullet}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-6 sm:pt-8">
                <Link href="/register" className="ag-btn ag-btn-ink">
                  {panel.ctaLabel} <ArrowRight size={15} strokeWidth={2} aria-hidden />
                </Link>
              </div>
            </div>
          </div>

          {/* Instrument cards — vertical list, live prices */}
          <div className="flex flex-col gap-3">
            {filtered.map((instrument) => {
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
                  className={`ag-bento-cell group flex items-center gap-4 rounded-2xl px-5 py-6 ${
                    unavailable ? "" : "hover:border-white/20"
                  }`}
                >
                  <InstrumentLogo
                    symbol={instrument.symbol}
                    base={instrument.base}
                    quote={instrument.quote}
                    category={instrument.category}
                    className="h-12 shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block font-mono text-[15px] font-bold text-[#f1f3ef]">
                      {instrument.symbol}
                    </span>
                    <span className="mt-0.5 block truncate font-sans text-[12px] text-[#75757b]">
                      {instrument.name}
                    </span>
                    <MarketDataStatusBadge record={instrument.marketData} />
                  </span>
                  <span className="ml-auto shrink-0 text-right">
                    <span className="block font-mono text-[17px] font-bold tnum text-[#f1f3ef]">
                      {hasPrice ? fmtPrice(instrument.mid, instrument.digits) : "—"}
                    </span>
                    <span className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px]">
                      <span className="text-[#75757b]">{content.today}</span>
                      <span className={`font-semibold tnum ${hasChange ? (up ? "ag-up" : "ag-down") : "text-[#75757b]"}`}>
                        {hasChange ? `${up ? "+" : ""}${changePct.toFixed(2)}%` : "—"}
                      </span>
                    </span>
                  </span>
                </MarketAssetLink>
              );
            })}
            {filtered.length === 0 && (
              <p className="flex flex-1 items-center justify-center rounded-2xl border border-white/10 px-6 py-10 text-center text-sm text-[#75757b]">
                {content.empty}
              </p>
            )}
            {updatedAt && (
              <p className="flex items-center justify-end gap-1.5 mt-1 text-right text-[14px] text-[#75757b]">
                {content.updated}: <Clock size={14} /> <span className="tnum text-[#a9a9ae]">{updatedAt}</span>
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
