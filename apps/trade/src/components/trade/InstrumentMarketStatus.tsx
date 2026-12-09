"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { InstrumentView } from "@/lib/types";
import type { SocketStatus } from "@/lib/ws/client";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { cn } from "@/lib/utils";
import { fmtPrice } from "@/lib/format";
import { formatQuoteAge, MAX_EXECUTABLE_QUOTE_AGE_MS } from "@/lib/marketFreshness";
import { marketHoursForSymbol } from "@/lib/marketHours";
import { AccountMetrics } from "./AccountMetrics";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type TrafficState = "live" | "stale" | "offline";

const TRAFFIC_COLORS: Record<TrafficState, string> = {
  live: "bg-[linear-gradient(145deg,color-mix(in_srgb,var(--term-success-fg)_78%,white)_0%,var(--term-success-fg)_55%,color-mix(in_srgb,var(--term-success-fg)_72%,black)_100%)] shadow-[0_0_7px_color-mix(in_srgb,var(--term-success-fg)_60%,transparent),inset_0_1px_1px_rgba(255,255,255,.38)] ring-1 ring-(--term-success-fg)/30",
  stale: "bg-[linear-gradient(145deg,color-mix(in_srgb,var(--term-warning-fg)_78%,white)_0%,var(--term-warning-fg)_55%,color-mix(in_srgb,var(--term-warning-fg)_72%,black)_100%)] shadow-[0_0_7px_color-mix(in_srgb,var(--term-warning-fg)_55%,transparent),inset_0_1px_1px_rgba(255,255,255,.38)] ring-1 ring-(--term-warning-fg)/30",
  offline: "bg-[linear-gradient(145deg,color-mix(in_srgb,var(--term-danger-fg)_78%,white)_0%,var(--term-danger-fg)_55%,color-mix(in_srgb,var(--term-danger-fg)_72%,black)_100%)] shadow-[0_0_7px_color-mix(in_srgb,var(--term-danger-fg)_55%,transparent),inset_0_1px_1px_rgba(255,255,255,.38)] ring-1 ring-(--term-danger-fg)/30",
};

const TRAFFIC_TEXT_COLORS: Record<TrafficState, string> = {
  live: "text-up",
  stale: "text-(--term-warning-fg)",
  offline: "text-down",
};

const TRAFFIC_SURFACE_COLORS: Record<TrafficState, string> = {
  live: "bg-(--term-success-bg) text-(--term-success-fg)",
  stale: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  offline: "bg-(--term-danger-bg) text-(--term-danger-fg)",
};

const SOURCE_LABELS: Record<string, string> = {
  simulation: "Internal price feed",
  finnhub: "Live feed",
  alphavantage: "Alpha Vantage",
  tickerlayer: "TickerLayer",
  sifting: "Sifting",
  lse: "London Strategic Edge",
};

