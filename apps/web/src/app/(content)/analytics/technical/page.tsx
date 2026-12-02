"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { ArticleLayout, Section } from "@/platform/composition";
import type { MarketDataRecord } from "@/lib/types";
import { MarketDataStatusBadge } from "@/components/landing/MarketDataStatusBadge";
import { isMarketDataUnavailable } from "@/lib/marketDataFreshness";

type Bias = "bullish" | "bearish" | "neutral";

interface AnalysisResponse {
  symbol: string;
  interval: string;
  price: number;
  changePct: number | null;
  indicators: { sma20: number | null; sma50: number | null; rsi14: number | null; atr14: number | null };
  levels: { support: number | null; resistance: number | null };
  bias: Bias;
  high24h: number;
  low24h: number;
  asOf: string | null;
  computedAt: string;
  historySource: "simulated";
  marketData: MarketDataRecord;
}

interface InstrumentListItem {
  symbol: string;
  name: string;
  category: string;
  digits: number;
  marketData: Pick<MarketDataRecord, "data_status">;
}

const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;

const BIAS_STYLE: Record<Bias, { chip: string; arrow: string; labelKey: "biasBullish" | "biasBearish" | "biasNeutral"; trendKey: "trendHigher" | "trendLower" | "trendRange" }> = {
  bullish: { chip: "bg-up/15 text-up", arrow: "↑", labelKey: "biasBullish", trendKey: "trendHigher" },
  bearish: { chip: "bg-down/15 text-down", arrow: "↓", labelKey: "biasBearish", trendKey: "trendLower" },
  neutral: { chip: "bg-brand-soft text-brand", arrow: "↔", labelKey: "biasNeutral", trendKey: "trendRange" },
};

