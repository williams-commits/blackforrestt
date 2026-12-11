"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Coins, RefreshCw, Wallet } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ChipGroup } from "@/components/ui/ChipGroup";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { InstrumentCategory, MarketDataRecord } from "@/lib/types";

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

type SpotSide = "BUY" | "SELL";

const PENDING_KEY = "blckforest:pending-spot-order";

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
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [side, setSide] = useState<SpotSide>("BUY");
  const [symbol, setSymbol] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const pendingOrder = useRef<{ fingerprint: string; key: string } | null>(null);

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

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (!portfolio) return;
    if (!portfolio.instruments.some((instrument) => instrument.symbol === symbol)) {
      const next = portfolio.instruments[0]?.symbol ?? portfolio.holdings[0]?.symbol ?? "";
      setSymbol(next);
    }
  }, [portfolio, symbol]);

  const instrument = portfolio?.instruments.find((item) => item.symbol === symbol) ?? null;
  const holding = portfolio?.holdings.find((item) => item.symbol === symbol) ?? null;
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
      await refresh(true);
      window.dispatchEvent(new CustomEvent("blckforest:counts-changed"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Spot order could not be completed.");
    } finally {
      setSubmitting(false);
    }
  };

  const chooseHoldingToSell = (item: SpotHolding) => {
    setSymbol(item.symbol);
    setSide("SELL");
    setQuantity(item.quantity);
    setActionMessage(null);
    setError(null);
  };

  const sortedHoldings = useMemo(
    () => [...(portfolio?.holdings ?? [])].sort((a, b) => a.symbol.localeCompare(b.symbol)),
    [portfolio?.holdings],
  );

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
            <p className="text-sm font-semibold tabular-nums text-text">{formatUsd(portfolio?.availableUsd)}</p>
          </div>
        </div>
      </header>

      {error && <Alert tone="err" role="alert">{error}</Alert>}
      {actionMessage && <Alert tone="ok" role="status">{actionMessage}</Alert>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)]">
        <Card className="h-fit">
          <CardHeader>
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Spot order</CardTitle>
                <CardDescription>Trades settle immediately in USD at the displayed market price.</CardDescription>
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
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="spot-asset" className="text-xs font-medium text-text-muted">Asset</Label>
              <Select value={symbol} onValueChange={setSymbol} disabled={loading || !portfolio?.instruments.length}>
                <SelectTrigger id="spot-asset" className="mt-1 h-10 w-full bg-panel-2/50">
                  <SelectValue placeholder={loading ? "Loading assets…" : "Select an asset"} />
                </SelectTrigger>
                <SelectContent>
                  {portfolio?.instruments.map((item) => (
                    <SelectItem key={item.symbol} value={item.symbol}>
                      {item.symbol} · {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {instrument && (
                <div className="mt-2 flex items-center justify-between gap-2">
                  <Badge variant="secondary">{instrument.category.toLowerCase()}</Badge>
                  <span className="text-xs text-text-muted">
                    {instrument.marketStatus === "OPEN" ? `${side === "BUY" ? "Ask" : "Bid"} ${formatUsd(unitPrice)}` : "Market closed"}
                  </span>
                </div>
              )}
              {!loading && portfolio?.instruments.length === 0 && (
                <p className="mt-2 text-xs text-text-faint">
                  No stock or crypto assets are currently enabled for spot trading.
                </p>
              )}
            </div>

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

            <div className="space-y-2 rounded-xl bg-panel-2/50 p-3">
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
              className="h-10 w-full"
              loading={submitting}
              loadingLabel={side === "BUY" ? "Placing buy order" : "Placing sell order"}
              disabled={!canSubmit || loading}
              onClick={() => void submit()}
            >
              {side === "BUY"
                ? <><ArrowDownToLine size={14} strokeWidth={2} aria-hidden /> Buy {instrument?.symbol ?? "asset"}</>
                : <><ArrowUpFromLine size={14} strokeWidth={2} aria-hidden /> Sell {instrument?.symbol ?? "asset"}</>}
            </Button>
            <p className="text-center text-[10px] leading-relaxed text-text-faint">
              Spot holdings are internal platform book entries and are not withdrawable to external wallets.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">Holdings</CardTitle>
                <CardDescription>Your spot assets, average cost, and current value.</CardDescription>
              </div>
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
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="py-8 text-center text-xs text-text-muted" role="status">Loading holdings…</p>
            ) : sortedHoldings.length === 0 ? (
              <div className="flex flex-col items-center py-9 text-center">
                <span className="flex size-10 items-center justify-center rounded-full bg-panel-2 text-text-muted">
                  <Wallet size={17} strokeWidth={1.8} aria-hidden />
                </span>
                <p className="mt-2 text-sm font-medium text-text">No spot holdings yet</p>
                <p className="mt-1 max-w-xs text-xs text-text-faint">
                  Buy an approved asset and it will appear here with its current value.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {sortedHoldings.map((item) => (
                  <div key={item.symbol} className="flex flex-wrap items-center gap-3 rounded-lg bg-panel-2/40 px-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-semibold text-text">{item.symbol}</p>
                        <Badge variant="secondary" className="text-[10px]">{item.category.toLowerCase()}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-text-muted">{item.name} · {formatQuantity(item.quantity)} units</p>
                      <p className="mt-0.5 truncate text-[11px] text-text-faint">Avg. cost {formatUsd(item.averageCostUsd)} / unit</p>
                    </div>
                    <div className="min-w-24 text-right">
                      <p className="text-sm font-semibold tabular-nums text-text">{formatUsd(item.marketValueUsd)}</p>
                      <p className={`mt-0.5 text-[11px] tabular-nums ${
                        Number(item.unrealizedPnlUsd) > 0 ? "text-up" : Number(item.unrealizedPnlUsd) < 0 ? "text-down" : "text-text-faint"
                      }`}>
                        {item.unrealizedPnlUsd == null ? "Quote unavailable" : `Unrealized ${formatUsd(item.unrealizedPnlUsd)}`}
                      </p>
                      <p className={`mt-0.5 text-[11px] tabular-nums ${
                        Number(item.realizedPnlUsd) > 0 ? "text-up" : Number(item.realizedPnlUsd) < 0 ? "text-down" : "text-text-faint"
                      }`}>Realized {formatUsd(item.realizedPnlUsd)}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!portfolio?.instruments.some((asset) => asset.symbol === item.symbol)}
                      onClick={() => chooseHoldingToSell(item)}
                    >
                      <ArrowUpFromLine size={13} strokeWidth={2} aria-hidden /> Sell
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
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
