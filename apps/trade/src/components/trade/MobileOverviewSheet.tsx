"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { AccountMetrics } from "@/components/trade/AccountMetrics";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/Skeleton";
import { useForexSocket } from "@/hooks/useForexSocket";
import { useForexStore } from "@/lib/store";
import type { InstrumentView, MarketDataStatus } from "@/lib/types";
import { DEFAULT_MARKET_DATA_INTERVAL } from "@/lib/types";
import { socket, type SocketStatus } from "@/lib/ws/client";
import { InstrumentMarketStatus } from "./InstrumentMarketStatus";

const MARKET_DATA_STATUSES = new Set([
  "FRESH",
  "DELAYED",
  "STALE",
  "UNAVAILABLE",
  "MARKET_CLOSED",
  "UNKNOWN",
  "SIMULATED",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMarketDataStatus(value: unknown): value is MarketDataStatus {
  return typeof value === "string" && MARKET_DATA_STATUSES.has(value);
}

function isInstrumentView(value: unknown): value is InstrumentView {
  if (!isRecord(value) || !isRecord(value.marketData)) return false;

  return typeof value.symbol === "string"
    && typeof value.name === "string"
    && typeof value.digits === "number"
    && typeof value.bid === "number"
    && typeof value.ask === "number"
    && typeof value.mid === "number"
    && (typeof value.marketData.provider === "string" || value.marketData.provider === null)
    && (typeof value.marketData.current_price === "number" || value.marketData.current_price === null)
    && (typeof value.marketData.provider_timestamp === "number" || value.marketData.provider_timestamp === null)
    && isMarketDataStatus(value.marketData.data_status);
}

function MobileOverviewMarketSubscription({ symbol }: { symbol: string }) {
  useForexSocket(symbol, DEFAULT_MARKET_DATA_INTERVAL);
  return null;
}

export function MobileOverviewSheet({
  open,
  onOpenChange,
  pathname,
  marginWarningPercent = 125,
  marketDataMode,
  onOpenInstrumentSwitcher,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pathname: string;
  marginWarningPercent?: number;
  marketDataMode?: string;
  onOpenInstrumentSwitcher?: () => void;
}) {
  const instruments = useForexStore((state) => state.instruments);
  const symbol = useForexStore((state) => state.symbol);
  const applyInstruments = useForexStore((state) => state.applyInstruments);
  const setMarket = useForexStore((state) => state.setMarket);
  const activeInstrument = instruments.find((item) => item.symbol.toUpperCase() === symbol?.toUpperCase())
    ?? instruments[0]
    ?? null;
  const [socketStatus, setSocketStatus] = useState<SocketStatus>(socket.status);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<{ message: string; retryable: boolean } | null>(null);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const hasRouteMarketSocket = pathname === "/markets"
    || pathname === "/spot"
    || pathname.startsWith("/spot/")
    || pathname === "/trade"
    || pathname.startsWith("/trade/");

  useEffect(() => socket.onStatus(setSocketStatus), []);

  useEffect(() => {
    if (!open || activeInstrument) return;

    const controller = new AbortController();
    setCatalogLoading(true);
    setCatalogError(null);

    const loadCatalog = async () => {
      try {
        const response = await fetch("/api/market/instruments", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`/api/market/instruments returned HTTP ${response.status}`);
        }

        const payload: unknown = await response.json();
        if (!isRecord(payload) || !Array.isArray(payload.instruments) || !payload.instruments.every(isInstrumentView)) {
          throw new Error("Market catalog response is invalid.");
        }
        if (payload.instruments.length === 0) {
          setCatalogError({ message: "No market instruments are currently available.", retryable: false });
          return;
        }

        const catalog = payload.instruments;
        const selectedSymbol = useForexStore.getState().symbol;
        if (!selectedSymbol || !catalog.some((item) => item.symbol.toUpperCase() === selectedSymbol.toUpperCase())) {
          setMarket(catalog[0].symbol, DEFAULT_MARKET_DATA_INTERVAL);
        }
        applyInstruments(catalog);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load market overview instruments.", error);
        setCatalogError({ message: "Market information could not be loaded. Please try again.", retryable: true });
      } finally {
        if (!controller.signal.aborted) setCatalogLoading(false);
      }
    };

    void loadCatalog();
    return () => controller.abort();
  }, [activeInstrument, applyInstruments, catalogRetry, open, setMarket]);

  return (
    <>
      {open && !hasRouteMarketSocket && activeInstrument && (
        <MobileOverviewMarketSubscription symbol={activeInstrument.symbol} />
      )}
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side="bottom"
          className="terminal-ui max-h-[85dvh] gap-0 rounded-t-2xl border-t border-border-soft p-0 md:hidden"
        >
          <SheetHeader className="shrink-0 border-b border-border-soft px-4 py-3">
            <SheetTitle>Market &amp; account</SheetTitle>
            <SheetDescription>Current instrument status, quote, and account metrics.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
            {activeInstrument && (
              <InstrumentMarketStatus
                placement="panel"
                instrument={activeInstrument}
                marketDataMode={activeInstrument.marketData.provider ?? marketDataMode ?? "unknown"}
                wsStatus={socketStatus}
                onOpenInstrumentSwitcher={onOpenInstrumentSwitcher
                  ? () => {
                    onOpenChange(false);
                    onOpenInstrumentSwitcher();
                  }
                  : undefined}
              />
            )}
            {catalogLoading && (
              <div role="status" aria-label="Loading market information" className="flex flex-col gap-2">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            )}
            {catalogError && (
              <Alert tone={catalogError.retryable ? "err" : "info"}>
                <div className="flex items-center justify-between gap-3">
                  <span>{catalogError.message}</span>
                  {catalogError.retryable && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setCatalogRetry((retry) => retry + 1)}
                    >
                      <RefreshCw data-icon="inline-start" />
                      Retry
                    </Button>
                  )}
                </div>
              </Alert>
            )}
            <AccountMetrics layout="panel" marginWarningPercent={marginWarningPercent} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
