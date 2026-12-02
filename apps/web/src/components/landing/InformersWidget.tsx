"use client";

import { useTranslations } from "next-intl";
import { useTheme } from "@/components/ThemeProvider";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { useInstruments } from "@/components/landing/useInstruments";
import { MarketDataStatusBadge } from "./MarketDataStatusBadge";
import type { InstrumentView } from "@/lib/types";
import { formatChange, formatPrice } from "@/lib/landingUi";
import { hasUsableMarketPrice } from "@/lib/marketDataFreshness";

interface InformersWidgetProps {
  /** Brand domain from the server, so the embed snippet matches between SSR and client. */
  domain: string;
}

/**
 * Embeddable live-rate widgets (ticker + rate table + embed code).
 *
 * Frameless by design: the page supplies the brand-owned article layout
 * (@/platform/composition) so this widget renders identically inside either
 * brand's page architecture. Uses the site-wide light/dim theme via
 * useTheme() and renders entirely with design tokens (bg-canvas / bg-panel /
 * text-text / border-border / text-up / text-down) so it reskins under any
 * token scope — no hardcoded hex colors.
 */
export function InformersWidget({ domain }: InformersWidgetProps) {
  const t = useTranslations("informers");
  const instruments: InstrumentView[] = useInstruments([], 2000);
  const { theme } = useTheme();
  const themeWord = theme === "dim" ? t("themeHintDim") : t("themeHintLight");

  return (
    <div className="space-y-8">
      {/* Theme hint — the preview follows the site theme (toggle in the navbar). */}
      <section>
        <div className="inline-flex items-center gap-2 text-xs text-text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-up animate-pulse" />
          {t("themeHint", { theme: themeWord })}
        </div>
      </section>

      {/* Ticker widget preview */}
      <section>
        <h2 className="mb-4 font-sans text-xl font-bold tracking-tight">{t("ticker")}</h2>
        <div className="rounded-xl p-4 overflow-x-auto bg-canvas border border-border">
          <div className="flex items-center gap-6 whitespace-nowrap">
            {instruments.map((i) => {
              const hasPrice = hasUsableMarketPrice(i.marketData);
              const changePct = i.changePct;
              const hasChange = hasPrice && changePct != null;
              const up = hasChange && changePct >= 0;
              return (
                <div key={i.symbol} className="flex items-baseline gap-2">
                  <span className="flex items-center"><InstrumentIcon symbol={i.symbol} size={16} /></span>
                  <span className="text-sm font-semibold text-text">{i.symbol}</span>
                  <MarketDataStatusBadge record={i.marketData} />
                  <span className="text-sm tnum text-text">{formatPrice(hasPrice ? i.mid : 0, i.digits)}</span>
                  <span className={`text-xs tnum ${hasChange ? (up ? "text-up" : "text-down") : "text-text-muted"}`}>
                    {hasChange ? formatChange(changePct) : "—"}
                  </span>
                </div>
              );
            })}
            {instruments.length === 0 && (
              <span className="text-sm text-text-faint">{t("loading")}</span>
            )}
          </div>
        </div>
      </section>

      {/* Rate table widget preview */}
      <section>
        <h2 className="mb-4 font-sans text-xl font-bold tracking-tight">{t("rateTable")}</h2>
        <div className="rounded-xl overflow-hidden border border-border">
          <table className="w-full">
            <thead className="bg-panel-2 text-text-faint">
              <tr>
                <th className="text-left text-[11px] uppercase px-4 py-2 font-medium">{t("thSymbol")}</th>
                <th className="text-right text-[11px] uppercase px-4 py-2 font-medium">{t("thBid")}</th>
                <th className="text-right text-[11px] uppercase px-4 py-2 font-medium">{t("thAsk")}</th>
                <th className="text-right text-[11px] uppercase px-4 py-2 font-medium">{t("th24h")}</th>
              </tr>
            </thead>
            <tbody>
              {instruments.map((i) => {
                const hasPrice = hasUsableMarketPrice(i.marketData);
                const changePct = i.changePct;
                const hasChange = hasPrice && changePct != null;
                const up = hasChange && changePct >= 0;
                return (
                  <tr key={i.symbol} className="border-t border-border">
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <InstrumentIcon symbol={i.symbol} size={16} />
                        <div className="text-sm font-medium text-text">{i.symbol}</div>
                        <MarketDataStatusBadge record={i.marketData} />
                      </div>
                      <div className="text-[11px] text-text-muted">{i.name}</div>
                    </td>
                    <td className="px-4 py-2 text-right text-sm tnum text-down">{formatPrice(hasPrice ? i.bid : 0, i.digits)}</td>
                    <td className="px-4 py-2 text-right text-sm tnum text-up">{formatPrice(hasPrice ? i.ask : 0, i.digits)}</td>
                    <td className={`px-4 py-2 text-right text-sm tnum ${hasChange ? (up ? "text-up" : "text-down") : "text-text-muted"}`}>
                      {hasChange ? formatChange(changePct) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {instruments.length === 0 && (
            <div className="px-4 py-6 text-sm text-text-faint text-center">{t("loading")}</div>
          )}
        </div>
      </section>

      {/* Embed code */}
      <section>
        <h2 className="mb-4 font-sans text-xl font-bold tracking-tight">{t("embedCode")}</h2>
        <p className="mb-3">{t("embedIntro")}</p>
        <pre className="rounded-lg p-4 text-xs overflow-x-auto bg-panel text-text-muted border border-border font-mono">
{`<iframe
  src="${domain}/widgets/ticker?theme=${theme}"
  width="100%" height="40" frameborder="0"
  title="${t("liveRates")}">
</iframe>`}
        </pre>
      </section>
    </div>
  );
}
