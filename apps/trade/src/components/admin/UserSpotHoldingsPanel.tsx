"use client";

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Coins, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/Skeleton";

interface UserSpotHolding {
  symbol: string;
  name: string;
  category: string;
  quantity: string;
  averageCostUsd: string;
  costBasisUsd: string;
  realizedPnlUsd: string;
  marketValueUsd: string | null;
  unrealizedPnlUsd: string | null;
  dataStatus: string;
}

interface UserSpotHoldingsResponse {
  holdings: UserSpotHolding[];
  error?: string;
}

export function UserSpotHoldingsPanel({
  userId,
  category,
}: {
  userId: string;
  category?: "STOCK" | "CRYPTO";
}) {
  const [holdings, setHoldings] = useState<UserSpotHolding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const visibleHoldings = useMemo(
    () => category ? holdings.filter((holding) => holding.category === category) : holdings,
    [category, holdings],
  );
  const totals = useMemo(() => visibleHoldings.reduce((summary, holding) => {
    summary.costBasis += Number(holding.costBasisUsd);
    summary.realizedPnl += Number(holding.realizedPnlUsd);
    if (holding.marketValueUsd != null) {
      summary.marketValue += Number(holding.marketValueUsd);
      summary.pricedPositions += 1;
    }
    if (holding.unrealizedPnlUsd != null) {
      summary.unrealizedPnl += Number(holding.unrealizedPnlUsd);
      summary.markedPositions += 1;
    }
    return summary;
  }, { costBasis: 0, marketValue: 0, unrealizedPnl: 0, realizedPnl: 0, pricedPositions: 0, markedPositions: 0 }), [visibleHoldings]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const response = await fetch(`/api/admin/users/${userId}/spot-holdings`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null) as UserSpotHoldingsResponse | null;
        if (!response.ok) throw new Error(payload?.error ?? "Unable to load spot holdings.");
        if (!payload || !Array.isArray(payload.holdings)) {
          throw new Error("Spot holdings response was invalid.");
        }
        setHoldings(payload.holdings);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Unable to load spot holdings.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [reloadKey, userId]);

  return (
    <Card className="gap-0">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-sm">Spot holdings</CardTitle>
            <CardDescription>
              {category
                ? `Current ${category.toLowerCase()} Spot positions, cost basis, and marked performance.`
                : "Current positions, cost basis, and marked performance."}
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!loading && !error && <Badge variant="secondary">{visibleHoldings.length} {visibleHoldings.length === 1 ? "asset" : "assets"}</Badge>}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh user spot holdings"
              title="Refresh user spot holdings"
              disabled={loading}
              onClick={() => setReloadKey((key) => key + 1)}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : undefined} aria-hidden />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {loading && holdings.length === 0 && (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading user spot holdings">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}
        {error && (
          <Alert tone="err" role="alert">
            <div className="flex w-full items-center justify-between gap-3">
              <span>{error}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReloadKey((key) => key + 1)}
              >
                <RefreshCw size={13} aria-hidden /> Retry
              </Button>
            </div>
          </Alert>
        )}
        {!loading && !error && visibleHoldings.length === 0 && (
          <div className="flex flex-col items-center rounded-xl bg-muted/30 px-4 py-6 text-center">
            <span className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Coins size={16} aria-hidden />
            </span>
            <p className="mt-2 text-sm font-medium">No active spot holdings</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {category
                ? `This user does not currently hold ${category.toLowerCase()} Spot assets.`
                : "This user does not currently hold spot assets."}
            </p>
          </div>
        )}
        {!loading && !error && visibleHoldings.length > 0 && (
          <>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
              <PortfolioMetric label="Cost basis" value={formatUsd(totals.costBasis.toFixed(8))} />
              <PortfolioMetric
                label="Known market value"
                value={formatUsd(totals.marketValue.toFixed(8))}
                detail={pricedDetail(totals.pricedPositions, visibleHoldings.length)}
                icon={<Coins size={13} aria-hidden />}
              />
              <PortfolioMetric
                label={totals.markedPositions === visibleHoldings.length ? "Unrealized P/L" : "Known unrealized P/L"}
                value={formatUsd(totals.unrealizedPnl.toFixed(8))}
                detail={pricedDetail(totals.markedPositions, visibleHoldings.length)}
                tone={pnlTone(totals.unrealizedPnl)}
                icon={totals.unrealizedPnl >= 0
                  ? <TrendingUp size={13} aria-hidden />
                  : <TrendingDown size={13} aria-hidden />}
              />
              <PortfolioMetric
                label="Realized P/L"
                value={formatUsd(totals.realizedPnl.toFixed(8))}
                tone={pnlTone(totals.realizedPnl)}
                icon={totals.realizedPnl >= 0
                  ? <TrendingUp size={13} aria-hidden />
                  : <TrendingDown size={13} aria-hidden />}
              />
            </div>
            <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl bg-muted/20">
              {visibleHoldings.map((holding) => (
                <div key={holding.symbol} className="grid min-w-0 gap-3 p-3 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)] sm:items-center">
                  <div className="flex min-w-0 items-center gap-3">
                    <InstrumentIcon symbol={holding.symbol} size={36} />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-semibold">{holding.symbol}</span>
                        <Badge variant="secondary" className="shrink-0 text-[10px]">{holding.category.toLowerCase()}</Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">{holding.name}</p>
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {formatQuantity(holding.quantity)} units
                      </p>
                    </div>
                  </div>
                  <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3 xl:grid-cols-5">
                    <SpotHoldingMetric label="Average cost" value={`${formatUsd(holding.averageCostUsd)} / unit`} />
                    <SpotHoldingMetric label="Cost basis" value={formatUsd(holding.costBasisUsd)} />
                    <SpotHoldingMetric
                      label="Market value"
                      value={formatUsd(holding.marketValueUsd)}
                      detail={holding.marketValueUsd == null ? "Quote unavailable" : undefined}
                    />
                    <SpotHoldingMetric
                      label="Unrealized P/L"
                      value={formatUsd(holding.unrealizedPnlUsd)}
                      tone={pnlTone(holding.unrealizedPnlUsd == null ? null : Number(holding.unrealizedPnlUsd))}
                    />
                    <SpotHoldingMetric
                      label="Realized P/L"
                      value={formatUsd(holding.realizedPnlUsd)}
                      tone={pnlTone(Number(holding.realizedPnlUsd))}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PortfolioMetric({
  label,
  value,
  detail,
  tone = "text-foreground",
  icon,
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/30 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        {icon && <span className="shrink-0 text-muted-foreground">{icon}</span>}
      </div>
      <p className={`mt-1 truncate text-sm font-semibold tabular-nums ${tone}`}>{value}</p>
      {detail && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{detail}</p>}
    </div>
  );
}

function SpotHoldingMetric({
  label,
  value,
  tone = "text-foreground",
  detail,
}: {
  label: string;
  value: string;
  tone?: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 truncate text-xs font-semibold tabular-nums ${tone}`}>{value}</p>
      {detail && <p className="mt-0.5 text-[10px] text-muted-foreground">{detail}</p>}
    </div>
  );
}

function formatUsd(value: string | null): string {
  if (value == null) return "—";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function formatQuantity(value: string): string {
  const quantity = Number(value);
  return Number.isFinite(quantity) ? quantity.toLocaleString("en-US", { maximumFractionDigits: 8 }) : "—";
}

function pricedDetail(priced: number, total: number): string {
  return priced === total ? `${total} ${total === 1 ? "position" : "positions"} marked` : `${total - priced} without a usable quote`;
}

function pnlTone(value: number | null): string {
  if (value == null) return "text-muted-foreground";
  if (value > 0) return "text-up";
  if (value < 0) return "text-down";
  return "text-foreground";
}
