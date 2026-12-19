"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BriefcaseBusiness, Clock3, RefreshCw, TrendingUp } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/Skeleton";

interface EtfProduct {
  id: string;
  code: string;
  name: string;
  description: string | null;
  minInvestmentUsd: string;
  maxInvestmentUsd: string;
  capacityUsd: string | null;
  dailyRatePercent: string;
  lockPeriodDays: number;
  remainingCapacityUsd: string | null;
}

interface EtfEnrollment {
  id: string;
  product: { id: string; code: string; name: string };
  principalUsd: string;
  dailyRatePercent: string;
  lockPeriodDays: number;
  source: "USER" | "ADMIN";
  status: "OPEN" | "CLOSED";
  openedAt: string;
  unlocksAt: string;
  accruedDays: number;
  profitPaidUsd: string;
  closedAt: string | null;
}

interface EtfPortfolio {
  availableUsd: string;
  products: EtfProduct[];
  enrollments: EtfEnrollment[];
}

function formatUsd(value: string | null): string {
  if (value === null) return "No limit";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function formatRate(value: string): string {
  return `${Number(value).toLocaleString("en-US", { maximumFractionDigits: 4 })}%`;
}

function pendingKey(scope: string, fingerprint: string, pending: Map<string, string>): string {
  const current = pending.get(scope);
  if (current?.startsWith(`${fingerprint}:`)) return current.slice(fingerprint.length + 1);
  const key = crypto.randomUUID();
  pending.set(scope, `${fingerprint}:${key}`);
  return key;
}

export function EtfsClient() {
  const [portfolio, setPortfolio] = useState<EtfPortfolio | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeTarget, setCloseTarget] = useState<EtfEnrollment | null>(null);
  const pendingKeys = useRef(new Map<string, string>());

  const refresh = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const response = await fetch("/api/etfs", { cache: "no-store" });
      const payload = await response.json().catch(() => null) as (EtfPortfolio & { error?: string }) | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load ETFs.");
      if (!payload || !Array.isArray(payload.products) || !Array.isArray(payload.enrollments)) {
        throw new Error("ETF portfolio response was invalid.");
      }
      setPortfolio(payload);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load ETFs.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const enroll = async (product: EtfProduct) => {
    const fingerprint = `${product.id}:${amount.trim()}`;
    const key = pendingKey("enroll", fingerprint, pendingKeys.current);
    setSubmitting(true);
    setActionError(null);
    try {
      const response = await fetch("/api/etfs", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ productId: product.id, principalUsd: amount.trim() }),
      });
      const payload = await response.json().catch(() => null) as (EtfPortfolio & { error?: string }) | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to enroll in this ETF.");
      if (!payload || !Array.isArray(payload.products) || !Array.isArray(payload.enrollments)) {
        throw new Error("ETF enrollment response was invalid.");
      }
      pendingKeys.current.delete("enroll");
      setPortfolio(payload);
      setAmount("");
      setSelectedProductId(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to enroll in this ETF.");
    } finally {
      setSubmitting(false);
    }
  };

  const closeEnrollment = async () => {
    if (!closeTarget) return;
    const key = pendingKey(`close:${closeTarget.id}`, closeTarget.id, pendingKeys.current);
    setClosing(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/etfs/${encodeURIComponent(closeTarget.id)}/close`, {
        method: "POST",
        headers: { "Idempotency-Key": key },
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to close this investment.");
      pendingKeys.current.delete(`close:${closeTarget.id}`);
      setCloseTarget(null);
      await refresh(true);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to close this investment.");
    } finally {
      setClosing(false);
    }
  };

  const openEnrollments = portfolio?.enrollments.filter((item) => item.status === "OPEN") ?? [];
  const closedEnrollments = portfolio?.enrollments.filter((item) => item.status === "CLOSED") ?? [];

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-brand">
            <BriefcaseBusiness size={16} aria-hidden />
            Managed investments
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">ETFs</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Enroll in available products, receive simple daily profit credits, and close after the stated lock period.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing}>
          <RefreshCw data-icon="inline-start" />
          Refresh
        </Button>
      </header>

      {error && <Alert tone="err">{error} <button type="button" className="ml-2 underline" onClick={() => void refresh()}>Retry</button></Alert>}
      {actionError && <Alert tone="err">{actionError}</Alert>}

      {loading && !portfolio ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((item) => <Skeleton key={item} className="h-52 rounded-xl" />)}
        </div>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Available to invest</CardTitle>
              <CardDescription>Available USD balance from your account ledger.</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tabular-nums">{formatUsd(portfolio?.availableUsd ?? "0")}</p>
            </CardContent>
          </Card>

          <section aria-labelledby="available-etfs-heading" className="space-y-3">
            <div className="flex items-end justify-between gap-2">
              <div>
                <h2 id="available-etfs-heading" className="text-lg font-semibold">Available products</h2>
                <p className="text-sm text-muted-foreground">Rate and terms are fixed when you enroll.</p>
              </div>
            </div>
            {!portfolio?.products.length ? (
              <div className="rounded-xl border border-dashed p-8 text-center">
                <p className="font-medium">No ETFs are available right now.</p>
                <p className="mt-1 text-sm text-muted-foreground">Check back later for new investment products.</p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {portfolio.products.map((product) => {
                  const selected = selectedProductId === product.id;
                  return (
                    <Card key={product.id} className="h-full">
                      <CardHeader className="pb-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <CardTitle className="truncate">{product.name}</CardTitle>
                            <CardDescription className="mt-1 font-mono">{product.code}</CardDescription>
                          </div>
                          <Badge variant="secondary">{formatRate(product.dailyRatePercent)} daily</Badge>
                        </div>
                      </CardHeader>
                      <CardContent className="flex h-full flex-col gap-4">
                        {product.description && <p className="text-sm text-muted-foreground">{product.description}</p>}
                        <dl className="grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs text-muted-foreground">Minimum</dt><dd className="mt-0.5 font-medium">{formatUsd(product.minInvestmentUsd)}</dd></div>
                          <div><dt className="text-xs text-muted-foreground">Maximum</dt><dd className="mt-0.5 font-medium">{formatUsd(product.maxInvestmentUsd)}</dd></div>
                          <div><dt className="text-xs text-muted-foreground">Remaining capacity</dt><dd className="mt-0.5 font-medium">{formatUsd(product.remainingCapacityUsd)}</dd></div>
                          <div><dt className="text-xs text-muted-foreground">Lock period</dt><dd className="mt-0.5 font-medium">{product.lockPeriodDays} days</dd></div>
                        </dl>
                        {selected ? (
                          <div className="mt-auto flex flex-col gap-2">
                            <Label htmlFor={`etf-amount-${product.id}`}>Investment amount (USD)</Label>
                            <Input
                              id={`etf-amount-${product.id}`}
                              type="number"
                              min={product.minInvestmentUsd}
                              max={product.maxInvestmentUsd}
                              step="0.00000001"
                              inputMode="decimal"
                              value={amount}
                              onChange={(event) => setAmount(event.target.value)}
                              placeholder={`${product.minInvestmentUsd} – ${product.maxInvestmentUsd}`}
                            />
                            <div className="flex gap-2">
                              <Button type="button" className="flex-1" loading={submitting} onClick={() => void enroll(product)}>
                                Enroll
                              </Button>
                              <Button type="button" variant="outline" onClick={() => { setSelectedProductId(null); setAmount(""); }}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            className="mt-auto"
                            disabled={product.remainingCapacityUsd !== null && Number(product.remainingCapacityUsd) < Number(product.minInvestmentUsd)}
                            onClick={() => { setSelectedProductId(product.id); setAmount(product.minInvestmentUsd); setActionError(null); }}
                          >
                            Invest
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          <section aria-labelledby="open-etfs-heading" className="space-y-3">
            <div>
              <h2 id="open-etfs-heading" className="text-lg font-semibold">Your investments</h2>
              <p className="text-sm text-muted-foreground">Daily profit is credited to available USD after each complete 24-hour period.</p>
            </div>
            {openEnrollments.length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center">
                <p className="font-medium">No open ETF investments</p>
                <p className="mt-1 text-sm text-muted-foreground">Your active investments and accrued profit will appear here.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {openEnrollments.map((item) => {
                  const isUnlocked = Date.now() >= new Date(item.unlocksAt).getTime();
                  return (
                    <Card key={item.id}>
                      <CardContent className="flex flex-wrap items-center gap-4 py-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold">{item.product.name}</p>
                            <Badge variant="outline">{item.product.code}</Badge>
                            <Badge variant={isUnlocked ? "secondary" : "outline"}>{isUnlocked ? "Unlocked" : "Locked"}</Badge>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                            <span>Principal <strong className="text-foreground">{formatUsd(item.principalUsd)}</strong></span>
                            <span>Daily rate <strong className="text-foreground">{formatRate(item.dailyRatePercent)}</strong></span>
                            <span>Profit paid <strong className="text-foreground">{formatUsd(item.profitPaidUsd)}</strong></span>
                            <span>{item.accruedDays} accrual day{item.accruedDays === 1 ? "" : "s"}</span>
                          </div>
                          {!isUnlocked && (
                            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                              <Clock3 size={12} aria-hidden />
                              Closes after {new Date(item.unlocksAt).toLocaleString()}
                            </p>
                          )}
                        </div>
                        <Button type="button" variant="outline" size="sm" disabled={!isUnlocked} onClick={() => setCloseTarget(item)}>
                          Close investment
                        </Button>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          {closedEnrollments.length > 0 && (
            <section aria-labelledby="closed-etfs-heading" className="space-y-3">
              <h2 id="closed-etfs-heading" className="text-lg font-semibold">Closed investments</h2>
              <div className="space-y-2">
                {closedEnrollments.map((item) => (
                  <Card key={item.id}>
                    <CardContent className="flex flex-wrap items-center gap-3 py-4 text-sm">
                      <TrendingUp size={16} className="text-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 font-medium">{item.product.name} <span className="font-mono text-muted-foreground">{item.product.code}</span></span>
                      <span className="text-muted-foreground">Principal returned {formatUsd(item.principalUsd)}</span>
                      <span className="text-muted-foreground">Profit paid {formatUsd(item.profitPaidUsd)}</span>
                      <Badge variant="secondary">Closed</Badge>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <ConfirmDialog
        open={closeTarget !== null}
        title="Close ETF investment?"
        message={closeTarget ? `Return ${formatUsd(closeTarget.principalUsd)} principal from ${closeTarget.product.name} to available USD. Any profit due through the close time will be credited first.` : ""}
        confirmLabel="Close investment"
        busy={closing}
        onConfirm={() => void closeEnrollment()}
        onCancel={() => { if (!closing) setCloseTarget(null); }}
      />
    </div>
  );
}
