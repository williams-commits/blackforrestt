"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, BookOpen, CandlestickChart, Layers3, ListOrdered } from "lucide-react";
import type { OpenPositionController } from "@/hooks/useOpenPosition";
import type { InstrumentView, PositionSide } from "@/lib/types";
import { cn } from "@/lib/utils";
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from "@/components/ui/Tabs";
import { MarketMarkers } from "./MarketMarkers";
import { TradePanel } from "./TradePanel";

type WorkspaceTab = "market" | "book" | "recent" | "depth" | "trade";
type FlatMarketView = "book" | "recent" | "depth";

export function TradingSideWorkspace({
  instrument,
  orderController,
  marketDataConnected,
  initialSide = null,
  onSwitchInstrument,
  compactNavigation = false,
  className,
}: {
  instrument: InstrumentView;
  orderController: OpenPositionController;
  marketDataConnected: boolean;
  initialSide?: PositionSide | null;
  onSwitchInstrument?: () => void;
  compactNavigation?: boolean;
  className?: string;
}) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("trade");
  const [flatMarketView, setFlatMarketView] = useState<FlatMarketView>("book");

  useEffect(() => {
    const onFlatView = (event: Event) => {
      const next = (event as CustomEvent<FlatMarketView>).detail;
      if (next === "book" || next === "recent" || next === "depth") setFlatMarketView(next);
    };
    window.addEventListener("blckforest:flat-market-view", onFlatView);
    return () => window.removeEventListener("blckforest:flat-market-view", onFlatView);
  }, []);

  return (
    <>
    <TabsRoot
      data-desktop-tabs={!compactNavigation ? "true" : undefined}
      orientation={compactNavigation ? "horizontal" : "vertical"}
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as WorkspaceTab)}
      className={cn(
        "min-h-0 min-w-0 w-full flex-1 self-stretch gap-0 overflow-hidden",
        compactNavigation ? "flex-col" : "flex-row",
        className,
      )}
    >
      <TabsList
        variant="default"
        aria-label="Trading"
        className={cn(
          "shrink-0 rounded-none bg-panel",
          compactNavigation
            ? "h-11 w-full self-auto justify-around gap-1 border-b border-border-soft px-3 py-1"
            : "h-full w-14 self-stretch justify-start gap-2 border-r border-border-soft px-2 py-3",
        )}
      >
        <TabsTrigger
          value="market"
          aria-label="Market overview"
          title="Market overview"
          className={cn(
            "h-10 rounded-lg p-0 text-text-faint hover:bg-panel-2 data-[state=active]:bg-brand-soft data-[state=active]:text-brand",
            compactNavigation
              ? "w-auto flex-1 justify-center"
              : "w-10 flex-none justify-center data-[orientation=vertical]:justify-center",
          )}
        >
          <CandlestickChart size={17} strokeWidth={1.8} aria-hidden />
        </TabsTrigger>
        <TabsTrigger
          value="book"
          aria-label="Order book"
          title="Order book"
          className={cn(
            "h-10 rounded-lg p-0 text-text-faint hover:bg-panel-2 data-[state=active]:bg-brand-soft data-[state=active]:text-brand",
            compactNavigation
              ? "w-auto flex-1 justify-center"
              : "w-10 flex-none justify-center data-[orientation=vertical]:justify-center",
          )}
        >
          <BookOpen size={17} strokeWidth={1.8} aria-hidden />
        </TabsTrigger>
        <TabsTrigger
          value="recent"
          data-flat-only="true"
          aria-label="Recent trades"
          title="Recent trades"
          className={cn(
            "h-10 rounded-lg p-0 text-text-faint hover:bg-panel-2 data-[state=active]:bg-brand-soft data-[state=active]:text-brand",
            compactNavigation
              ? "w-auto flex-1 justify-center"
              : "w-10 flex-none justify-center data-[orientation=vertical]:justify-center",
          )}
        >
          <ListOrdered size={17} strokeWidth={1.8} aria-hidden />
        </TabsTrigger>
        <TabsTrigger
          value="depth"
          data-flat-only="true"
          aria-label="Market depth"
          title="Market depth"
          className={cn(
            "h-10 rounded-lg p-0 text-text-faint hover:bg-panel-2 data-[state=active]:bg-brand-soft data-[state=active]:text-brand",
            compactNavigation
              ? "w-auto flex-1 justify-center"
              : "w-10 flex-none justify-center data-[orientation=vertical]:justify-center",
          )}
        >
          <Layers3 size={17} strokeWidth={1.8} aria-hidden />
        </TabsTrigger>
        <TabsTrigger
          value="trade"
          aria-label="Trade ticket"
          title="Trade ticket"
          className={cn(
            "h-10 rounded-lg p-0 text-text-faint hover:bg-panel-2 data-[state=active]:bg-brand-soft data-[state=active]:text-brand",
            compactNavigation
              ? "w-auto flex-1 justify-center"
              : "w-10 flex-none justify-center data-[orientation=vertical]:justify-center",
          )}
        >
          <ArrowLeftRight size={17} strokeWidth={1.8} aria-hidden />
        </TabsTrigger>
      </TabsList>

      <TabsContent forceMount value="market" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <MarketMarkers
          instrument={instrument}
          marketDataConnected={marketDataConnected}
          view="market"
        />
      </TabsContent>

      <TabsContent forceMount value="book" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <MarketMarkers
          instrument={instrument}
          marketDataConnected={marketDataConnected}
          view="book"
        />
      </TabsContent>

      <TabsContent forceMount value="recent" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <MarketMarkers
          instrument={instrument}
          marketDataConnected={marketDataConnected}
          view="recent"
        />
      </TabsContent>

      <TabsContent forceMount value="depth" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <MarketMarkers
          instrument={instrument}
          marketDataConnected={marketDataConnected}
          view="depth"
        />
      </TabsContent>

      <TabsContent forceMount value="trade" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <TradePanel
          instrument={instrument}
          orderController={orderController}
          marketDataConnected={marketDataConnected}
          initialSide={initialSide}
          onSwitchInstrument={onSwitchInstrument}
        />
      </TabsContent>
    </TabsRoot>
    {!compactNavigation && (
      <div data-flat-desktop="true" className="hidden h-full min-h-0 w-full flex-row overflow-hidden">
        <section aria-label="Flat 2027 market workspace" className="flex h-full w-70 shrink-0 flex-col border-r border-border-soft bg-canvas">
          <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border-soft px-2">
            {(["book", "recent", "depth"] as const).map((view) => (
              <button
                key={view}
                type="button"
                onClick={() => setFlatMarketView(view)}
                aria-pressed={flatMarketView === view}
                className={cn(
                  "h-7 flex-1 border-0 px-1 text-[10px] font-semibold uppercase tracking-wide",
                  flatMarketView === view
                    ? "bg-brand-soft text-brand"
                    : "bg-panel-2 text-text-muted hover:text-text",
                )}
              >
                {view === "book" ? "Order book" : view === "recent" ? "Recent" : "Depth"}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <MarketMarkers
              instrument={instrument}
              marketDataConnected={marketDataConnected}
              view={flatMarketView}
            />
          </div>
        </section>
        <section aria-label="Flat 2027 order ticket" className="flex h-full w-85 shrink-0 flex-col bg-panel">
          <TradePanel
            instrument={instrument}
            orderController={orderController}
            marketDataConnected={marketDataConnected}
            initialSide={initialSide}
            onSwitchInstrument={onSwitchInstrument}
          />
        </section>
      </div>
    )}
    </>
  );
}