function fmt(value: number | null | undefined, digits: number): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export default function TechnicalPage() {
  const t = useTranslations("technical");
  const [requestedSymbol, setRequestedSymbol] = useState("");
  const [tf, setTf] = useState<(typeof INTERVALS)[number]>("1h");

  const instruments = useQuery<InstrumentListItem[]>({
    queryKey: ["instruments"],
    queryFn: async () => {
      const res = await fetch("/api/instruments", { cache: "no-store" });
      if (!res.ok) throw new Error(`Market catalog returned HTTP ${res.status}`);
      const data = await res.json();
      return (data.instruments ?? []) as InstrumentListItem[];
    },
    staleTime: 5_000,
    refetchInterval: 5_000,
  });
  const selectable = (instruments.data ?? []).filter((instrument) =>
    !isMarketDataUnavailable(instrument.marketData.data_status),
  );
  const symbol = selectable.some((instrument) => instrument.symbol === requestedSymbol)
    ? requestedSymbol
    : selectable[0]?.symbol ?? "";

  const analysis = useQuery<AnalysisResponse>({
    queryKey: ["technical", symbol, tf],
    queryFn: async () => {
      const res = await fetch(`/api/analysis/technical?symbol=${symbol}&interval=${tf}`, { cache: "no-store" });
      if (!res.ok) throw new Error(t("errorThrow"));
      return (await res.json()) as AnalysisResponse;
    },
    refetchInterval: 5_000,
    retry: 1,
    enabled: Boolean(symbol),
  });

  const data = analysis.data;
  const digits = instruments.data?.find((i) => i.symbol === symbol)?.digits ?? 5;
  const biasStyle = data ? BIAS_STYLE[data.bias] : BIAS_STYLE.neutral;

  return (
    <ArticleLayout
      eyebrow={t("eyebrow")}
      title={t("title")}
      description={t("description")}
    >
      {/* Controls */}
      <div className="bg-canvas border border-border rounded-xl p-4 mb-4 flex flex-wrap items-center gap-3">
        <label className="text-[11px] text-text-muted">
          {t("instrument")}
          <select
            value={symbol}
            onChange={(e) => setRequestedSymbol(e.target.value)}
            disabled={selectable.length === 0}
            className="ml-2 h-9 rounded border border-border bg-panel px-2 text-sm"
          >
            <option value="" disabled>No available markets</option>
            {(instruments.data ?? []).map((i) => {
              const unavailable = isMarketDataUnavailable(i.marketData.data_status);
              return (
                <option key={i.symbol} value={i.symbol} disabled={unavailable}>
                  {i.symbol} — {i.name}{unavailable ? " (Unavailable)" : ""}
                </option>
              );
            })}
          </select>
        </label>
        <label className="text-[11px] text-text-muted">
          {t("timeframe")}
          <select
            value={tf}
            onChange={(e) => setTf(e.target.value as (typeof INTERVALS)[number])}
            className="ml-2 h-9 rounded border border-border bg-panel px-2 text-sm"
          >
            {INTERVALS.map((tf) => <option key={tf} value={tf}>{tf}</option>)}
          </select>
        </label>
      </div>

      {instruments.error ? (
        <div className="bg-canvas border border-border rounded-xl p-5 text-sm text-text-muted" role="alert">
          The market catalog is temporarily unavailable.
        </div>
      ) : instruments.data && instruments.data.length === 0 ? (
        <div className="bg-canvas border border-border rounded-xl p-5 text-sm text-text-muted" role="status">
          No markets are currently available.
        </div>
      ) : instruments.data && selectable.length === 0 ? (
        <div className="bg-canvas border border-border rounded-xl p-5 text-sm text-text-muted" role="status">
          No markets currently have valid data.
        </div>
      ) : analysis.error ? (
        <div className="bg-canvas border border-border rounded-xl p-5 text-sm text-text-muted" role="alert">
          {analysis.error instanceof Error ? analysis.error.message : t("error")}
        </div>
      ) : !data ? (
        <div className="bg-canvas border border-border rounded-xl p-5 text-sm text-text-faint">{t("loading")}</div>
      ) : (
        <div className="bg-canvas border border-border rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-border bg-panel-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-base font-bold">{data.symbol}</span>
              <span className={`text-[11px] px-2 py-0.5 rounded font-medium ${biasStyle.chip}`}>{t(biasStyle.labelKey)}</span>
              <MarketDataStatusBadge record={data.marketData} />
            </div>
            <span className="text-[11px] text-text-faint">
              {data.interval.toUpperCase()} · {data.asOf ? new Date(data.asOf).toLocaleTimeString("en-GB") : "Provider time unknown"}
            </span>
          </div>
          <div className="p-5 space-y-4">
            <p className="text-xs text-text-faint">
              Indicator history: {data.historySource}. Price source: {data.marketData.provider ?? "unknown"}.
            </p>
            <Section>
              <p>
                {data.symbol} trades at <strong>{fmt(data.price, digits)}</strong>{" "}
                ({data.changePct == null
                  ? "daily change unavailable"
                  : `${data.changePct >= 0 ? "+" : ""}${data.changePct.toFixed(2)}% on the day`}). The {data.interval.toUpperCase()}{" "}
                structure is <strong>{t(biasStyle.labelKey).toLowerCase()}</strong>: SMA(20) sits at {fmt(data.indicators.sma20, digits)}{" "}
                and SMA(50) at {fmt(data.indicators.sma50, digits)}. RSI(14) reads {data.indicators.rsi14 != null ? data.indicators.rsi14.toFixed(1) : "—"}.
              </p>
            </Section>
            <div className="grid grid-cols-3 gap-3">
              <Level label={t("l24hHigh")} value={fmt(data.high24h, digits)} />
              <Level label={t("lResistance")} value={fmt(data.levels.resistance, digits)} />
              <Level label={t("lCurrent")} value={fmt(data.price, digits)} highlight />
              <Level label={t("lSupport")} value={fmt(data.levels.support, digits)} />
              <Level label={t("l24hLow")} value={fmt(data.low24h, digits)} />
              <Level label={t("lTrend")} value={t(biasStyle.trendKey)} />
            </div>
            <Section>
              <p>
                <strong>Key levels:</strong> Immediate resistance is {fmt(data.levels.resistance, digits)} with support at{" "}
                {fmt(data.levels.support, digits)}. A break of resistance targets further upside; losing support invalidates the
                near-term structure. ATR(14) at {fmt(data.indicators.atr14, 5)} reflects current volatility.
              </p>
            </Section>
          </div>
        </div>
      )}

      <Section title={t("howTitle")}>
        <p>{t("howBody")}</p>
      </Section>
    </ArticleLayout>
  );
}

function Level({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`rounded-lg p-3 ${highlight ? "bg-brand-soft border border-brand/30" : "bg-panel border border-border"}`}>
      <div className="text-[11px] text-text-faint uppercase">{label}</div>
      <div className={`text-sm font-bold tnum mt-0.5 ${highlight ? "text-brand" : "text-text"}`}>{value}</div>
    </div>
  );
}
