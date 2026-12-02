"use client";

import { useInstruments } from "@/components/landing/useInstruments";
import { isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import type { InstrumentView } from "@/lib/types";
import { MarketAssetLink } from "@/components/landing/MarketAssetLink";
import { ConvertioLivePrice } from "./ConvertioLivePrice";

export function ConvertioMarketRow({
  initial,
  isLast,
}: {
  initial: InstrumentView;
  isLast: boolean;
}) {
  const instruments = useInstruments([initial], 3_000);
  const instrument = instruments.find((item) => item.symbol === initial.symbol) ?? initial;

  return (
    <MarketAssetLink
      href={`/trade/${instrument.symbol}`}
      unavailable={isMarketDataUnavailable(instrument.marketData.data_status)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 16,
        padding: "16px 24px",
        textDecoration: "none",
        borderBottom: isLast ? "none" : "1px solid var(--cv-hairline-soft)",
        transition: "background 100ms ease",
      }}
    >
      <div style={{
        width: 36,
        height: 36,
        borderRadius: "50%",
        background: "var(--cv-surface-strong)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}>
        <span style={{
          fontFamily: "var(--cv-font-mono)",
          fontSize: "0.625rem",
          fontWeight: 600,
          color: "var(--cv-body)",
        }}>
          {instrument.symbol.slice(0, 3)}
        </span>
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--cv-ink)" }}>
          {instrument.symbol}
        </div>
        <div style={{
          fontSize: "0.75rem",
          color: "var(--cv-muted)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}>
          {instrument.name}
        </div>
      </div>
      <ConvertioLivePrice initial={instrument} variant="table" />
    </MarketAssetLink>
  );
}
