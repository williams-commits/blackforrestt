"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Ellipsis } from "lucide-react";
import { useForexSocket } from "@/hooks/useForexSocket";
import { useForexStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { DEFAULT_MARKET_DATA_INTERVAL, type InstrumentView, type PositionSide } from "@/lib/types";
import { useOpenPosition } from "@/hooks/useOpenPosition";
import { AccountBar } from "./AccountBar";
import { AccountMetrics } from "./AccountMetrics";
import { InstrumentMarketStatus } from "./InstrumentMarketStatus";
import { ChartPanel } from "./ChartPanel";
import { TradingSideWorkspace } from "./TradingSideWorkspace";
import { PositionsTable } from "./PositionsTable";
import { InstrumentSelector } from "./InstrumentSelector";
import { InstrumentSwitcherSheet } from "./InstrumentSwitcherSheet";
import {
  MobileTabBar,
  OPEN_ORDER_EVENT,
  OPEN_OVERVIEW_EVENT,
  consumeOpenOrderFlag,
  consumeOpenOverviewFlag,
  rememberMobileSymbol,
} from "./MobileTabBar";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { WalletAddressEntry } from "@/server/userSettings";

interface Props {
  instrument: InstrumentView;
  instruments: InstrumentView[];
  marketDataMode: string;
  depositUiEnabled?: boolean;
  disabledPaymentMethods?: string[];
  walletAddresses?: WalletAddressEntry[];
  /** Equity/margin ratio that marks the margin warning (settings → env default 125). */
  marginWarningPercent?: number;
}

const WATCHLIST_STORAGE_KEY = "blckforest:watchlist";
const DOCK_STORAGE_KEY = "blckforest:dock";
const DOCK_HEIGHT_STORAGE_KEY = "blckforest:dock-height";
const MOBILE_DOCK_STORAGE_KEY = "blckforest:mobile-dock";
const MOBILE_DOCK_HEIGHT_STORAGE_KEY = "blckforest:mobile-dock-height";
const MIN_DOCK_HEIGHT = 200;
const DEFAULT_DOCK_HEIGHT = 224;
const MAX_DOCK_HEIGHT_RATIO = 0.35;
const MIN_MOBILE_DOCK_HEIGHT = 144;
const DEFAULT_MOBILE_DOCK_HEIGHT = 260;

const maxDockHeightForViewport = (height: number) =>
  Math.max(MIN_DOCK_HEIGHT, Math.floor(height * MAX_DOCK_HEIGHT_RATIO));

/** Responsive trading workspace with a persistent desktop order ticket and a
 *  right-side mobile ticket, sharing one submission controller. */
export function Dashboard({
  instrument,
  instruments,
  marketDataMode,
  depositUiEnabled = true,
  disabledPaymentMethods = [],
  walletAddresses = [],
  marginWarningPercent = 125,
}: Props) {
  const applyInstruments = useForexStore((state) => state.applyInstruments);
  const storeInstruments = useForexStore((state) => state.instruments);
  const instrumentCatalogLoaded = useForexStore((state) => state.instrumentCatalogLoaded);
  const liveInstruments = instrumentCatalogLoaded ? storeInstruments : instruments;
  const orderController = useOpenPosition();

  // In-place instrument switching: the route symbol seeds the workspace, but
  // selecting another instrument only swaps market data (store resubscribes)
  // — same view, preserved dock/watchlist state, no navigation. The URL is
  // silently replaced so refresh/share/deep links keep working.
  const [activeSymbol, setActiveSymbol] = useState(instrument.symbol);
  const activeInstrument =
    liveInstruments.find((i) => i.symbol.toUpperCase() === activeSymbol.toUpperCase()) ??
    liveInstruments[0] ??
    instrument;
  const noMarketsAvailable = instrumentCatalogLoaded && liveInstruments.length === 0;
  const { status } = useForexSocket(
    noMarketsAvailable ? "" : activeInstrument.symbol,
    DEFAULT_MARKET_DATA_INTERVAL,
  );

  useEffect(() => {
    if (noMarketsAvailable) return;
    document.title = `${activeInstrument.symbol.toUpperCase()} Chart`;
  }, [activeInstrument.symbol, noMarketsAvailable]);

  const switchInstrument = (symbol: string) => {
    if (symbol === activeInstrument.symbol) return;
    setActiveSymbol(symbol);
    setSwitcherOpen(false);
    try {
      const url = new URL(window.location.href);
      url.pathname = `/trade/${symbol}`;
      url.searchParams.delete("tf");
      window.history.replaceState(null, "", url.toString());
    } catch { /* non-critical */ }
  };
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [tradeSide, setTradeSide] = useState<PositionSide | null>(null);
  const [watchlistOpen, setWatchlistOpen] = useState(true);
  const [dockOpen, setDockOpen] = useState(false);
  const [mobileDockOpen, setMobileDockOpen] = useState(false);
  const [dockHeight, setDockHeight] = useState(DEFAULT_DOCK_HEIGHT);
  const [mobileDockHeight, setMobileDockHeight] = useState(DEFAULT_MOBILE_DOCK_HEIGHT);
  const [viewportHeight, setViewportHeight] = useState(900);
  const [isPhone, setIsPhone] = useState(false);
  const dockHeightRef = useRef(DEFAULT_DOCK_HEIGHT);
  const mobileDockHeightRef = useRef(DEFAULT_MOBILE_DOCK_HEIGHT);
  const dockResizeRef = useRef<{ startY: number; startHeight: number; isPhone: boolean } | null>(null);
  const dockExpanded = isPhone ? mobileDockOpen : dockOpen;
  const maxDockHeight = maxDockHeightForViewport(viewportHeight);
  const displayedDockHeight = Math.min(dockHeight, maxDockHeight);
  const mobileDockMaxHeight = Math.max(MIN_MOBILE_DOCK_HEIGHT, Math.floor(viewportHeight * 0.52));
  const displayedMobileDockHeight = Math.min(mobileDockHeight, mobileDockMaxHeight);

  const openTrade = useCallback((side: PositionSide | null = null) => {
    setTradeSide(side);
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    setTradeOpen(true);
  }, []);

  useEffect(() => {
    const phoneMedia = window.matchMedia("(max-width: 767px)");
    const updateViewport = () => {
      setIsPhone(phoneMedia.matches);
      setViewportHeight(window.innerHeight);
    };
    updateViewport();
    phoneMedia.addEventListener("change", updateViewport);
    window.addEventListener("resize", updateViewport);
    return () => {
      phoneMedia.removeEventListener("change", updateViewport);
      window.removeEventListener("resize", updateViewport);
    };
  }, []);

  // Hydrate the watchlist from the server-resolved list so the rail renders
  // real instruments immediately; the socket's live list replaces it on connect.
  useEffect(() => {
    if (!useForexStore.getState().instrumentCatalogLoaded && instruments.length > 0) {
      applyInstruments(instruments);
    }
  }, [instruments, applyInstruments]);

  useEffect(() => {
    if (
      instrumentCatalogLoaded &&
      liveInstruments.length > 0 &&
      !liveInstruments.some((item) => item.symbol.toUpperCase() === activeSymbol.toUpperCase())
    ) {
      setActiveSymbol(liveInstruments[0].symbol);
    }
  }, [activeSymbol, instrumentCatalogLoaded, liveInstruments]);

  // The mobile tab bar's Trade destination returns to the live symbol.
  useEffect(() => {
    if (noMarketsAvailable) return;
    rememberMobileSymbol(activeInstrument.symbol);
  }, [activeInstrument.symbol, noMarketsAvailable]);

  // The Trade destination in the mobile tab bar opens the same ticket drawer
  // as the chart's Buy/Sell actions.
  useEffect(() => {
    if (consumeOpenOrderFlag()) openTrade();
    const onOpenOrder = () => openTrade();
    window.addEventListener(OPEN_ORDER_EVENT, onOpenOrder);
    return () => window.removeEventListener(OPEN_ORDER_EVENT, onOpenOrder);
  }, [openTrade]);

  useEffect(() => {
    if (consumeOpenOverviewFlag()) setOverviewOpen(true);
    const onOpenOverview = () => setOverviewOpen(true);
    window.addEventListener(OPEN_OVERVIEW_EVENT, onOpenOverview);
    return () => window.removeEventListener(OPEN_OVERVIEW_EVENT, onOpenOverview);
  }, []);

  // Keep the mobile dock independent: it defaults to a compact chart-first
  // peek without changing the saved desktop workspace preference.
  useEffect(() => {
    const storedWatchlist = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (storedWatchlist != null) setWatchlistOpen(storedWatchlist !== "collapsed");
    const storedDock = window.localStorage.getItem(DOCK_STORAGE_KEY);
    if (storedDock != null) setDockOpen(storedDock !== "collapsed");
    const storedHeight = Number(window.localStorage.getItem(DOCK_HEIGHT_STORAGE_KEY));
    if (Number.isFinite(storedHeight) && storedHeight >= MIN_DOCK_HEIGHT) {
      const restoredHeight = Math.min(storedHeight, maxDockHeightForViewport(window.innerHeight));
      dockHeightRef.current = restoredHeight;
      setDockHeight(restoredHeight);
    }
    const storedMobileDock = window.localStorage.getItem(MOBILE_DOCK_STORAGE_KEY);
    if (storedMobileDock != null) setMobileDockOpen(storedMobileDock === "open");
    const storedMobileHeight = Number(window.localStorage.getItem(MOBILE_DOCK_HEIGHT_STORAGE_KEY));
    if (Number.isFinite(storedMobileHeight) && storedMobileHeight >= MIN_MOBILE_DOCK_HEIGHT) {
      mobileDockHeightRef.current = storedMobileHeight;
      setMobileDockHeight(storedMobileHeight);
    }
  }, []);

  const closeTrade = (open: boolean) => {
    setTradeOpen(open);
    if (!open) setTradeSide(null);
  };

  const resizeDock = (clientY: number) => {
    const drag = dockResizeRef.current;
    if (!drag) return;
    if (drag.isPhone) {
      const maxHeight = Math.max(MIN_MOBILE_DOCK_HEIGHT, Math.floor(window.innerHeight * 0.52));
      const nextHeight = Math.min(maxHeight, Math.max(56, drag.startHeight + drag.startY - clientY));
      mobileDockHeightRef.current = nextHeight;
      setMobileDockHeight(nextHeight);
      return;
    }
    const maxHeight = maxDockHeightForViewport(window.innerHeight);
    const nextHeight = Math.min(maxHeight, Math.max(MIN_DOCK_HEIGHT, drag.startHeight + drag.startY - clientY));
    dockHeightRef.current = nextHeight;
    setDockHeight(nextHeight);
  };

  const finishDockResize = () => {
    const drag = dockResizeRef.current;
    if (!drag) return;
    dockResizeRef.current = null;
    if (drag.isPhone) {
      const expanded = mobileDockHeightRef.current >= MIN_MOBILE_DOCK_HEIGHT;
      setMobileDockOpen(expanded);
      window.localStorage.setItem(MOBILE_DOCK_STORAGE_KEY, expanded ? "open" : "collapsed");
      if (expanded) {
        window.localStorage.setItem(MOBILE_DOCK_HEIGHT_STORAGE_KEY, String(mobileDockHeightRef.current));
      } else {
        mobileDockHeightRef.current = drag.startHeight;
        setMobileDockHeight(drag.startHeight);
      }
      return;
    }
    window.localStorage.setItem(DOCK_HEIGHT_STORAGE_KEY, String(dockHeightRef.current));
  };

  const toggleWatchlist = () => {
    setWatchlistOpen((open) => {
      window.localStorage.setItem(WATCHLIST_STORAGE_KEY, open ? "collapsed" : "open");
      return !open;
    });
  };

  const toggleDock = () => {
    if (isPhone) {
      setMobileDockOpen((open) => {
        window.localStorage.setItem(MOBILE_DOCK_STORAGE_KEY, open ? "collapsed" : "open");
        return !open;
      });
      return;
    }
    setDockOpen((open) => {
      window.localStorage.setItem(DOCK_STORAGE_KEY, open ? "collapsed" : "open");
      return !open;
    });
  };

  if (noMarketsAvailable) {
    return (
      <main className="terminal-ui flex min-h-dvh items-center justify-center bg-canvas px-6 text-center">
        <p className="max-w-md text-sm text-text-muted">
          No markets are currently selected for display. Existing positions remain available in your account.
        </p>
      </main>
    );
  }

  return (
    <div className="trade-workspace terminal-ui flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-canvas pb-[calc(env(safe-area-inset-bottom)+4.75rem)] md:pb-0 lg:h-screen">
      <AccountBar
        depositUiEnabled={depositUiEnabled}
        disabledPaymentMethods={disabledPaymentMethods}
        walletAddresses={walletAddresses}
      />
      {/* Keep market discovery, charting, and order entry in stable columns on
          desktop; smaller screens open the same ticket in a right-side sheet. */}
      <div
        className={cn(
          "grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-0 bg-panel lg:gap-1",
          watchlistOpen
            ? "lg:grid-cols-[240px_minmax(0,1fr)_340px]"
            : "lg:grid-cols-[2.5rem_minmax(0,1fr)_340px]",
        )}
      >
        {/* Market discovery rail — desktop only; collapses to a slim strip. */}
        <aside className="hidden min-h-0 lg:block">
          {watchlistOpen ? (
            <div className="flex h-full flex-col bg-canvas border-r border-border-soft">
              <InstrumentSelector
                activeSymbol={activeInstrument.symbol}
                onSelect={switchInstrument}
                headerAction={
                  <button
                    type="button"
                    onClick={toggleWatchlist}
                    aria-label="Collapse market watchlist"
                    title="Collapse watchlist"
                    className="rounded p-1 text-text-muted transition-colors hover:bg-panel-3 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
                  >
                    <PanelLeftClose size={14} strokeWidth={2} aria-hidden />
                  </button>
                }
              />
            </div>
          ) : (
            <div className="flex h-full w-full flex-col items-center gap-1 bg-panel py-2">
              <button
                type="button"
                onClick={toggleWatchlist}
                aria-label="Expand market watchlist"
                title="Markets"
                className="rounded p-1.5 text-text-muted transition-colors hover:bg-panel-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
              >
                <PanelLeftOpen size={15} strokeWidth={2} aria-hidden />
              </button>
            </div>
          )}
        </aside>

        <main
          id="main-content"
          tabIndex={-1}
          className="relative min-h-0 min-w-0 py-1"
        >
          <ChartPanel
            instrument={activeInstrument}
            onSwitchInstrument={() => setSwitcherOpen(true)}
            onOpenTrade={openTrade}
          />
        </main>

        <aside aria-label="Trading workspace" className="hidden min-h-0 border-l border-border-soft bg-canvas lg:flex">
          <TradingSideWorkspace
            instrument={activeInstrument}
            orderController={orderController}
            marketDataConnected={status === "open"}
            initialSide={tradeSide}
            onSwitchInstrument={() => setSwitcherOpen(true)}
          />
        </aside>
      </div>

      {/* Desktop dock sizing and mobile peek sizing are persisted separately. */}
      <div
        data-activity-dock
        className={cn(
          "min-w-0 shrink-0 bg-panel transition-[height] duration-200",
          dockExpanded
            ? "h-[min(var(--mobile-dock-height),52dvh)] md:min-h-50 md:h-(--dock-height)"
            : "h-11.5 md:h-10.5",
        )}
        style={{
          "--dock-height": `${displayedDockHeight}px`,
          "--mobile-dock-height": `${mobileDockHeight}px`,
        } as React.CSSProperties}
      >
        {dockExpanded && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize activity dock"
            aria-valuemin={isPhone ? 56 : MIN_DOCK_HEIGHT}
            aria-valuemax={Math.max(
              isPhone ? MIN_MOBILE_DOCK_HEIGHT : MIN_DOCK_HEIGHT,
              isPhone ? Math.floor(viewportHeight * 0.52) : maxDockHeight,
            )}
            aria-valuenow={isPhone ? displayedMobileDockHeight : displayedDockHeight}
            tabIndex={0}
            onPointerDown={(event) => {
              dockResizeRef.current = {
                startY: event.clientY,
                startHeight: isPhone ? displayedMobileDockHeight : displayedDockHeight,
                isPhone,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => resizeDock(event.clientY)}
            onPointerUp={finishDockResize}
            onPointerCancel={finishDockResize}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              const delta = event.key === "ArrowUp" ? 24 : -24;
              if (isPhone) {
                setMobileDockHeight((current) => {
                  const maxHeight = Math.max(MIN_MOBILE_DOCK_HEIGHT, Math.floor(window.innerHeight * 0.52));
                  const next = Math.min(maxHeight, Math.max(MIN_MOBILE_DOCK_HEIGHT, current + delta));
                  mobileDockHeightRef.current = next;
                  window.localStorage.setItem(MOBILE_DOCK_HEIGHT_STORAGE_KEY, String(next));
                  return next;
                });
                return;
              }
              setDockHeight((current) => {
                const maxHeight = maxDockHeightForViewport(window.innerHeight);
                const next = Math.min(maxHeight, Math.max(MIN_DOCK_HEIGHT, current + delta));
                dockHeightRef.current = next;
                window.localStorage.setItem(DOCK_HEIGHT_STORAGE_KEY, String(next));
                return next;
              });
            }}
            className="flex cursor-row-resize touch-none items-center justify-center bg-panel-2 transition-colors hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand md:h-1"
          >
            <Ellipsis size={20} className="text-text-faint/50" aria-hidden />
          </div>
        )}
        <div className={dockExpanded ? "h-[calc(100%-1rem)] md:h-[calc(100%-0.5rem)]" : "h-full"}>
          <PositionsTable instruments={liveInstruments} collapsed={!dockExpanded} onToggleCollapsed={toggleDock} />
        </div>
      </div>

      <InstrumentMarketStatus
        placement="footer"
        instrument={activeInstrument}
        marketDataMode={marketDataMode}
        wsStatus={status}
        onOpenInstrumentSwitcher={() => setSwitcherOpen(true)}
      />

      {/* One order-entry drawer for every screen size. A Buy/Sell shortcut
          opens the ticket with that side highlighted; it never submits. */}
      <Sheet open={tradeOpen} onOpenChange={closeTrade}>
        <SheetContent
          side="right"
          className="inset-y-0 right-0 flex h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-none md:w-92 md:max-w-lg"
        >
          <SheetHeader className="w-full shrink-0 border-b border-border-soft pb-2 pl-4 pr-12 pt-3">
            <SheetTitle>Trading workspace</SheetTitle>
            <SheetDescription>Market context, order book, and order ticket.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
            <TradingSideWorkspace
              instrument={activeInstrument}
              orderController={orderController}
              marketDataConnected={status === "open"}
              initialSide={tradeSide}
              onSwitchInstrument={() => setSwitcherOpen(true)}
              compactNavigation
            />
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={overviewOpen} onOpenChange={setOverviewOpen}>
        <SheetContent
          side="bottom"
          className="terminal-ui max-h-[85dvh] gap-0 rounded-t-2xl border-t border-border-soft p-0 md:hidden"
        >
          <SheetHeader className="shrink-0 border-b border-border-soft px-4 py-3">
            <SheetTitle>Market &amp; account</SheetTitle>
            <SheetDescription>Current instrument status, quote, and account metrics.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
            <InstrumentMarketStatus
              placement="panel"
              instrument={activeInstrument}
              marketDataMode={marketDataMode}
              wsStatus={status}
              onOpenInstrumentSwitcher={() => {
                setOverviewOpen(false);
                setSwitcherOpen(true);
              }}
            />
            <AccountMetrics layout="panel" marginWarningPercent={marginWarningPercent} />
          </div>
        </SheetContent>
      </Sheet>

      <MobileTabBar />

      <InstrumentSwitcherSheet
        open={switcherOpen}
        onOpenChange={setSwitcherOpen}
        activeSymbol={activeInstrument.symbol}
        onSelect={switchInstrument}
      />
    </div>
  );
}
