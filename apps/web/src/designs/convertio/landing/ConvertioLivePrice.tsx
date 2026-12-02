"use client";

import { useInstruments } from "@/components/landing/useInstruments";
import { MarketDataStatusBadge } from "@/components/landing/MarketDataStatusBadge";
import type { InstrumentView } from "@/lib/types";
import { hasUsableMarketPrice } from "@/lib/marketDataFreshness";
import { fmtPrice } from "@/lib/format";

export function ConvertioLivePrice({
  initial,
  variant,
}: {
  initial: InstrumentView;
  variant: "headline" | "row" | "table";
}) {
  const instruments = useInstruments([initial], 3_000);
  const instrument = instruments.find((item) => item.symbol === initial.symbol) ?? initial;
  const hasPrice = hasUsableMarketPrice(instrument.marketData);
  const changePct = instrument.changePct;
  const hasChange = hasPrice && changePct != null;
  const up = hasChange && changePct >= 0;

  if (variant === "headline") {
    return (
      <div>
        <span style={{ fontSize: "0.6875rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--cv-on-dark-soft)" }}>
          {instrument.symbol}
        </span>
        <div style={{ fontFamily: "var(--cv-font-mono)", fontSize: "2rem", fontWeight: 500, color: "#fff", marginTop: 4 }}>
          {hasPrice ? fmtPrice(instrument.mid, instrument.digits) : "—"}
        </div>
        <div style={{ marginTop: 4 }}>
          <MarketDataStatusBadge record={instrument.marketData} />
        </div>
        <div style={{
          marginTop: 4,
          fontFamily: "var(--cv-font-mono)",
          fontSize: "0.75rem",
          fontWeight: 500,
          color: hasChange ? (up ? "#05b169" : "#cf202f") : "var(--cv-on-dark-soft)",
        }}>
          {hasChange ? `${up ? "+" : ""}${changePct.toFixed(2)}%` : "—"}
        </div>
      </div>
    );
  }

  if (variant === "row") {
    return (
      <div style={{ marginLeft: "auto", textAlign: "right" }}>
        <div style={{ fontFamily: "var(--cv-font-mono)", fontSize: "0.8125rem", fontWeight: 500, color: "#fff" }}>
          {hasPrice ? fmtPrice(instrument.mid, instrument.digits) : "—"}
        </div>
        <div style={{
          fontFamily: "var(--cv-font-mono)", fontSize: "0.6875rem", fontWeight: 500,
          color: hasChange ? (up ? "#05b169" : "#cf202f") : "var(--cv-on-dark-soft)",
        }}>
          {hasChange ? `${up ? "+" : ""}${changePct.toFixed(2)}%` : "—"}
        </div>
        <MarketDataStatusBadge record={instrument.marketData} />
      </div>
    );
  }

  return (
    <div style={{ marginLeft: "auto", textAlign: "right" }}>
      <div style={{ fontFamily: "var(--cv-font-mono)", fontSize: "1rem", fontWeight: 500, color: "var(--cv-ink)" }}>
        {hasPrice ? fmtPrice(instrument.mid, instrument.digits) : "—"}
      </div>
      <div style={{
        fontFamily: "var(--cv-font-mono)",
        fontSize: "0.75rem",
        fontWeight: 500,
        color: hasChange ? (up ? "var(--cv-up)" : "var(--cv-down)") : "var(--cv-muted)",
      }}>
        {hasChange ? `${up ? "+" : ""}${changePct.toFixed(2)}%` : "—"}
      </div>
      <MarketDataStatusBadge record={instrument.marketData} />
    </div>
  );
}
