"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen, Ellipsis } from "lucide-react";
import { useForexSocket } from "@/hooks/useForexSocket";
import { useForexStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { DEFAULT_MARKET_DATA_INTERVAL, type InstrumentView, type PositionSide } from "@/lib/types";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { hasUsableMarketPrice } from "@/lib/marketFreshness";
import { marketHoursForSymbol } from "@/lib/marketHours";
import { fmtPrice } from "@/lib/format";
import { useOpenPosition } from "@/hooks/useOpenPosition";
import { AccountBar } from "./AccountBar";
import { ChartPanel } from "./ChartPanel";
import { TradingSideWorkspace } from "./TradingSideWorkspace";
import { PositionsTable } from "./PositionsTable";
import { InstrumentSelector } from "./InstrumentSelector";
import { InstrumentSwitcherSheet } from "./InstrumentSwitcherSheet";
import { MobileTabBar, OPEN_ORDER_EVENT, consumeOpenOrderFlag, rememberMobileSymbol } from "./MobileTabBar";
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
const MIN_DOCK_HEIGHT = 144;
const DEFAULT_DOCK_HEIGHT = 280;
const MIN_MOBILE_DOCK_HEIGHT = 144;
const DEFAULT_MOBILE_DOCK_HEIGHT = 260;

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
  const [tradeSide, setTradeSide] = useState<PositionSide | null>(null);
  const [watchlistOpen, setWatchlistOpen] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [mobileDockOpen, setMobileDockOpen] = useState(false);
  const [dockHeight, setDockHeight] = useState(DEFAULT_DOCK_HEIGHT);
  const [mobileDockHeight, setMobileDockHeight] = useState(DEFAULT_MOBILE_DOCK_HEIGHT);
  const [viewportHeight, setViewportHeight] = useState(900);
  const [isPhone, setIsPhone] = useState(false);
  const dockHeightRef = useRef(DEFAULT_DOCK_HEIGHT);
  const mobileDockHeightRef = useRef(DEFAULT_MOBILE_DOCK_HEIGHT);
  const dockResizeRef = useRef<{ startY: number; startHeight: number; isPhone: boolean } | null>(null);
  const dockExpanded = isPhone ? mobileDockOpen : dockOpen;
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

  // Keep the mobile dock independent: it defaults to a compact chart-first
  // peek without changing the saved desktop workspace preference.
  useEffect(() => {
    const storedWatchlist = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (storedWatchlist != null) setWatchlistOpen(storedWatchlist !== "collapsed");
    const storedDock = window.localStorage.getItem(DOCK_STORAGE_KEY);
    if (storedDock != null) setDockOpen(storedDock !== "collapsed");
    const storedHeight = Number(window.localStorage.getItem(DOCK_HEIGHT_STORAGE_KEY));
    if (Number.isFinite(storedHeight) && storedHeight >= MIN_DOCK_HEIGHT) {
      dockHeightRef.current = storedHeight;
      setDockHeight(storedHeight);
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
    const maxHeight = Math.max(MIN_DOCK_HEIGHT, Math.floor(window.innerHeight * 0.55));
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
        instrument={activeInstrument}
        marketDataMode={marketDataMode}
        wsStatus={status}
        onOpenInstrumentSwitcher={() => setSwitcherOpen(true)}
        depositUiEnabled={depositUiEnabled}
        disabledPaymentMethods={disabledPaymentMethods}
        walletAddresses={walletAddresses}
        marginWarningPercent={marginWarningPercent}
      />
      <MarketUnavailableNotice
        instrument={activeInstrument}
        onSwitchAsset={() => setSwitcherOpen(true)}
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
            marketDataConnected={status === "open"}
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
            : "h-14 md:h-9",
        )}
        style={{
          "--dock-height": `${dockHeight}px`,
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
              Math.floor(viewportHeight * (isPhone ? 0.52 : 0.55)),
            )}
            aria-valuenow={isPhone ? displayedMobileDockHeight : dockHeight}
            tabIndex={0}
            onPointerDown={(event) => {
              dockResizeRef.current = {
                startY: event.clientY,
                startHeight: isPhone ? displayedMobileDockHeight : dockHeight,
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
                const maxHeight = Math.max(MIN_DOCK_HEIGHT, Math.floor(window.innerHeight * 0.55));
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

function MarketUnavailableNotice({
  instrument,
  onSwitchAsset,
}: {
  instrument: InstrumentView;
  onSwitchAsset: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const marketHours = marketHoursForSymbol(
    instrument.symbol,
    now,
    instrument.marketData.provider_timestamp ?? 0,
    instrument.marketData.fresh_after_ms,
  );
  const unavailable =
    instrument.marketData.data_status === "UNAVAILABLE" ||
    marketHours.state === "WAITING_FOR_QUOTE";
  if (!unavailable) return null;

  const hasLastMark = hasUsableMarketPrice(instrument.marketData);

  return (
    <Alert tone="err" className="mx-1 my-1 w-auto shrink-0 overflow-hidden rounded-xl border border-rose-200/80 bg-linear-to-r from-rose-50 via-white to-amber-50 px-4 py-1 shadow-sm dark:border-rose-900/50 dark:from-rose-950/30 dark:via-background dark:to-amber-950/20">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-rose-500 ring-4 ring-rose-100 dark:ring-rose-900/50 animate-pulse" aria-hidden="true" />
          <div className="min-w-0">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-700 dark:text-rose-300">
              Market status · {instrument.symbol}
            </p>
            <p className="font-semibold leading-tight">
              {hasLastMark ? `No fresh quote for ${instrument.symbol}` : `Market data unavailable for ${instrument.symbol}`}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {hasLastMark
              ? `Last known mark ${fmtPrice(instrument.marketData.current_price, instrument.digits)} may be stale. Review any order; closing at a last-known mark requires confirmation.`
              : "No valid quote is available, so new orders are paused. Open positions remain visible and are not closed automatically."}
            </p>
          </div>
        </div>
        <Button type="button" size="sm" variant="outline" className="shrink-0 border-rose-200 bg-white/80 shadow-sm transition-colors hover:border-rose-300 hover:bg-rose-50 dark:border-rose-800 dark:bg-background/70 dark:hover:bg-rose-950/40" onClick={onSwitchAsset}>
          <Ellipsis size={16} className="mr-1" aria-hidden />
          Switch asset
        </Button>
      </div>
    </Alert>
  );
}
