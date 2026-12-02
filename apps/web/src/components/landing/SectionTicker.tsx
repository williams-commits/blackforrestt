"use client";

import { useTranslations } from "next-intl";
import { clientTradeUrl } from "@/lib/branding";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { useInstruments } from "@/components/landing/useInstruments";
import type { InstrumentCategory, InstrumentView } from "@/lib/types";
import { CATEGORY_LABEL, formatPrice, formatChange } from "@/lib/landingUi";
import { MarketDataStatusBadge } from "./MarketDataStatusBadge";
import { hasUsableMarketPrice, isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { MarketAssetLink } from "./MarketAssetLink";

interface SectionTickerProps {
  category: InstrumentCategory;
  /** Server-rendered rows (initial values, avoids empty flash). */
  initial: InstrumentView[];
}

/**
 * A live instrument table for one asset class. Renders the server-provided rows
 * immediately, then polls /api/instruments every few seconds and refreshes only
 * the numeric cells. Each row links straight to the per-instrument trade route
 * on the trade subdomain.
 */
export function SectionTicker({ category, initial }: SectionTickerProps) {
  const all = useInstruments(initial, 3000);
  // The initial snapshot is already category-filtered (server-side); once the
  // full feed arrives, keep only this section's rows.
  const rows = all.every((i) => i.category === category)
    ? all
    : all.filter((i) => i.category === category);
  const t = useTranslations("markets.table");
  const catLabel = CATEGORY_LABEL[category];

  if (rows.length === 0) {
    return <p className="text-sm text-text-muted">{t("loading")}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-widest text-text-faint border-b border-border-soft">
            <th className="py-2 pr-4 font-semibold">{t("symbol")}</th>
            <th className="py-2 pr-4 font-semibold hidden sm:table-cell">{t("name")}</th>
            <th className="py-2 pr-4 font-semibold text-right">{t("bid")}</th>
            <th className="py-2 pr-4 font-semibold text-right">{t("ask")}</th>
            <th className="py-2 pl-4 font-semibold text-right">{t("change24h")}</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {rows.slice(0, 8).map((r) => {
            const hasPrice = hasUsableMarketPrice(r.marketData);
            const changePct = r.changePct;
            const hasChange = hasPrice && changePct != null;
            const up = hasChange && changePct >= 0;
            return (
              <tr
                key={r.symbol}
                className={`border-b border-border-soft last:border-0 transition ${
                  isMarketDataUnavailable(r.marketData.data_status) ? "" : "hover:bg-panel-2"
                }`}
              >
                <td className="py-2.5 pr-4">
                  <MarketAssetLink
                    href={clientTradeUrl(`/trade/${r.symbol}`)}
                    unavailable={isMarketDataUnavailable(r.marketData.data_status)}
                    className="flex items-center gap-2 font-semibold text-text hover:text-brand transition"
                  >
                    <InstrumentIcon symbol={r.symbol} size={16} />
                    <span className="min-w-0">
                      <span className="block">{r.symbol}</span>
                      <MarketDataStatusBadge record={r.marketData} />
                    </span>
                  </MarketAssetLink>
                </td>
                <td className="py-2.5 pr-4 hidden sm:table-cell">
                  <span className="text-text-muted font-sans text-xs truncate">{r.name}</span>
                </td>
                <td className="tnum py-2.5 pr-4 text-right text-down">{formatPrice(hasPrice ? r.bid : 0, r.digits)}</td>
                <td className="tnum py-2.5 pr-4 text-right text-up">{formatPrice(hasPrice ? r.ask : 0, r.digits)}</td>
                <td className={`tnum py-2.5 pl-4 text-right font-semibold ${hasChange ? (up ? "text-up" : "text-down") : "text-text-muted"}`}>
                  {hasChange ? formatChange(changePct) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] text-text-faint">
        {t("count", { count: rows.length, label: catLabel })}
      </p>
    </div>
  );
}
