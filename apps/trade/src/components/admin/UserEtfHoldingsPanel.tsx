"use client";

import { useEffect, useMemo, useState } from "react";
import { BriefcaseBusiness, RefreshCw } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/Skeleton";

interface UserEtfHolding {
  id: string;
  product: { code: string; name: string };
  principalUsd: string;
  units: string;
  entryPriceUsd: string;
  currentPriceUsd: string;
  marketValueUsd: string;
  unrealizedPnlUsd: string;
  profitPaidUsd: string;
  openedAt: string;
  unlocksAt: string;
}

interface UserEtfHoldingsResponse {
  holdings: UserEtfHolding[];
  error?: string;
}

export function UserEtfHoldingsPanel({ userId }: { userId: string }) {
  const [holdings, setHoldings] = useState<UserEtfHolding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const totals = useMemo(() => holdings.reduce((summary, holding) => {
    summary.principal += Number(holding.principalUsd);
    summary.marketValue += Number(holding.marketValueUsd);
    summary.unrealizedPnl += Number(holding.unrealizedPnlUsd);
    return summary;
  }, { principal: 0, marketValue: 0, unrealizedPnl: 0 }), [holdings]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/etf-holdings`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await response.json().catch(() => null) as UserEtfHoldingsResponse | null;
        if (!response.ok) throw new Error(payload?.error ?? "Unable to load ETF holdings.");
        if (!payload || !Array.isArray(payload.holdings)) {
          throw new Error("ETF holdings response was invalid.");
        }
        setHoldings(payload.holdings);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Unable to load ETF holdings.");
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
            <CardTitle className="text-sm">ETF holdings</CardTitle>
            <CardDescription>Open user investments marked at each ETF&apos;s latest daily price.</CardDescription>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!loading && !error && <Badge variant="secondary">{holdings.length} {holdings.length === 1 ? "holding" : "holdings"}</Badge>}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Refresh user ETF holdings"
              title="Refresh user ETF holdings"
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
          <div className="flex flex-col gap-2" role="status" aria-label="Loading user ETF holdings">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        )}
        {error && (
          <Alert tone="err" role="alert">
            <div className="flex w-full items-center justify-between gap-3">
              <span>{error}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => setReloadKey((key) => key + 1)}>
                <RefreshCw size={13} aria-hidden /> Retry
              </Button>
            </div>
          </Alert>
        )}
        {!loading && !error && holdings.length === 0 && (
          <div className="flex flex-col items-center rounded-xl bg-muted/30 px-4 py-6 text-center">
            <span className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <BriefcaseBusiness size={16} aria-hidden />
            </span>
            <p className="mt-2 text-sm font-medium">No active ETF holdings</p>
            <p className="mt-1 text-xs text-muted-foreground">This user has no open ETF investments.</p>
          </div>
        )}
        {!loading && !error && holdings.length > 0 && (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <SummaryMetric label="Principal" value={formatUsd(totals.principal)} />
              <SummaryMetric label="Market value" value={formatUsd(totals.marketValue)} />
              <SummaryMetric
                label="Unrealized P/L"
                value={formatUsd(totals.unrealizedPnl)}
                tone={pnlTone(totals.unrealizedPnl)}
              />
            </div>
            <div className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-xl bg-muted/20">
              {holdings.map((holding) => {
                const pnl = Number(holding.unrealizedPnlUsd);
                return (
                  <article key={holding.id} className="flex min-w-0 flex-col gap-3 p-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <BriefcaseBusiness size={16} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{holding.product.name}</p>
                        <p className="font-mono text-xs text-muted-foreground">{holding.product.code}</p>
                      </div>
                      <span className={`shrink-0 text-sm font-semibold tabular-nums ${pnlTone(pnl)}`}>
                        {formatUsd(pnl)}
                      </span>
                    </div>
                    <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4">
                      <HoldingMetric label="Market value" value={formatUsd(Number(holding.marketValueUsd))} />
                      <HoldingMetric label="Principal" value={formatUsd(Number(holding.principalUsd))} />
                      <HoldingMetric label="Units" value={formatQuantity(holding.units)} />
                      <HoldingMetric label="Current / entry price" value={`${formatUsd(Number(holding.currentPriceUsd))} / ${formatUsd(Number(holding.entryPriceUsd))}`} />
                      <HoldingMetric label="Profit previously credited" value={formatUsd(Number(holding.profitPaidUsd))} />
                      <HoldingMetric label="Opened" value={new Date(holding.openedAt).toLocaleDateString()} />
                      <HoldingMetric label="Unlocks" value={new Date(holding.unlocksAt).toLocaleDateString()} />
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SummaryMetric({ label, value, tone = "text-foreground" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/30 px-3 py-2.5">
      <p className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 truncate text-sm font-semibold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

function HoldingMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-xs font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function formatUsd(value: number): string {
  return Number.isFinite(value)
    ? value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function formatQuantity(value: string): string {
  const quantity = Number(value);
  return Number.isFinite(quantity) ? quantity.toLocaleString("en-US", { maximumFractionDigits: 8 }) : "—";
}

function pnlTone(value: number): string {
  if (value > 0) return "text-up";
  if (value < 0) return "text-down";
  return "text-foreground";
}