export function InstrumentMarketStatus({
  instrument,
  marketDataMode,
  wsStatus,
  onOpenInstrumentSwitcher,
  placement = "header",
}: {
  instrument: InstrumentView;
  marketDataMode: string;
  wsStatus: SocketStatus;
  onOpenInstrumentSwitcher?: () => void;
  placement?: "header" | "footer" | "panel";
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [clock, setClock] = useState("--:--:--");

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const updateClock = () => {
      setClock(new Intl.DateTimeFormat(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        timeZone: marketHoursForSymbol(instrument.symbol).timezone,
      }).format(new Date()));
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1_000);
    return () => window.clearInterval(timer);
  }, [instrument.symbol]);

  const providerTimestamp = instrument.marketData.provider_timestamp;
  const ageMs = providerTimestamp == null
    ? null
    : Math.max(0, now - providerTimestamp);
  const marketHours = marketHoursForSymbol(instrument.symbol, now, providerTimestamp ?? 0);
  const record = instrument.marketData;
  const status = record.provider === "simulation"
    ? "SIMULATED"
    : record.current_price == null || !Number.isFinite(record.current_price) || record.current_price <= 0
      ? "UNAVAILABLE"
      : providerTimestamp == null || providerTimestamp > now + 5_000
      ? "UNKNOWN"
      : !marketHours.isOpen && ageMs != null && ageMs <= (record.market_closed_max_age_ms ?? 72 * 60 * 60_000)
        ? "MARKET_CLOSED"
        : ageMs != null && ageMs > (record.stale_after_ms ?? MAX_EXECUTABLE_QUOTE_AGE_MS)
          ? "STALE"
          : ageMs != null && ageMs > (record.fresh_after_ms ?? 60_000)
            ? "DELAYED"
            : record.data_status;
  const sessionClosed = !marketHours.isOpen;
  const offline = status === "UNAVAILABLE";
  const state: TrafficState = status === "FRESH"
    ? "live"
    : offline
      ? "offline"
      : "stale";
  const connected = wsStatus === "open";
  const stale = status === "STALE" || status === "DELAYED" || status === "UNKNOWN";
  const statusLabel = sessionClosed || status === "MARKET_CLOSED"
    ? "Closed"
    : status === "FRESH"
      ? "Live"
      : status === "DELAYED"
        ? "Delayed"
        : status === "STALE"
          ? "Stale"
          : status === "SIMULATED"
            ? "Simulated"
            : offline
              ? "Unavailable"
              : "Timestamp unknown";
  const connectionLabel = instrument.marketData.provider === "finnhub"
    ? wsStatus === "open"
      ? "WebSocket connected"
      : wsStatus === "connecting"
        ? "WebSocket connecting"
        : wsStatus === "unauthorized"
          ? "WebSocket sign-in required"
          : "WebSocket offline"
    : "Provider status shown by quote";
  const quoteLabel = ageMs == null
    ? "Provider timestamp unknown"
    : `${formatQuoteAge(ageMs)} ago`;
  const sourceName = record.provider ?? marketDataMode;
  const source = SOURCE_LABELS[sourceName] ?? `${sourceName} market data`;
  const statusDescription = status === "FRESH"
    ? "Provider timestamp is within the configured freshness window."
    : status === "DELAYED"
      ? "Price is delayed. Orders may use the last valid quote while the market is open; execution can differ from a fresh quote."
      : status === "STALE"
        ? "Price is stale. Orders may use the last valid quote while the market is open; execution can differ from a fresh quote."
        : status === "MARKET_CLOSED" || sessionClosed
          ? `Market closed. Showing the last known price; orders resume when ${marketHours.venue} opens.`
          : status === "SIMULATED"
            ? "This price is simulated and is not an external market quote."
            : status === "UNAVAILABLE"
              ? "No valid provider price is available. Orders are paused."
              : "Provider timestamp is unknown. Orders are paused until a valid timestamped quote arrives.";

  const switchInstrument = () => {
    try {
      sessionStorage.setItem("blckforest:last-symbol", instrument.symbol);
    } catch {
      // The dashboard still has its in-place switcher if session storage is disabled.
    }
    router.push(`/trade/${encodeURIComponent(instrument.symbol)}`);
  };

  const marketStatusMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Market status: ${statusLabel}`}
          title={`Market status: ${statusLabel}`}
          className="group flex h-8 min-w-0 shrink-0 items-center rounded-md px-1.5 transition-colors hover:bg-panel-2 focus-visible:outline-2 focus-visible:outline-brand"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <TrafficLights state={state} />
            <span className="text-[9px] font-semibold uppercase tracking-wide text-text-faint">Market</span>
            <span className={cn("max-w-32 truncate text-[10px] font-medium", TRAFFIC_TEXT_COLORS[state])}>
              {statusLabel}
            </span>
            <span className="truncate text-[10px] shrink-0 text-text-faint">{quoteLabel}</span>
            <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-text-faint" />
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="terminal-ui w-[min(22rem,calc(100vw-1rem))] p-0 text-xs">
        <div className="p-3">
          <div className="flex items-start justify-between gap-3 rounded-lg bg-panel p-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <TrafficLights state={state} className="mt-1" />
              <div className="min-w-0">
                <p className="font-semibold">{statusLabel}</p>
                <p className="mt-0.5 text-text-muted">{instrument.symbol} · {marketHours.venue}</p>
              </div>
            </div>
            <span className={cn("shrink-0 rounded-md px-2 py-1 text-(length:--term-text-2xs) font-semibold uppercase tracking-wide", TRAFFIC_SURFACE_COLORS[state])}>
              {state}
            </span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1.5" aria-label="Market status states">
            <StateChip label="Live" state="live" current={state === "live"} />
            <StateChip label="Delayed" state="stale" current={state === "stale"} />
            <StateChip label="Offline" state="offline" current={state === "offline"} />
          </div>

          <dl className="mt-3 divide-y divide-border-soft">
            <DetailRow label="Data source" value={source} />
            <DetailRow
              label="Connection"
              value={connectionLabel}
              valueClass={connected ? "text-up" : wsStatus === "connecting" ? "text-(--term-warning-fg)" : "text-text-muted"}
            />
            <DetailRow
              label="Session"
              value={`${instrument.symbol} · ${marketHours.isOpen ? "Open" : "Closed"}`}
              valueClass={marketHours.isOpen ? "text-up" : "text-text-muted"}
            />
            <DetailRow
              label="Last quote"
              value={`${statusLabel} · ${quoteLabel}`}
              valueClass={status === "FRESH" ? "text-up" : offline ? "text-down" : "text-(--term-warning-fg)"}
            />
            <DetailRow label="Last bid" value={instrument.bid > 0 ? fmtPrice(instrument.bid, instrument.digits) : "—"} />
            <DetailRow label="Last ask" value={instrument.ask > 0 ? fmtPrice(instrument.ask, instrument.digits) : "—"} />
          </dl>

          <p className={cn(
            "mt-3 rounded-lg bg-panel px-3 py-2 leading-relaxed text-text-muted",
            (offline || stale || sessionClosed) && "text-text",
          )}>
            {statusDescription}
          </p>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (placement === "panel") {
    return (
      <section aria-label="Market overview" className="min-w-0">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onOpenInstrumentSwitcher ?? switchInstrument}
            aria-label={`Switch instrument, ${instrument.symbol}`}
            aria-haspopup="dialog"
            className="group flex min-w-0 items-center gap-2 rounded-lg bg-panel-2 px-3 py-2 text-left transition-colors hover:bg-panel-3 focus-visible:outline-2 focus-visible:outline-brand"
          >
            <InstrumentIcon symbol={instrument.symbol} size={22} className="shrink-0" />
            <span className="min-w-0">
              <span className="block truncate text-[11px] font-semibold text-text">{instrument.symbol}</span>
              <span className="flex items-center gap-1.5 text-(length:--term-text-2xs) text-text-faint">
                <span className={cn("size-1.5 shrink-0 rounded-full", marketHours.isOpen ? "bg-up" : "bg-text-faint")} aria-hidden />
                <span>{marketHours.isOpen ? "Session" : "Closed"}</span>
                <time className="tabular-nums">{clock}</time>
              </span>
            </span>
            <ChevronDown size={13} strokeWidth={2} aria-hidden className="shrink-0 text-text-faint" />
          </button>
          {marketStatusMenu}
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <PriceTile label="Last update" value={quoteLabel} />
          <PriceTile label="Data source" value={source} />
          <PriceTile label="Bid" value={instrument.bid > 0 ? fmtPrice(instrument.bid, instrument.digits) : "—"} />
          <PriceTile label="Ask" value={instrument.ask > 0 ? fmtPrice(instrument.ask, instrument.digits) : "—"} />
        </dl>
        <p className={cn(
          "mt-3 rounded-lg bg-panel px-3 py-2 text-xs leading-relaxed text-text-muted",
          (offline || stale || sessionClosed) && "text-text",
        )}>
          {statusDescription}
        </p>
      </section>
    );
  }

  if (placement === "footer") {
    return (
      <footer className="hidden h-10 shrink-0 items-center gap-3 border-t border-border-soft bg-canvas px-3 md:flex">
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onOpenInstrumentSwitcher ?? switchInstrument}
            aria-label={`Switch instrument, ${instrument.symbol}`}
            aria-haspopup="dialog"
            className="group flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-left transition-colors hover:bg-panel-2 focus-visible:outline-2 focus-visible:outline-brand"
          >
            <InstrumentIcon symbol={instrument.symbol} size={16} className="shrink-0" />
            <span className="truncate text-xs font-semibold text-text">{instrument.symbol}</span>
            {/* <span className={cn("size-1.5 shrink-0 rounded-full", marketHours.isOpen ? "bg-up" : "bg-text-faint")} aria-hidden /> */}
            {/* <span className="text-(length:--term-text-2xs) text-text-faint">{marketHours.isOpen ? "Open" : "Closed"}</span> */}
            <time className="text-(length:--term-text-2xs) tabular-nums text-text-faint">{clock}</time>
            <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0 text-text-faint" />
          </button>
          {marketStatusMenu}
        </div>
        <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <div className="hidden min-w-0 items-center gap-3 text-(length:--term-text-2xs) tabular-nums text-text-muted xl:flex">
            {/* <span className="shrink-0 text-text-faint">{quoteLabel}</span> */}
            <span className="shrink-0">Bid {instrument.bid > 0 ? fmtPrice(instrument.bid, instrument.digits) : "—"}</span>
            <span className="shrink-0">Ask {instrument.ask > 0 ? fmtPrice(instrument.ask, instrument.digits) : "—"}</span>
            {/* <span className="shrink-0 text-text-faint">{source}</span> */}
          </div>
          <AccountMetrics />
        </div>
      </footer>
    );
  }

  return (
    <div className="flex w-full min-w-0 items-center justify-between gap-1.5 lg:w-auto lg:justify-start">
      {onOpenInstrumentSwitcher && (
        <button
          type="button"
          onClick={onOpenInstrumentSwitcher}
          aria-label={`Switch instrument. ${instrument.symbol}, ${marketHours.isOpen ? "session open" : "session closed"}, ${clock} local time`}
          aria-haspopup="dialog"
          className="group flex h-10 min-w-0 shrink items-center rounded-lg text-left focus-visible:outline-2 focus-visible:outline-brand"
        >
          <span className="flex h-10 min-w-0 items-center gap-1.5 rounded-lg bg-panel-2 px-2 transition-colors group-hover:bg-panel group-focus-visible:bg-panel">
            <InstrumentIcon symbol={instrument.symbol} size={16} className="shrink-0" />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-xs font-semibold tracking-wide">{instrument.symbol}</span>
              <span className="flex items-center gap-1 text-(length:--term-text-2xs) text-text-faint">
                <span className={cn("size-1.5 shrink-0 rounded-full", marketHours.isOpen ? "bg-up" : "bg-text-faint")} aria-hidden />
                <span className="hidden min-[360px]:inline">{marketHours.isOpen ? "Session" : "Closed"}</span>
                <time className="tnum">{clock ?? "--:--:--"}</time>
              </span>
            </span>
            <ChevronDown size={12} strokeWidth={2} aria-hidden className="hidden shrink-0 text-text-faint sm:block" />
          </span>
        </button>
      )}
      <div className="min-w-0 lg:hidden">{marketStatusMenu}</div>
    </div>
  );
}

function TrafficLights({ state, className }: { state: TrafficState; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center gap-1", className)} aria-hidden="true">
      {(["live", "stale", "offline"] as const).map((light) => (
        <span
          key={light}
          className={cn(
            "size-2 rounded-full transition-colors",
            state === light ? TRAFFIC_COLORS[light] : "bg-text-faint/30",
          )}
        />
      ))}
    </span>
  );
}

function StateChip({ label, state, current }: { label: string; state: TrafficState; current: boolean }) {
  return (
    <span className={cn(
      "flex min-w-0 items-center justify-center gap-1.5 rounded-md px-1.5 py-1.5 text-(length:--term-text-2xs)",
      current ? cn("font-semibold", TRAFFIC_SURFACE_COLORS[state]) : "bg-panel text-text-muted",
    )}>
      <span className={cn("size-1.5 shrink-0 rounded-full", TRAFFIC_COLORS[state])} aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}

function DetailRow({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <dt className="shrink-0 text-text-faint">{label}</dt>
      <dd className={cn("min-w-0 truncate text-right font-medium text-text", valueClass)}>{value}</dd>
    </div>
  );
}

function PriceTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-panel px-3 py-2">
      <dt className="text-[9px] font-medium uppercase tracking-wide text-text-faint">{label}</dt>
      <dd className="mt-1 truncate text-xs font-semibold tabular-nums text-text">{value}</dd>
    </div>
  );
}
