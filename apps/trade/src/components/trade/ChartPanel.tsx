"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import {
  ArrowDownRight,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Maximize2,
  Minimize2,
  ArrowUpRight
} from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { Button } from "@/components/ui/Button";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { useForexStore } from "@/lib/store";
import {
  type CandleInterval,
  type InstrumentView,
  type Quote,
} from "@/lib/types";
import { fmtPrice } from "@/lib/format";
import { hasUsableMarketPrice, isValidQuoteTimestamp } from "@/lib/marketFreshness";
import { tradingViewIntervalFor, tradingViewSymbolFor } from "@/lib/tradingViewSymbols";

interface Props {
  instrument: InstrumentView;
  onSwitchInstrument?: () => void;
  onOpenTrade?: (side: "BUY" | "SELL") => void;
}

export function ChartPanel({
  instrument,
  onSwitchInstrument,
  onOpenTrade,
}: Props) {
  const { theme } = useTheme();
  const panelRef = useRef<HTMLDivElement>(null);
  const quote = useForexStore((state) => state.quote);
  const interval = useForexStore((state) => state.interval);
  const [now, setNow] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const quoteSnapshot = quote?.symbol === instrument.symbol ? quote : null;
  const quoteRecord = quoteSnapshot?.marketData ?? instrument.marketData;
  const quoteTimestamp = quoteSnapshot?.time ?? quoteRecord.provider_timestamp ?? 0;
  const quoteAgeMs = quoteTimestamp > 0 ? Math.max(0, (now || Date.now()) - quoteTimestamp) : null;
  const quoteAvailable = hasUsableMarketPrice(quoteRecord) &&
    isValidQuoteTimestamp(quoteTimestamp, now || Date.now());
  const quoteIsFresh = quoteAvailable &&
    quoteAgeMs != null &&
    quoteAgeMs <= (quoteRecord.fresh_after_ms ?? 60_000) &&
    quoteRecord.data_status === "FRESH";
  const lastKnownQuote = quoteAvailable
    ? {
        bid: quoteSnapshot?.bid ?? instrument.bid,
        ask: quoteSnapshot?.ask ?? instrument.ask,
        mid: quoteSnapshot?.mid ?? instrument.mid,
        changePct: quoteSnapshot ? quoteSnapshot.changePct : instrument.changePct,
      }
    : null;
  const tradingViewSymbol = tradingViewSymbolFor(instrument.symbol, instrument.category);
  const watermarkCurrency =
    instrument.base && instrument.quote ? `${instrument.base} / ${instrument.quote}` : instrument.symbol;

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleFullscreen = () => setFullscreen(document.fullscreenElement === panelRef.current);
    document.addEventListener("fullscreenchange", handleFullscreen);
    return () => document.removeEventListener("fullscreenchange", handleFullscreen);
  }, []);

  const toggleFullscreen = async () => {
    const panel = panelRef.current;
    if (!panel) return;
    if (document.fullscreenElement === panel) await document.exitFullscreen();
    else await panel.requestFullscreen();
  };

  return (
    <div
      ref={panelRef}
      data-testid="professional-chart-panel"
      className={`glass-noise flex h-full min-h-0 min-w-0 w-full flex-col overflow-hidden bg-canvas ${
        fullscreen ? "rounded-none border-0" : "bevel-surface rounded-none"
      }`}
    >
      <div className="flex min-h-11 shrink-0 items-center justify-between gap-1.5 bg-panel-2 px-2 py-1 sm:px-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
          {onSwitchInstrument ? (
            <button
              type="button"
              onClick={onSwitchInstrument}
              aria-haspopup="dialog"
              title="Switch instrument"
              className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1 text-left transition-colors hover:bg-panel-2 focus-visible:outline-2 focus-visible:outline-brand sm:gap-2 sm:px-1.5"
            >
              <InstrumentIcon symbol={instrument.symbol} size={20} />
              <span className="shrink-0 text-sm font-bold tracking-tight">{instrument.symbol}</span>
              <span className="hidden min-w-0 truncate text-(length:--term-text-2xs) font-medium text-text-faint xl:inline">
                {instrument.name}
              </span>
              <span className="max-[359px]:hidden shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-(length:--term-text-2xs) font-medium uppercase text-brand">
                {instrument.category}
              </span>
              <ChevronDown size={13} aria-hidden className="hidden shrink-0 text-text-faint sm:block" />
            </button>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              <InstrumentIcon symbol={instrument.symbol} size={20} />
              <span className="shrink-0 text-sm font-bold tracking-tight">{instrument.symbol}</span>
              <span className="hidden min-w-0 truncate text-(length:--term-text-2xs) font-medium text-text-faint xl:inline">{instrument.name}</span>
              <span className="max-[359px]:hidden shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-(length:--term-text-2xs) font-medium uppercase text-brand">
                {instrument.category}
              </span>
            </div>
          )}
          {lastKnownQuote ? (
            <span className="ml-auto flex min-w-0 shrink-0 items-baseline gap-1 sm:gap-1.5">
              <span className="text-sm font-bold leading-none tabular-nums text-text sm:text-base">
                {fmtPrice(lastKnownQuote.mid, instrument.digits)}
              </span>
              {lastKnownQuote.changePct == null ? (
                <span className="max-[379px]:hidden text-(length:--term-text-2xs) font-medium leading-none text-text-faint sm:inline">
                  —
                </span>
              ) : lastKnownQuote.changePct !== 0 ? (
                <span className={`max-[379px]:hidden text-(length:--term-text-2xs) font-semibold leading-none tabular-nums sm:inline ${
                  lastKnownQuote.changePct > 0 ? "text-up" : "text-down"
                }`}>
                  {lastKnownQuote.changePct > 0 ? "▲" : "▼"} {Math.abs(lastKnownQuote.changePct).toFixed(2)}%
                </span>
              ) : null}
            </span>
          ) : (
            <span
              aria-label="Quote unavailable"
              title="Quote unavailable"
              className="ml-auto min-w-0 truncate text-(length:--term-text-2xs) font-medium text-text-faint"
            >
              <span className="max-[359px]:hidden">Quote unavailable</span>
              <span aria-hidden className="hidden max-[359px]:inline">—</span>
            </span>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={fullscreen ? "Exit full screen" : "Full screen"}
          title={fullscreen ? "Exit full screen" : "Full screen"}
          onClick={() => void toggleFullscreen()}
          className="h-8 w-8 shrink-0"
        >
          {fullscreen ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
        </Button>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1">
        {tradingViewSymbol ? (
          <TradingViewChart
            key={`${tradingViewSymbol}-${theme}`}
            symbol={tradingViewSymbol}
            interval={interval}
            theme={theme === "dim" ? "dark" : "light"}
          />
        ) : (
          <div
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-canvas p-6 text-center"
            role="status"
          >
            <p className="text-sm font-semibold text-text">TradingView symbol unavailable</p>
            <p className="max-w-sm text-xs text-text-muted">
              No TradingView market is configured for {instrument.symbol}. The chart is unavailable for this instrument.
            </p>
          </div>
        )}
        {tradingViewSymbol ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 grid place-items-center overflow-hidden"
          >
            <div className="flex -translate-y-1 flex-col items-center">
              <span className="select-none whitespace-nowrap text-5xl font-semibold tracking-[-0.06em] text-text/10 sm:text-7xl">
                {watermarkCurrency}
              </span>
              <span className="mt-1 rounded bg-canvas/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-text/25 backdrop-blur-[1px]">
                {interval}
              </span>
            </div>
          </div>
        ) : null}
        {onOpenTrade ? (
          <FloatingTradeControls
            instrument={instrument}
            lastKnownQuote={lastKnownQuote}
            quoteIsFresh={quoteIsFresh}
            onOpenTrade={onOpenTrade}
          />
        ) : null}
      </div>
    </div>
  );
}

function TradingViewChart({
  symbol,
  interval,
  theme,
}: {
  symbol: string;
  interval: CandleInterval;
  theme: "dark" | "light";
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    setStatus("loading");
    const widgetContainer = document.createElement("div");
    widgetContainer.className = "tradingview-widget-container";
    widgetContainer.style.height = "100%";
    widgetContainer.style.width = "100%";

    const widget = document.createElement("div");
    widget.className = "tradingview-widget-container__widget";
    widget.style.height = "100%";
    widget.style.width = "100%";

    const script = document.createElement("script");
    script.type = "text/javascript";
    script.async = true;
    script.src = "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
    script.textContent = JSON.stringify({
      autosize: true,
      symbol,
      interval: tradingViewIntervalFor(interval),
      timezone: "Etc/UTC",
      theme,
      style: "1",
      locale: "en",
      allow_symbol_change: false,
      calendar: false,
      details: false,
      hotlist: false,
      studies: ["STD;RSI", "STD;EMA"],
      hide_side_toolbar: false,
      hide_top_toolbar: false,
      hide_legend: false,
      save_image: false,
      withdateranges: true,
      support_host: "https://www.tradingview.com",
    });
    const handleLoad = () => setStatus("ready");
    const handleError = () => setStatus("error");
    script.addEventListener("load", handleLoad);
    script.addEventListener("error", handleError);

    widgetContainer.append(widget);
    container.replaceChildren(widgetContainer);
    const scriptTimer = window.setTimeout(() => {
      widgetContainer.append(script);
    }, 0);

    return () => {
      window.clearTimeout(scriptTimer);
      script.removeEventListener("load", handleLoad);
      script.removeEventListener("error", handleError);
      widgetContainer.remove();
    };
  }, [interval, retry, symbol, theme]);

  return (
    <div data-testid="tradingview-chart" className="absolute inset-0 w-full bg-canvas">
      <div ref={containerRef} className="absolute inset-0" />
      {status === "loading" ? (
        <div role="status" className="absolute inset-x-0 bottom-8 z-10 flex justify-center">
          <span className="rounded bg-canvas/90 px-3 py-2 text-xs text-text-muted shadow-card">
            Loading TradingView chart…
          </span>
        </div>
      ) : status === "error" ? (
        <div role="alert" className="absolute inset-x-0 bottom-8 z-10 flex justify-center">
          <div className="flex items-center gap-2 rounded bg-canvas/95 px-3 py-2 text-xs text-text-muted shadow-card">
            <span>TradingView could not load this chart.</span>
            <Button type="button" variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
              Retry
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FloatingTradeControls({
  instrument,
  lastKnownQuote,
  quoteIsFresh,
  onOpenTrade,
}: {
  instrument: InstrumentView;
  lastKnownQuote: Pick<Quote, "bid" | "ask"> | null;
  quoteIsFresh: boolean;
  onOpenTrade: (side: "BUY" | "SELL") => void;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; clientX: number; clientY: number; left: number; top: number } | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const clampPosition = useCallback((left: number, top: number) => {
    const controls = controlsRef.current;
    const bounds = controls?.parentElement?.getBoundingClientRect();
    if (!controls || !bounds) return { left, top };
    return {
      left: Math.min(Math.max(8, bounds.width - controls.offsetWidth - 8), Math.max(8, left)),
      top: Math.min(Math.max(8, bounds.height - controls.offsetHeight - 8), Math.max(8, top)),
    };
  }, []);

  useEffect(() => {
    const controls = controlsRef.current;
    const parent = controls?.parentElement;
    if (!controls || !parent) return;
    const observer = new ResizeObserver(() => {
      setPosition((current) => current ? clampPosition(current.left, current.top) : current);
    });
    observer.observe(parent);
    observer.observe(controls);
    return () => observer.disconnect();
  }, [clampPosition]);

  const beginDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const controls = controlsRef.current;
    const bounds = controls?.parentElement?.getBoundingClientRect();
    const rect = controls?.getBoundingClientRect();
    if (!controls || !bounds || !rect) return;

    event.preventDefault();
    setPosition(clampPosition(rect.left - bounds.left, rect.top - bounds.top));
    dragRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      left: rect.left - bounds.left,
      top: rect.top - bounds.top,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveControls = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setPosition(clampPosition(
      drag.left + event.clientX - drag.clientX,
      drag.top + event.clientY - drag.clientY,
    ));
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  const nudgeControls = (event: KeyboardEvent<HTMLButtonElement>) => {
    const offsets: Record<string, [number, number]> = {
      ArrowLeft: [-12, 0],
      ArrowRight: [12, 0],
      ArrowUp: [0, -12],
      ArrowDown: [0, 12],
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const rect = controlsRef.current?.getBoundingClientRect();
    const bounds = controlsRef.current?.parentElement?.getBoundingClientRect();
    if (!rect || !bounds) return;
    setPosition(clampPosition(
      (position?.left ?? rect.left - bounds.left) + offset[0],
      (position?.top ?? rect.top - bounds.top) + offset[1],
    ));
  };

  return (
    <div
      ref={controlsRef}
      data-testid="floating-trade-controls"
      className={`pointer-events-auto absolute right-2 top-16 z-20 hidden select-none overflow-hidden rounded-xl border border-border-soft bg-canvas/95 shadow-xl backdrop-blur-md md:block sm:right-3 sm:top-3 ${
        collapsed ? "w-40 sm:w-44" : "w-44 sm:w-52"
      }`}
      style={position ? { left: position.left, top: position.top, right: "auto" } : undefined}
    >
      <div className="flex min-h-9 items-center justify-between gap-1 bg-panel/80 px-2">
        <span className="flex items-center gap-1.5 text-(length:--term-text-2xs) font-semibold uppercase tracking-wide text-text-faint">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              quoteIsFresh ? "bg-up" : lastKnownQuote ? "bg-(--term-warning-fg)" : "bg-down"
            }`}
            aria-hidden
          />
          Spread
          <span className="tabular-nums text-text">
            {lastKnownQuote ? fmtPrice(lastKnownQuote.ask - lastKnownQuote.bid, instrument.digits) : "—"}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="Move trade shortcuts; use arrow keys to reposition"
            title="Drag to reposition, or use arrow keys"
            onPointerDown={beginDrag}
            onPointerMove={moveControls}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={nudgeControls}
            className="touch-none cursor-grab rounded p-1 text-text-faint transition-colors hover:bg-panel-3 hover:text-text active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-brand"
          >
            <GripVertical size={13} strokeWidth={2} aria-hidden />
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={collapsed ? "Expand Buy and Sell controls" : "Collapse Buy and Sell controls"}
            aria-expanded={!collapsed}
            aria-controls="floating-trade-actions"
            title={collapsed ? "Expand trade actions" : "Collapse trade actions"}
            onClick={() => setCollapsed((value) => !value)}
            className="h-7 w-7"
          >
            {collapsed ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
          </Button>
        </div>
      </div>
      <div id="floating-trade-actions" hidden={collapsed} className="grid grid-cols-2 gap-1.5 p-1.5">
        <Button
          type="button"
          variant="sell"
          size="sm"
          aria-label={lastKnownQuote
            ? `Open sell ticket at ${fmtPrice(lastKnownQuote.bid, instrument.digits)}${quoteIsFresh ? "" : " using last known quote"}`
            : "Open sell ticket — quote unavailable"}
          onClick={() => onOpenTrade("SELL")}
          className="h-11 min-w-0 flex-col gap-0 px-1 py-1 leading-tight"
        >
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide">
            <ArrowDownRight size={12} strokeWidth={2} aria-hidden />
            Sell
          </span>
          <span className="max-w-full truncate text-xs tabular-nums">
            {lastKnownQuote ? fmtPrice(lastKnownQuote.bid, instrument.digits) : "—"}
          </span>
        </Button>
        <Button
          type="button"
          variant="buy"
          size="sm"
          aria-label={lastKnownQuote
            ? `Open buy ticket at ${fmtPrice(lastKnownQuote.ask, instrument.digits)}${quoteIsFresh ? "" : " using last known quote"}`
            : "Open buy ticket — quote unavailable"}
          onClick={() => onOpenTrade("BUY")}
          className="h-11 min-w-0 flex-col gap-0 px-1 py-1 leading-tight"
        >
          <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide">
            <ArrowUpRight size={12} strokeWidth={2} aria-hidden />
            Buy
          </span>
          <span className="max-w-full truncate text-xs tabular-nums">
            {lastKnownQuote ? fmtPrice(lastKnownQuote.ask, instrument.digits) : "—"}
          </span>
        </Button>
      </div>
    </div>
  );
}
