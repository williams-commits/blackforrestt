"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, CandlestickChart, Layers3, ListOrdered, PanelLeftOpen, Search, UserRound } from "lucide-react";
import type { OpenPositionController } from "@/hooks/useOpenPosition";
import type { InstrumentView, PositionSide } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AccountBar } from "./AccountBar";
import { ChartPanel } from "./ChartPanel";
import { InstrumentMarketStatus } from "./InstrumentMarketStatus";
import { InstrumentSwitcherSheet } from "./InstrumentSwitcherSheet";
import { MarketMarkers } from "./MarketMarkers";
import { MobileTabBar } from "./MobileTabBar";
import { PositionsTable } from "./PositionsTable";
import { TradePanel } from "./TradePanel";

type FlatMarketView = "book" | "recent" | "depth";

export function Flat2027TradingWorkspace({
  instrument,
  instruments,
  orderController,
  marketDataConnected,
  marketDataMode,
  depositUiEnabled,
  marginWarningPercent,
  activeSymbol,
  onSwitchInstrument,
  onOpenTrade,
  initialSide,
}: {
  instrument: InstrumentView;
  instruments: InstrumentView[];
  orderController: OpenPositionController;
  marketDataConnected: boolean;
  marketDataMode: string;
  depositUiEnabled: boolean;
  marginWarningPercent: number;
  activeSymbol: string;
  onSwitchInstrument: (symbol: string) => void;
  onOpenTrade: (side?: PositionSide | null) => void;
  initialSide: PositionSide | null;
}) {
  const [marketView, setMarketView] = useState<FlatMarketView>("book");
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [dockOpen, setDockOpen] = useState(false);
  const [dockHeight, setDockHeight] = useState(190);
  const mobileOrderRef = useRef<HTMLDivElement>(null);
  const dockDragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  useEffect(() => {
    const onView = (event: Event) => {
      const next = (event as CustomEvent<FlatMarketView>).detail;
      if (next === "book" || next === "recent" || next === "depth") setMarketView(next);
    };
    window.addEventListener("blckforest:flat-market-view", onView);
    return () => window.removeEventListener("blckforest:flat-market-view", onView);
  }, []);

  useEffect(() => {
    const stored = window.localStorage.getItem("blckforest:dock");
    setDockOpen(stored === "open");
  }, []);

  const toggleDock = () => {
    setDockOpen((open) => {
      window.localStorage.setItem("blckforest:dock", open ? "collapsed" : "open");
      return !open;
    });
  };

  const startDockDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dockOpen) return;
    dockDragRef.current = { startY: event.clientY, startHeight: dockHeight };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const resizeDock = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dockDragRef.current;
    if (!drag) return;
    const next = Math.min(420, Math.max(140, drag.startHeight + drag.startY - event.clientY));
    setDockHeight(next);
  };

  const finishDockDrag = () => {
    dockDragRef.current = null;
  };

  const dockKeyResize = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    setDockHeight((height) => Math.min(420, Math.max(140, height + (event.key === "ArrowUp" ? 16 : -16))));
  };

  const openMobileTrade = (side: PositionSide | null = null) => {
    onOpenTrade(side);
    window.requestAnimationFrame(() => mobileOrderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div data-flat-workspace="true" className="trade-workspace terminal-ui flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-canvas">
      <AccountBar depositUiEnabled={depositUiEnabled} />
      <div
        className="flat2027-grid grid min-h-0 flex-1 grid-cols-[52px_minmax(0,1fr)_620px] grid-rows-[52px_minmax(0,1fr)_190px] bg-panel max-[1399px]:grid-cols-[52px_minmax(0,1fr)_520px]"
        style={{ gridTemplateRows: `52px minmax(0,1fr) ${dockOpen ? dockHeight : 40}px` }}
      >
        <aside className="flat2027-rail row-span-3 flex min-h-0 flex-col items-center gap-1 border-r border-border-soft bg-panel py-2">
          <button type="button" aria-label="Chart" title="Chart" className="flex size-9 items-center justify-center text-brand">
            <CandlestickChart size={17} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" aria-label="Search markets" title="Search markets" onClick={() => setSwitcherOpen(true)} className="flex size-9 items-center justify-center text-text-muted hover:text-text">
            <Search size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" aria-label="Order book" title="Order book" onClick={() => setMarketView("book")} className="flex size-9 items-center justify-center text-text-muted hover:text-text">
            <BookOpen size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" aria-label="Recent trades" title="Recent trades" onClick={() => setMarketView("recent")} className="flex size-9 items-center justify-center text-text-muted hover:text-text">
            <ListOrdered size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" aria-label="Market depth" title="Market depth" onClick={() => setMarketView("depth")} className="flex size-9 items-center justify-center text-text-muted hover:text-text">
            <Layers3 size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" aria-label="Positions" title="Positions" onClick={toggleDock} className="flex size-9 items-center justify-center text-text-muted hover:text-text">
            <PanelLeftOpen size={16} strokeWidth={1.8} aria-hidden />
          </button>
          <button type="button" aria-label="Account" title="Account" onClick={() => window.location.assign("/account")} className="mt-auto flex size-9 items-center justify-center text-text-muted hover:text-text">
            <UserRound size={16} strokeWidth={1.8} aria-hidden />
          </button>
        </aside>

        <header className="flat2027-header col-start-2 col-end-4 row-start-1 flex items-center border-b border-border-soft bg-panel px-3">
          <span className="text-sm font-bold">{instrument.symbol}</span>
          <span className="ml-2 text-xs text-text-muted">{instrument.name}</span>
          <span className="ml-auto text-lg font-semibold tabular-nums">{instrument.mid?.toLocaleString("en-US", { minimumFractionDigits: instrument.digits, maximumFractionDigits: instrument.digits })}</span>
        </header>

        <main id="main-content" tabIndex={-1} className="flat2027-chart col-start-2 row-start-2 min-h-0 min-w-0 border-r border-border-soft">
          <ChartPanel instrument={instrument} onSwitchInstrument={() => setSwitcherOpen(true)} onOpenTrade={openMobileTrade} />
        </main>

        <section aria-label="Market workspace" className="flat2027-market-ticket col-start-3 row-start-2 flex min-h-0 min-w-0 border-r border-border-soft bg-canvas">
          <div className="flex w-70 shrink-0 flex-col border-r border-border-soft max-[1399px]:w-50">
            <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border-soft px-1">
              {(["book", "recent", "depth"] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={marketView === view}
                  onClick={() => setMarketView(view)}
                  className={cn(
                    "h-7 flex-1 border-0 px-1 text-[10px] font-semibold uppercase tracking-wide",
                    marketView === view ? "bg-brand-soft text-brand" : "bg-panel-2 text-text-muted",
                  )}
                >
                  {view === "book" ? "Order book" : view === "recent" ? "Recent" : "Depth"}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <MarketMarkers instrument={instrument} marketDataConnected={marketDataConnected} view={marketView} />
            </div>
          </div>
          <div className="flex min-h-0 w-85 shrink-0 bg-panel max-[1399px]:w-80">
            <TradePanel instrument={instrument} orderController={orderController} marketDataConnected={marketDataConnected} initialSide={initialSide} onSwitchInstrument={() => setSwitcherOpen(true)} />
          </div>
        </section>

        <section className="flat2027-footer col-start-2 col-end-4 row-start-3 min-h-0 border-t border-border-soft bg-panel">
          {dockOpen && (
            <div
              role="separator"
              aria-label="Resize positions dock"
              aria-orientation="horizontal"
              tabIndex={0}
              onPointerDown={startDockDrag}
              onPointerMove={resizeDock}
              onPointerUp={finishDockDrag}
              onPointerCancel={finishDockDrag}
              onKeyDown={dockKeyResize}
              className="flex h-1 cursor-row-resize touch-none items-center justify-center bg-panel-2"
            />
          )}
          <PositionsTable instruments={instruments} collapsed={!dockOpen} onToggleCollapsed={toggleDock} />
        </section>
      </div>

      <div ref={mobileOrderRef} data-flat-mobile-order="true" className="flat2027-mobile-order hidden">
        <TradePanel instrument={instrument} orderController={orderController} marketDataConnected={marketDataConnected} initialSide={initialSide} onSwitchInstrument={() => setSwitcherOpen(true)} />
      </div>

      <InstrumentMarketStatus placement="footer" instrument={instrument} marketDataMode={marketDataMode} wsStatus={marketDataConnected ? "open" : "closed"} onOpenInstrumentSwitcher={() => setSwitcherOpen(true)} />
      <MobileTabBar marginWarningPercent={marginWarningPercent} marketDataMode={marketDataMode} onOpenInstrumentSwitcher={() => setSwitcherOpen(true)} onOpenTrade={() => openMobileTrade()} />
      <InstrumentSwitcherSheet open={switcherOpen} onOpenChange={setSwitcherOpen} activeSymbol={activeSymbol} onSelect={onSwitchInstrument} />
    </div>
  );
}
