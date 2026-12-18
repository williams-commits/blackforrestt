"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpLeft, ArrowDownRight, ChevronDown, ChevronRight, Coins, LoaderCircle, RefreshCw, Wallet } from "lucide-react";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/ChipGroup";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/Skeleton";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useForexSocket } from "@/hooks/useForexSocket";
import { useForexStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { DEFAULT_MARKET_DATA_INTERVAL, type Candle, type InstrumentCategory, type MarketDataRecord } from "@/lib/types";
import { InstrumentSelector } from "./InstrumentSelector";

type SpotInstrument = {
  symbol: string;
  name: string;
  category: InstrumentCategory;
  base: string;
  quoteCurrency: string;
  digits: number;
  feeBps: string;
  bidUsd: string | null;
  askUsd: string | null;
  marketStatus: string;
  dataStatus: MarketDataRecord["data_status"] | "UNAVAILABLE";
};

type SpotHolding = {
  symbol: string;
  name: string;
  category: InstrumentCategory;
  quantity: string;
  averageCostUsd: string;
  costBasisUsd: string;
  realizedPnlUsd: string;
  bidUsd: string | null;
  marketValueUsd: string | null;
  unrealizedPnlUsd: string | null;
  dataStatus: MarketDataRecord["data_status"] | "UNAVAILABLE";
};

type SpotPortfolio = {
  instruments: SpotInstrument[];
  holdings: SpotHolding[];
  availableUsd: string;
};

type SpotTradeHistoryItem = {
  id: string;
  symbol: string;
  name: string;
  category: InstrumentCategory;
  side: SpotSide;
  quantity: string;
  unitPriceUsd: string;
  grossAmountUsd: string;
  feeUsd: string;
  cashAmountUsd: string;
  quoteAt: string;
  createdAt: string;
};

type MobileSpotDetail =
  | { type: "holding"; item: SpotHolding }
  | { type: "trade"; item: SpotTradeHistoryItem };

type SpotSide = "BUY" | "SELL";

const PENDING_KEY = "blckforest:pending-spot-order";
const HOLDINGS_PAGE_SIZE = 10;
const TRADE_HISTORY_PAGE_SIZE = 10;

function formatUsd(value: number | string | null | undefined): string {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function formatQuantity(value: string): string {
  return Number(value).toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function getPendingOrder(): { fingerprint: string; key: string } | null {
  try {
    const stored = sessionStorage.getItem(PENDING_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as { fingerprint?: unknown; key?: unknown };
    return typeof parsed.fingerprint === "string" && typeof parsed.key === "string"
      ? { fingerprint: parsed.fingerprint, key: parsed.key }
      : null;
  } catch {
    return null;
  }
}

function storePendingOrder(order: { fingerprint: string; key: string } | null): void {
  try {
    if (order) sessionStorage.setItem(PENDING_KEY, JSON.stringify(order));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // The in-memory key still protects same-page retries when storage is unavailable.
  }
}

export function SpotClient() {
  const [portfolio, setPortfolio] = useState<SpotPortfolio | null>(null);
  const [tradeHistory, setTradeHistory] = useState<SpotTradeHistoryItem[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyRetryRequest, setHistoryRetryRequest] = useState<{ cursor: string | null; append: boolean } | null>(null);
  const [visibleHoldingCount, setVisibleHoldingCount] = useState(HOLDINGS_PAGE_SIZE);
  const [marketSheetOpen, setMarketSheetOpen] = useState(false);
  const [mobileDetail, setMobileDetail] = useState<MobileSpotDetail | null>(null);
  const orderPanelRef = useRef<HTMLElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [side, setSide] = useState<SpotSide>("BUY");
  const [symbol, setSymbol] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const pendingOrder = useRef<{ fingerprint: string; key: string } | null>(null);
  const initialMarketSelectionResolved = useRef(false);
  const userSelectedMarket = useRef(false);
  const marketInstruments = useForexStore((state) => state.instruments);
  const marketQuote = useForexStore((state) => state.quote);
  const candles = useForexStore((state) => state.candles);
  const marketCatalogLoaded = useForexStore((state) => state.instrumentCatalogLoaded);
  const marketSymbol = symbol || portfolio?.instruments[0]?.symbol || "";
  const { status: marketConnection } = useForexSocket(marketSymbol, DEFAULT_MARKET_DATA_INTERVAL);

  const refresh = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const response = await fetch("/api/spot", { cache: "no-store" });
      const payload = await response.json().catch(() => null) as (SpotPortfolio & { error?: string }) | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load spot assets.");
      if (!payload) throw new Error("Spot assets response was empty.");
      setPortfolio(payload);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load spot assets.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadTradeHistory = useCallback(async (cursor?: string, append = false) => {
    if (append) setHistoryLoadingMore(true);
    else setHistoryLoading(true);
    setHistoryError(null);
    setHistoryRetryRequest(null);
    try {
      const params = new URLSearchParams({ limit: String(TRADE_HISTORY_PAGE_SIZE) });
      if (cursor) params.set("cursor", cursor);
      const response = await fetch(`/api/spot/history?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => null) as
        | { trades?: SpotTradeHistoryItem[]; nextCursor?: string | null; error?: string }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load spot trade history.");
      if (!payload || !Array.isArray(payload.trades)) {
        throw new Error("Spot trade history response was invalid.");
      }
      const trades = payload.trades;
      setTradeHistory((current) => append ? [...current, ...trades] : trades);
      setHistoryCursor(payload.nextCursor ?? null);
    } catch (cause) {
      setHistoryError(cause instanceof Error ? cause.message : "Unable to load spot trade history.");
      setHistoryRetryRequest({ cursor: cursor ?? null, append });
    } finally {
      setHistoryLoading(false);
      setHistoryLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    void loadTradeHistory();
  }, [loadTradeHistory]);

  useEffect(() => {
    if (!portfolio) return;
    const approvedSymbol = portfolio.instruments.some((item) => item.symbol === symbol);
    const approvedMarkets = marketInstruments.filter((market) =>
      portfolio.instruments.some((item) => item.symbol === market.symbol),
    );
    if (!approvedSymbol) {
      setSymbol(approvedMarkets[0]?.symbol ?? portfolio.instruments[0]?.symbol ?? portfolio.holdings[0]?.symbol ?? "");
      return;
    }
    if (!marketCatalogLoaded) return;

    if (!initialMarketSelectionResolved.current) {
      initialMarketSelectionResolved.current = true;
      if (!userSelectedMarket.current) {
        const executable = approvedMarkets.find((market) => {
          const asset = portfolio.instruments.find((item) => item.symbol === market.symbol);
          return asset?.marketStatus === "OPEN" &&
            ["FRESH", "DELAYED", "SIMULATED"].includes(asset.dataStatus) &&
            Number(asset.askUsd) > 0;
        });
        const initialMarket = executable ?? approvedMarkets[0];
        if (initialMarket && initialMarket.symbol !== symbol) setSymbol(initialMarket.symbol);
      }
      return;
    }

    if (!userSelectedMarket.current && !approvedMarkets.some((market) => market.symbol === symbol) && approvedMarkets[0]) {
      setSymbol(approvedMarkets[0].symbol);
    }
  }, [marketCatalogLoaded, marketInstruments, portfolio, symbol]);

  const instrument = portfolio?.instruments.find((item) => item.symbol === symbol) ?? null;
  const holding = portfolio?.holdings.find((item) => item.symbol === symbol) ?? null;
  const selectedMarket = marketInstruments.find((item) => item.symbol === symbol) ?? null;
  const selectedQuote = marketQuote?.symbol === symbol ? marketQuote : null;
  const approvedSymbols = useMemo(
    () => portfolio?.instruments.map((item) => item.symbol) ?? [],
    [portfolio?.instruments],
  );
  const apiMidUsd = instrument?.bidUsd != null && instrument.askUsd != null
    ? (Number(instrument.bidUsd) + Number(instrument.askUsd)) / 2
    : null;
  const conversionRate = selectedQuote?.quoteToAccountRate ?? selectedMarket?.quoteToAccountRate;
  const chartPriceUsd = selectedQuote && conversionRate != null && conversionRate > 0
    ? selectedQuote.mid * conversionRate
    : apiMidUsd;
  const chartChangePct = selectedQuote?.changePct ?? selectedMarket?.changePct ?? null;
  const chartDataStatus = selectedQuote?.marketData.data_status ??
    selectedMarket?.marketData.data_status ??
    instrument?.dataStatus ??
    "UNAVAILABLE";
  const unitPrice = instrument
    ? Number(side === "BUY" ? instrument.askUsd : instrument.bidUsd)
    : Number.NaN;
  const quantityNumber = Number(quantity);
  const estimatedGross = unitPrice * quantityNumber;
  const feeBps = Number(instrument?.feeBps ?? 0);
  const estimatedFee = estimatedGross * feeBps / 10_000;
  const estimatedCash = side === "BUY"
    ? estimatedGross + estimatedFee
    : estimatedGross - estimatedFee;
  const quoteAvailable = Boolean(
    instrument &&
    instrument.marketStatus === "OPEN" &&
    ["FRESH", "DELAYED", "SIMULATED"].includes(instrument.dataStatus) &&
    Number.isFinite(unitPrice) &&
    unitPrice > 0,
  );
  const enoughCash = side !== "BUY" || estimatedCash <= Number(portfolio?.availableUsd ?? 0);
  const enoughHolding = side !== "SELL" || quantityNumber <= Number(holding?.quantity ?? 0);
  const canSubmit = Boolean(
    instrument &&
    quoteAvailable &&
    Number.isFinite(quantityNumber) &&
    quantityNumber > 0 &&
    quantityNumber <= 1_000_000_000 &&
    /^\d+(?:\.\d{1,8})?$/.test(quantity) &&
    enoughCash &&
    enoughHolding
  );

  const submit = async () => {
    if (!instrument || !canSubmit || submitting) return;
    const fingerprint = `${side}:${instrument.symbol}:${quantity}`;
    if (!pendingOrder.current) {
      pendingOrder.current = getPendingOrder();
    }
    if (pendingOrder.current?.fingerprint !== fingerprint) {
      pendingOrder.current = { fingerprint, key: crypto.randomUUID() };
      storePendingOrder(pendingOrder.current);
    }
    setSubmitting(true);
    setError(null);
    setActionMessage(null);
    try {
      const response = await fetch("/api/spot", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": pendingOrder.current.key,
        },
        body: JSON.stringify({ side, symbol: instrument.symbol, quantity }),
      });
      const payload = await response.json().catch(() => null) as
        | { error?: string; trade?: { quantity?: string; symbol?: string; side?: SpotSide; cashAmountUsd?: string } }
        | null;
      if (!response.ok) {
        if (response.status < 500) {
          pendingOrder.current = null;
          storePendingOrder(null);
        }
        throw new Error(payload?.error ?? "Spot order could not be completed.");
      }
      if (!payload?.trade) throw new Error("Spot order was accepted but could not be confirmed. Retry the same order.");

      pendingOrder.current = null;
      storePendingOrder(null);
      setActionMessage(
        `${payload.trade.side === "BUY" ? "Bought" : "Sold"} ${formatQuantity(payload.trade.quantity ?? quantity)} ${payload.trade.symbol ?? instrument.symbol}.`,
      );
      setSide("BUY");
      setQuantity("1");
      await Promise.all([refresh(true), loadTradeHistory()]);
      window.dispatchEvent(new CustomEvent("blckforest:counts-changed"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Spot order could not be completed.");
    } finally {
      setSubmitting(false);
    }
  };

  const selectMarket = (next: string) => {
    userSelectedMarket.current = true;
    setSymbol(next);
  };

  const chooseHoldingToSell = (item: SpotHolding) => {
    selectMarket(item.symbol);
    setSide("SELL");
    setQuantity(item.quantity);
    setActionMessage(null);
    setError(null);
  };

  const sortedHoldings = useMemo(
    () => [...(portfolio?.holdings ?? [])].sort((a, b) => a.symbol.localeCompare(b.symbol)),
    [portfolio?.holdings],
  );
  const visibleHoldings = sortedHoldings.slice(0, visibleHoldingCount);
  const marketEmptyMessage = loading
    ? <LoadingMessage>Loading spot-approved markets…</LoadingMessage>
    : portfolio?.instruments.length === 0
      ? "No assets are currently approved for spot trading."
      : marketCatalogLoaded
        ? "Approved spot assets are not currently in the live market list."
        : <LoadingMessage>Connecting to live markets…</LoadingMessage>;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <Coins size={16} strokeWidth={2} aria-hidden />
            </span>
            <div>
              <h1 className="text-lg font-semibold leading-tight text-text">Spot</h1>
              <p className="mt-0.5 text-xs text-text-muted">Buy and hold approved stocks and crypto assets.</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-lg bg-panel-2/60 px-3 py-2">
          <Wallet size={14} className="text-text-muted" aria-hidden />
          <div>
            <p className="text-[10px] font-medium uppercase tracking-wide text-text-faint">Available USD</p>
            <p className="text-sm font-semibold tabular-nums text-text">
              {loading ? <LoadingMessage className="text-xs font-medium text-text-muted">Loading balance…</LoadingMessage> : formatUsd(portfolio?.availableUsd)}
            </p>
          </div>
        </div>
      </header>

      {error && <Alert tone="err" role="alert">{error}</Alert>}
      {actionMessage && <Alert tone="ok" role="status">{actionMessage}</Alert>}

      <Sheet open={marketSheetOpen} onOpenChange={setMarketSheetOpen}>
        <SheetTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="flex h-auto w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left lg:hidden"
            aria-label={instrument ? `Change market, selected ${instrument.symbol}` : "Choose spot market"}
          >
            <span className="flex min-w-0 items-center gap-3">
              {symbol
                ? <InstrumentIcon symbol={symbol} size={36} />
                : <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-panel-2"><Coins size={16} aria-hidden /></span>}
              <span className="min-w-0">
                <span className="block text-[10px] font-medium uppercase tracking-wide text-text-faint">Spot market</span>
                <span className="mt-0.5 block truncate text-sm font-semibold text-text">
                  {symbol || (loading ? "Loading approved markets…" : "Choose a market")}
                </span>
                <span className="mt-0.5 block truncate text-xs text-text-muted">
                  {instrument?.name ?? "Only approved spot assets"}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-sm font-semibold tabular-nums text-text">{symbol ? formatUsd(chartPriceUsd) : ""}</span>
              <ChevronDown size={16} className="text-text-muted" aria-hidden />
            </span>
          </Button>
        </SheetTrigger>
        <SheetContent
          side="bottom"
          className="w-full gap-0 overflow-hidden rounded-t-xl p-0 lg:hidden sm:max-w-none data-[side=bottom]:h-[85dvh] data-[side=bottom]:max-h-[85dvh]"
        >
          <SheetHeader className="shrink-0 border-b border-border-soft pb-3 pt-4">
            <SheetTitle>Spot markets</SheetTitle>
            <SheetDescription>Choose from assets approved for spot trading.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col">
            <InstrumentSelector
              activeSymbol={symbol}
              onSelect={(next) => {
                selectMarket(next);
                setMarketSheetOpen(false);
              }}
              allowedSymbols={approvedSymbols}
              heading="Approved"
              emptyMessage={marketEmptyMessage}
              searchInputId="spot-mobile-market-search"
              idPrefix="spot-mobile"
            />
          </div>
        </SheetContent>
      </Sheet>

      <div className="grid min-w-0 gap-0 overflow-hidden lg:grid-cols-[minmax(245px,0.78fr)_minmax(0,2.4fr)] lg:items-stretch lg:rounded-xl lg:border lg:border-border-soft">
        <div className="relative hidden min-h-0 border-border-soft lg:block lg:border-r">
          <Card className="absolute inset-0 flex min-h-0 flex-col overflow-hidden pt-6 pb-0 lg:rounded-none lg:border-0 lg:shadow-none">
            <CardHeader>
              <CardTitle className="text-base">Spot markets</CardTitle>
              <CardDescription>Approved assets with live market data.</CardDescription>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col p-0">
              <InstrumentSelector
                activeSymbol={symbol}
                onSelect={selectMarket}
                allowedSymbols={approvedSymbols}
                heading="Market"
                emptyMessage={marketEmptyMessage}
                searchInputId="spot-desktop-market-search"
                idPrefix="spot-desktop"
              />
            </CardContent>
          </Card>
        </div>

        <Card className="gap-0 min-w-0 overflow-hidden p-0 lg:rounded-none lg:border-0 lg:shadow-none">
          <CardContent className="p-0">
            <div className="grid min-w-0 lg:items-stretch lg:grid-cols-[minmax(0,1.3fr)_minmax(300px,0.9fr)]">
              <SpotMiniChart
                className="lg:min-h-80"
                symbol={symbol}
                name={instrument?.name ?? selectedMarket?.name ?? ""}
                category={instrument?.category ?? selectedMarket?.category ?? "CRYPTO"}
                priceUsd={chartPriceUsd}
                changePct={chartChangePct}
                dataStatus={chartDataStatus}
                connection={marketConnection}
                candles={candles}
                loading={loading}
              />

              <section ref={orderPanelRef} className="flex min-w-0 flex-col gap-4 border-t border-border-soft p-4 sm:p-5 lg:border-l lg:border-t-0">
                <header className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-text">Spot order</h2>
                    <p className="mt-1 text-sm text-text-muted">Immediate settlement in USD.</p>
                  </div>
                  <ChipGroup
                    size="sm"
                    ariaLabel="Spot order side"
                    value={side}
                    onChange={(next) => setSide(next)}
                    options={[
                      { value: "BUY", label: "Buy" },
                      { value: "SELL", label: "Sell" },
                    ]}
                  />
                </header>
                <div className="flex flex-col gap-3">
                  {instrument ? (
                    <div className="flex items-center gap-3 rounded-xl bg-panel-2/50 p-3">
                      <InstrumentIcon symbol={instrument.symbol} size={36} />
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <p className="truncate text-sm font-semibold text-text">{instrument.symbol}</p>
                          <Badge variant="secondary" className="text-[10px]">{instrument.category.toLowerCase()}</Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-text-muted">{instrument.name}</p>
                        <p className="mt-1 text-xs text-text-faint">
                          {instrument.marketStatus === "OPEN" ? `${side === "BUY" ? "Ask" : "Bid"} ${formatUsd(unitPrice)}` : "Market closed"}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-panel-2/50 px-3 py-4 text-sm text-text-muted" role="status">
                      {loading ? <LoadingMessage>Loading approved assets…</LoadingMessage> : "Select an approved market to place an order."}
                    </div>
                  )}

                  <div>
                    <Label htmlFor="spot-quantity" className="text-xs font-medium text-text-muted">Quantity</Label>
                    <Input
                      id="spot-quantity"
                      type="number"
                      inputMode="decimal"
                      min="0.00000001"
                      max="1000000000"
                      step="0.00000001"
                      value={quantity}
                      onChange={(event) => setQuantity(event.target.value)}
                      className="mt-1 h-10 bg-panel-2/50 tabular-nums"
                      aria-describedby="spot-quantity-help"
                      startIcon={<Coins size={13} strokeWidth={2} aria-hidden />}
                    />
                    <p id="spot-quantity-help" className="mt-1 text-[11px] text-text-faint">
                      {holding ? `Held: ${formatQuantity(holding.quantity)} ${instrument?.base ?? ""}` : "Fractional quantities supported up to 8 decimal places."}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2 rounded-xl bg-panel-2/50 p-3">
                    <SummaryLine label="Estimated value" value={formatUsd(estimatedGross)} />
                    <SummaryLine label={`Spot fee (${feeBps} bps)`} value={formatUsd(estimatedFee)} />
                    <div className="border-t border-border-soft pt-2">
                      <SummaryLine
                        label={side === "BUY" ? "Estimated total" : "Estimated proceeds"}
                        value={formatUsd(estimatedCash)}
                        strong
                      />
                    </div>
                  </div>

                  {side === "BUY" && !enoughCash && (
                    <Alert tone="info">Your available USD balance is below the estimated total.</Alert>
                  )}
                  {side === "SELL" && !enoughHolding && (
                    <Alert tone="info">The sell quantity is greater than your current holding.</Alert>
                  )}
                  {instrument && !quoteAvailable && (
                    <Alert tone="info">A valid executable quote is not currently available for this asset.</Alert>
                  )}

                  <Button
                    type="button"
                    variant={side === "BUY" ? "buy" : "sell"}
                    className="h-10 w-full gap-1.5 text-sm font-semibold"
                    loading={submitting}
                    loadingLabel={side === "BUY" ? "Placing buy order" : "Placing sell order"}
                    disabled={!canSubmit || loading}
                    onClick={() => void submit()}
                  >
                    {side === "BUY"
                      ? <><ArrowUpLeft size={14} strokeWidth={2} aria-hidden /> BUY</>
                      : <><ArrowDownRight size={14} strokeWidth={2} aria-hidden /> SELL</>}
                  </Button>
                </div>
              </section>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <div>
              <CardTitle className="text-base">Spot holdings</CardTitle>
              <CardDescription>Current value, cost basis, and realized or unrealized performance.</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{sortedHoldings.length} {sortedHoldings.length === 1 ? "asset" : "assets"}</Badge>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Refresh holdings"
                title="Refresh holdings"
                disabled={refreshing}
                onClick={() => void refresh(true)}
              >
                <RefreshCw size={14} className={refreshing ? "animate-spin" : undefined} aria-hidden />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {loading ? (
            <div className="flex flex-col gap-2" role="status" aria-label="Loading spot holdings">
              <LoadingMessage className="justify-center py-1 text-xs text-text-muted">Loading spot holdings…</LoadingMessage>
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : sortedHoldings.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl bg-panel-2/30 px-4 py-9 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-panel-2 text-text-muted">
                <Wallet size={17} strokeWidth={1.8} aria-hidden />
              </span>
              <p className="mt-2 text-sm font-medium text-text">No spot holdings yet</p>
              <p className="mt-1 max-w-xs text-xs text-text-faint">
                Buy an approved asset and it will appear here with its current value.
              </p>
            </div>
          ) : (
            visibleHoldings.map((item) => (
              <Fragment key={item.symbol}>
                <button
                  type="button"
                  aria-label={`View ${item.symbol} holding details`}
                  aria-haspopup="dialog"
                  onClick={() => setMobileDetail({ type: "holding", item })}
                  className="flex w-full items-center gap-3 rounded-xl bg-panel-2/40 p-3 text-left transition-colors hover:bg-panel-2/70 focus-visible:outline-2 focus-visible:outline-brand lg:hidden"
                >
                  <InstrumentIcon symbol={item.symbol} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm font-semibold text-text">{item.symbol}</span>
                      <Badge variant="secondary" className="shrink-0 text-[10px]">{item.category.toLowerCase()}</Badge>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-text-muted">{item.name}</span>
                    <span className="mt-1 block text-[11px] text-text-faint">{formatQuantity(item.quantity)} units</span>
                  </span>
                  <span className="max-w-[45%] shrink-0 text-right">
                    <span className="block text-[10px] font-medium uppercase tracking-wide text-text-faint">Value</span>
                    <span className="block truncate text-sm font-semibold tabular-nums text-text">{formatUsd(item.marketValueUsd)}</span>
                    <span className={`mt-1 block truncate text-xs font-medium tabular-nums ${
                      item.unrealizedPnlUsd == null
                        ? "text-text-faint"
                        : Number(item.unrealizedPnlUsd) > 0
                          ? "text-up"
                          : Number(item.unrealizedPnlUsd) < 0
                            ? "text-down"
                            : "text-text-muted"
                    }`}>
                      {item.unrealizedPnlUsd == null
                        ? "Quote unavailable"
                        : `P/L ${Number(item.unrealizedPnlUsd) > 0 ? "+" : ""}${formatUsd(item.unrealizedPnlUsd)}`}
                    </span>
                  </span>
                  <ChevronRight size={15} className="shrink-0 text-text-faint" aria-hidden />
                </button>
                <div
                  className="hidden grid-cols-2 items-center gap-x-4 gap-y-3 rounded-xl bg-panel-2/40 p-3 lg:grid lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)_auto]"
                >
                <button
                  type="button"
                  onClick={() => selectMarket(item.symbol)}
                  className="col-span-2 flex min-w-0 items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-brand lg:col-span-1"
                  aria-label={`Select ${item.symbol} spot asset`}
                >
                  <InstrumentIcon symbol={item.symbol} size={34} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-text">{item.symbol}</span>
                      <Badge variant="secondary" className="shrink-0 text-[10px]">{item.category.toLowerCase()}</Badge>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-text-muted">{item.name}</span>
                    <span className="mt-0.5 block text-[11px] text-text-faint">{formatQuantity(item.quantity)} units</span>
                  </span>
                </button>
                <HoldingMetric label="Average cost" value={`${formatUsd(item.averageCostUsd)} / unit`} />
                <HoldingMetric
                  label="Market value"
                  value={formatUsd(item.marketValueUsd)}
                  detail={item.unrealizedPnlUsd == null ? "Quote unavailable" : `Unrealized ${formatUsd(item.unrealizedPnlUsd)}`}
                  detailTone={item.unrealizedPnlUsd == null
                    ? "text-text-faint"
                    : Number(item.unrealizedPnlUsd) > 0
                      ? "text-up"
                      : Number(item.unrealizedPnlUsd) < 0
                        ? "text-down"
                        : "text-text-faint"}
                />
                <HoldingMetric
                  label="Realized P/L"
                  value={formatUsd(item.realizedPnlUsd)}
                  valueTone={Number(item.realizedPnlUsd) > 0
                    ? "text-up"
                    : Number(item.realizedPnlUsd) < 0
                      ? "text-down"
                      : "text-text"}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="col-span-2 w-full lg:col-span-1 lg:w-auto"
                  disabled={!approvedSymbols.includes(item.symbol)}
                  onClick={() => chooseHoldingToSell(item)}
                >
                  <ArrowDownRight size={13} strokeWidth={2} aria-hidden /> Sell
                </Button>
                </div>
              </Fragment>
            ))
          )}
          {!loading && visibleHoldingCount < sortedHoldings.length && (
            <SpotLoadMore
              label={`Load ${Math.min(HOLDINGS_PAGE_SIZE, sortedHoldings.length - visibleHoldings.length)} more holdings`}
              summary={`Showing ${visibleHoldings.length} of ${sortedHoldings.length} holdings`}
              onClick={() => setVisibleHoldingCount((count) => count + HOLDINGS_PAGE_SIZE)}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">Spot trade history</CardTitle>
              <CardDescription>Completed spot buys and sells, including execution price, fees, and cash movement.</CardDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh spot trade history"
              title="Refresh spot trade history"
              disabled={historyLoading || historyLoadingMore}
              onClick={() => void loadTradeHistory()}
            >
              <RefreshCw size={14} className={historyLoading ? "animate-spin" : undefined} aria-hidden />
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {historyError && (
            <Alert tone="err" role="alert">
              <div className="flex w-full items-center justify-between gap-3">
                <span>{historyError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const retryRequest = historyRetryRequest;
                    void loadTradeHistory(retryRequest?.cursor ?? undefined, retryRequest?.append ?? false);
                  }}
                >
                  <RefreshCw size={13} aria-hidden />
                  {historyRetryRequest?.append ? "Retry loading more" : "Retry"}
                </Button>
              </div>
            </Alert>
          )}
          {historyLoading ? (
            <div className="flex flex-col gap-2" role="status" aria-label="Loading spot trade history">
              <LoadingMessage className="justify-center py-1 text-xs text-text-muted">Loading spot trade history…</LoadingMessage>
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : tradeHistory.length === 0 && !historyError ? (
            <div className="flex flex-col items-center rounded-xl bg-panel-2/30 px-4 py-8 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-panel-2 text-text-muted">
                <Coins size={17} strokeWidth={1.8} aria-hidden />
              </span>
              <p className="mt-2 text-sm font-medium text-text">No spot trades yet</p>
              <p className="mt-1 max-w-xs text-xs text-text-faint">
                Completed spot orders will appear here with their execution details.
              </p>
            </div>
          ) : tradeHistory.length > 0 ? (
            <>
              <div className="hidden grid-cols-[1.2fr_1.4fr_repeat(5,minmax(0,1fr))] gap-3 px-3 py-2 text-[10px] font-medium uppercase tracking-wide text-text-faint lg:grid">
                <span>Executed</span>
                <span>Asset</span>
                <span>Quantity</span>
                <span>Price</span>
                <span>Gross value</span>
                <span>Fee</span>
                <span>Cash flow</span>
              </div>
              <div className="flex flex-col gap-2" aria-label="Spot trade history">
                {tradeHistory.map((trade) => (
                  <Fragment key={trade.id}>
                    <button
                      type="button"
                      aria-label={`View ${trade.side.toLowerCase()} trade details for ${trade.symbol}`}
                      aria-haspopup="dialog"
                      onClick={() => setMobileDetail({ type: "trade", item: trade })}
                      className="flex w-full items-center gap-3 rounded-xl bg-panel-2/40 p-3 text-left transition-colors hover:bg-panel-2/70 focus-visible:outline-2 focus-visible:outline-brand lg:hidden"
                    >
                      <InstrumentIcon symbol={trade.symbol} size={38} />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-semibold text-text">{trade.symbol}</span>
                          <Badge variant={trade.side === "BUY" ? "secondary" : "outline"} className="text-[10px]">
                            {trade.side}
                          </Badge>
                        </span>
                        <span className="mt-1 block truncate text-xs text-text-muted">
                          {formatQuantity(trade.quantity)} units · {formatTradeTime(trade.createdAt)}
                        </span>
                      </span>
                      <span className="max-w-[45%] shrink-0 text-right">
                        <span className={`block truncate text-sm font-semibold tabular-nums ${trade.side === "BUY" ? "text-down" : "text-up"}`}>
                          {`${Number(trade.cashAmountUsd) > 0 ? "+" : ""}${formatUsd(trade.cashAmountUsd)}`}
                        </span>
                        <span className="mt-1 block text-[11px] text-text-faint">Cash flow</span>
                      </span>
                      <ChevronRight size={15} className="shrink-0 text-text-faint" aria-hidden />
                    </button>
                    <div className="hidden grid-cols-2 items-center gap-x-4 gap-y-3 rounded-xl bg-panel-2/40 p-3 lg:grid lg:grid-cols-[1.2fr_1.4fr_repeat(5,minmax(0,1fr))]">
                    <HistoryMetric label="Executed" value={formatTradeTime(trade.createdAt)} className="hidden lg:block" />
                    <div className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1">
                      <InstrumentIcon symbol={trade.symbol} size={32} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-text">{trade.symbol}</span>
                          <Badge variant={trade.side === "BUY" ? "secondary" : "outline"} className="text-[10px]">
                            {trade.side}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-text-muted">{trade.name}</p>
                        <p className="mt-0.5 text-[11px] text-text-faint lg:hidden">{formatTradeTime(trade.createdAt)}</p>
                      </div>
                    </div>
                    <HistoryMetric label="Quantity" value={formatQuantity(trade.quantity)} />
                    <HistoryMetric label="Price" value={formatUsd(trade.unitPriceUsd)} />
                    <HistoryMetric label="Gross value" value={formatUsd(trade.grossAmountUsd)} />
                    <HistoryMetric label="Fee" value={formatUsd(trade.feeUsd)} />
                    <HistoryMetric
                      label="Cash flow"
                      value={`${Number(trade.cashAmountUsd) > 0 ? "+" : ""}${formatUsd(trade.cashAmountUsd)}`}
                      valueTone={trade.side === "BUY" ? "text-down" : "text-up"}
                    />
                    </div>
                  </Fragment>
                ))}
              </div>
              {historyCursor && (
                <SpotLoadMore
                  label="Load more trades"
                  summary={`${tradeHistory.length} trades loaded · Older activity available`}
                  loading={historyLoadingMore}
                  loadingLabel="Loading older trades"
                  onClick={() => void loadTradeHistory(historyCursor, true)}
                />
              )}
            </>
          ) : null}
        </CardContent>
      </Card>

      <Sheet
        open={mobileDetail !== null}
        onOpenChange={(open) => {
          if (!open) setMobileDetail(null);
        }}
      >
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] w-full gap-0 overflow-y-auto rounded-t-xl p-0 lg:hidden sm:max-w-none"
        >
          {mobileDetail && (
            <>
              <SheetHeader className="border-b border-border-soft pb-4 pt-5 pr-14">
                <div className="flex items-center gap-3">
                  <InstrumentIcon symbol={mobileDetail.item.symbol} size={40} />
                  <div className="min-w-0">
                    <SheetTitle className="flex items-center gap-2">
                      {mobileDetail.item.symbol}
                      {mobileDetail.type === "trade" && (
                        <Badge variant={mobileDetail.item.side === "BUY" ? "secondary" : "outline"}>
                          {mobileDetail.item.side}
                        </Badge>
                      )}
                    </SheetTitle>
                    <SheetDescription className="mt-1 truncate">
                      {mobileDetail.item.name}
                      {mobileDetail.type === "holding" && ` · ${mobileDetail.item.category.toLowerCase()}`}
                    </SheetDescription>
                  </div>
                </div>
              </SheetHeader>

              {mobileDetail.type === "holding" ? (
                <div className="flex flex-col gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  <div className="grid grid-cols-2 gap-3">
                    <HoldingMetric label="Quantity" value={`${formatQuantity(mobileDetail.item.quantity)} units`} />
                    <HoldingMetric label="Average cost" value={`${formatUsd(mobileDetail.item.averageCostUsd)} / unit`} />
                    <HoldingMetric label="Cost basis" value={formatUsd(mobileDetail.item.costBasisUsd)} />
                    <HoldingMetric
                      label="Market value"
                      value={formatUsd(mobileDetail.item.marketValueUsd)}
                      detail={mobileDetail.item.dataStatus === "UNAVAILABLE" ? "Quote unavailable" : undefined}
                    />
                    <HoldingMetric
                      label="Unrealized P/L"
                      value={mobileDetail.item.unrealizedPnlUsd == null ? "—" : formatUsd(mobileDetail.item.unrealizedPnlUsd)}
                      valueTone={mobileDetail.item.unrealizedPnlUsd == null
                        ? "text-text-faint"
                        : Number(mobileDetail.item.unrealizedPnlUsd) > 0
                          ? "text-up"
                          : Number(mobileDetail.item.unrealizedPnlUsd) < 0
                            ? "text-down"
                            : "text-text"}
                    />
                    <HoldingMetric
                      label="Realized P/L"
                      value={formatUsd(mobileDetail.item.realizedPnlUsd)}
                      valueTone={Number(mobileDetail.item.realizedPnlUsd) > 0
                        ? "text-up"
                        : Number(mobileDetail.item.realizedPnlUsd) < 0
                          ? "text-down"
                          : "text-text"}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="sell"
                    className="h-11 w-full"
                    disabled={!approvedSymbols.includes(mobileDetail.item.symbol)}
                    onClick={() => {
                      chooseHoldingToSell(mobileDetail.item);
                      setMobileDetail(null);
                      window.setTimeout(
                        () => orderPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }),
                        250,
                      );
                    }}
                  >
                    <ArrowDownRight size={14} strokeWidth={2} aria-hidden />
                    Select for sell order
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  <HistoryMetric label="Executed" value={formatTradeTime(mobileDetail.item.createdAt)} />
                  <HistoryMetric label="Quantity" value={`${formatQuantity(mobileDetail.item.quantity)} units`} />
                  <HistoryMetric label="Price per unit" value={formatUsd(mobileDetail.item.unitPriceUsd)} />
                  <HistoryMetric label="Gross value" value={formatUsd(mobileDetail.item.grossAmountUsd)} />
                  <HistoryMetric label="Fee" value={formatUsd(mobileDetail.item.feeUsd)} />
                  <HistoryMetric
                    label="Cash flow"
                    value={`${Number(mobileDetail.item.cashAmountUsd) > 0 ? "+" : ""}${formatUsd(mobileDetail.item.cashAmountUsd)}`}
                    valueTone={mobileDetail.item.side === "BUY" ? "text-down" : "text-up"}
                  />
                  <div className="col-span-2 rounded-lg bg-panel-2/50 p-3">
                    <HistoryMetric label="Quote time" value={formatTradeTime(mobileDetail.item.quoteAt)} />
                  </div>
                </div>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function SummaryLine({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 text-xs ${strong ? "font-semibold text-text" : "text-text-muted"}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function SpotLoadMore({
  label,
  summary,
  loading = false,
  loadingLabel,
  onClick,
}: {
  label: string;
  summary: string;
  loading?: boolean;
  loadingLabel?: string;
  onClick: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-2 border-t border-border-soft px-3 pt-4">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-w-55 border-border-soft bg-panel-2/30 shadow-none hover:bg-panel-2/70"
        loading={loading}
        loadingLabel={loadingLabel}
        onClick={onClick}
      >
        <ChevronDown size={14} strokeWidth={2} aria-hidden />
        {label}
      </Button>
      <p className="text-[11px] text-text-faint tabular-nums" aria-live="polite">{summary}</p>
    </div>
  );
}

function LoadingMessage({ children, className }: { children: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LoaderCircle className="size-4 shrink-0 animate-spin text-brand" aria-hidden />
      <span>{children}</span>
    </span>
  );
}

function HoldingMetric({
  label,
  value,
  detail,
  valueTone = "text-text",
  detailTone = "text-text-faint",
}: {
  label: string;
  value: string;
  detail?: string;
  valueTone?: string;
  detailTone?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-medium uppercase tracking-wide text-text-faint">{label}</p>
      <p className={cn("mt-1 truncate text-xs font-semibold tabular-nums", valueTone)}>{value}</p>
      {detail && <p className={cn("mt-0.5 truncate text-[11px] tabular-nums", detailTone)}>{detail}</p>}
    </div>
  );
}

function HistoryMetric({
  label,
  value,
  valueTone = "text-text",
  className,
}: {
  label: string;
  value: string;
  valueTone?: string;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-[10px] font-medium uppercase tracking-wide text-text-faint lg:hidden">{label}</p>
      <p className={cn("truncate text-xs font-medium tabular-nums", valueTone)}>{value}</p>
    </div>
  );
}

function formatTradeTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
}

function SpotMiniChart({
  className,
  symbol,
  name,
  category,
  priceUsd,
  changePct,
  dataStatus,
  connection,
  candles,
  loading,
}: {
  className?: string;
  symbol: string;
  name: string;
  category: InstrumentCategory;
  priceUsd: number | null;
  changePct: number | null;
  dataStatus: MarketDataRecord["data_status"];
  connection: "connecting" | "open" | "closed" | "unauthorized";
  candles: Candle[];
  loading: boolean;
}) {
  const chart = useMemo(() => {
    const closes = candles
      .slice(-64)
      .map((candle) => candle.close)
      .filter((close) => Number.isFinite(close));
    if (closes.length < 2) return null;

    const low = Math.min(...closes);
    const range = Math.max(...closes) - low || 1;
    const coords = closes.map((close, index) => {
      const x = (index / (closes.length - 1)) * 1000;
      const y = 166 - ((close - low) / range) * 146;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const line = coords.join(" ");
    const area = `M 0 180 L ${coords.join(" L ")} L 1000 180 Z`;

    return { line, area, rising: closes[closes.length - 1] >= closes[0] };
  }, [candles]);
  const changeTone = changePct == null || changePct === 0
    ? "text-text-faint"
    : changePct > 0
      ? "text-up"
      : "text-down";
  const statusTone = dataStatus === "FRESH" || dataStatus === "SIMULATED"
    ? "text-up"
    : dataStatus === "UNAVAILABLE" || dataStatus === "STALE"
      ? "text-text-faint"
      : "text-text-muted";

  return (
    <section className={cn("flex min-w-0 flex-col p-4 sm:p-5", className)}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-base font-semibold leading-none text-text">
            {symbol ? <InstrumentIcon symbol={symbol} size={30} /> : <Coins size={18} aria-hidden />}
            <span className="truncate">{symbol || "Select an asset"}</span>
            {symbol && <Badge variant="secondary" className="text-[10px]">{category.toLowerCase()}</Badge>}
          </div>
          <p className="mt-1 truncate text-sm text-text-muted">
            {name || (loading ? <LoadingMessage>Loading markets…</LoadingMessage> : "Choose an asset to preview its market.")}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-base font-semibold tabular-nums text-text">{formatUsd(priceUsd)}</p>
          <p className={cn("mt-0.5 text-xs font-medium tabular-nums", changeTone)}>
            {changePct == null ? "—" : `${changePct > 0 ? "+" : ""}${changePct.toFixed(2)}%`}
          </p>
        </div>
      </header>
      <div
        className="relative mt-4 h-56 overflow-hidden rounded-xl bg-panel-2/30 px-2 py-1 sm:h-72 lg:h-auto lg:min-h-0 lg:flex-1"
        role="img"
        aria-label={symbol ? `${symbol} recent price chart` : "Select an asset to view its price chart"}
      >
        {chart ? (
          <svg viewBox="0 0 1000 180" preserveAspectRatio="none" className={cn("size-full", chart.rising ? "text-up" : "text-down")}>
            <path d="M 0 45 H 1000 M 0 90 H 1000 M 0 135 H 1000" className="fill-none stroke-border-soft" strokeWidth="1" />
            <path d={chart.area} fill="currentColor" opacity="0.1" />
            <polyline
              points={chart.line}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : loading || connection === "connecting" ? (
          <div className="flex size-full flex-col justify-end gap-2 p-2" role="status">
            <Skeleton className="h-1/2 w-full" />
            <LoadingMessage className="justify-center text-center text-xs text-text-faint">
              Loading recent price history…
            </LoadingMessage>
          </div>
        ) : (
          <div className="flex size-full items-center justify-center px-4 text-center text-xs text-text-faint" role="status">
            Recent chart history is not available for this asset.
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-text-faint">
        <span>Recent market candles</span>
        <Badge variant="secondary" className={cn("text-[10px]", statusTone)}>
          {connection === "open" ? "Live feed" : connection === "connecting" ? "Connecting" : dataStatus.toLowerCase()}
        </Badge>
      </div>
    </section>
  );
}
