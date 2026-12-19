"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownToLine, BriefcaseBusiness, CircleDollarSign, Clock3, RefreshCw, TrendingUp, X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { IdentityTile } from "@/components/ui/Initial";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/label";
import { RecordList, RecordStatusChip, type RecordDetailMeta } from "@/components/ui/RecordList";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface EtfProduct {
  id: string;
  code: string;
  name: string;
  description: string | null;
  minInvestmentUsd: string;
  maxInvestmentUsd: string;
  capacityUsd: string | null;
  startingPriceUsd: string;
  currentPriceUsd: string;
  dailyPriceGrowthPercent: string;
  nextPriceAt: string;
  lockPeriodDays: number;
  remainingCapacityUsd: string | null;
}

interface EtfEnrollment {
  id: string;
  product: { id: string; code: string; name: string };
  principalUsd: string;
  units: string;
  entryPriceUsd: string;
  currentPriceUsd: string;
  currentValueUsd: string;
  unrealizedPnlUsd: string;
  realizedPnlUsd: string | null;
  dailyPriceGrowthPercent: string;
  lockPeriodDays: number;
  source: "USER" | "ADMIN";
  status: "OPEN" | "CLOSED";
  openedAt: string;
  unlocksAt: string;
  profitPaidUsd: string;
  closePriceUsd: string | null;
  closedAt: string | null;
}

interface EtfPortfolio {
  availableUsd: string;
  products: EtfProduct[];
  enrollments: EtfEnrollment[];
}

type EnrollmentStatusFilter = "ALL" | "OPEN" | "CLOSED";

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
  const [enrollmentStatusFilter, setEnrollmentStatusFilter] = useState<EnrollmentStatusFilter>("ALL");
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

  const enrollments = portfolio?.enrollments ?? [];
  const visibleEnrollments = enrollments.filter((item) =>
    enrollmentStatusFilter === "ALL" || item.status === enrollmentStatusFilter,
  );

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-brand">
            <BriefcaseBusiness size={16} aria-hidden />
            Managed investments
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">ETFs</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Buy fractional ETF units at the current price. Configured daily price growth is reflected in your holding value and settled when you close after the lock period.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing}>
          <RefreshCw data-icon="inline-start" />
          Refresh
        </Button>
      </header>

      {error && <Alert tone="err">{error} <button type="button" className="ml-2 underline" onClick={() => void refresh()}>Retry</button></Alert>}
      {actionError && <Alert tone="err">{actionError}</Alert>}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Available to invest</CardTitle>
          <CardDescription>Available USD balance from your account ledger.</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-2xl font-semibold tabular-nums">{formatUsd(portfolio?.availableUsd ?? "0")}</p>
        </CardContent>
      </Card>

      <RecordList<EtfProduct>
        ariaLabel="ETF product"
        title="Available products"
        count={portfolio?.products.length ?? 0}
        description="Prices update daily at the configured growth rate. Select a product to review its price and investment terms."
        rows={portfolio?.products ?? []}
        rowKey={(product) => product.id}
        search={{
          placeholder: "Search product name, code, or terms",
          text: (product) => `${product.name} ${product.code} ${product.description ?? ""} ${product.currentPriceUsd} ${product.dailyPriceGrowthPercent} ${product.lockPeriodDays}`,
        }}
        leading={(product) => ({
          icon: <BriefcaseBusiness size={16} aria-hidden />,
          tone: "brand",
          title: product.name,
          secondary: <span className="font-mono">{product.code}</span>,
        })}
        columns={[
          {
            key: "currentPriceUsd",
            label: "Current price",
            sortable: true,
            align: "right",
            render: (product) => <span className="font-semibold tabular-nums">{formatUsd(product.currentPriceUsd)}</span>,
          },
          {
            key: "dailyPriceGrowthPercent",
            label: "Daily growth",
            sortable: true,
            align: "right",
            render: (product) => <span className="font-semibold tabular-nums text-up">{formatRate(product.dailyPriceGrowthPercent)}</span>,
          },
          {
            key: "minInvestmentUsd",
            label: "Investment range",
            sortable: true,
            align: "right",
            render: (product) => <span className="tabular-nums">{formatUsd(product.minInvestmentUsd)} – {formatUsd(product.maxInvestmentUsd)}</span>,
          },
          {
            key: "remainingCapacityUsd",
            label: "Capacity left",
            sortable: true,
            align: "right",
            render: (product) => <span className="tabular-nums">{formatUsd(product.remainingCapacityUsd)}</span>,
          },
          {
            key: "lockPeriodDays",
            label: "Lock",
            sortable: true,
            align: "right",
            render: (product) => <span className="tabular-nums">{product.lockPeriodDays} days</span>,
          },
        ]}
        sortValue={(product, key) => {
          switch (key) {
            case "currentPriceUsd": return Number(product.currentPriceUsd);
            case "dailyPriceGrowthPercent": return Number(product.dailyPriceGrowthPercent);
            case "minInvestmentUsd": return Number(product.minInvestmentUsd);
            case "remainingCapacityUsd": return product.remainingCapacityUsd === null ? Number.POSITIVE_INFINITY : Number(product.remainingCapacityUsd);
            case "lockPeriodDays": return product.lockPeriodDays;
            default: return "";
          }
        }}
        initialSort={{ key: "dailyPriceGrowthPercent", direction: "desc" }}
        loading={loading && !portfolio}
        detailTitle="ETF product details"
        renderDetailHero={(product) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <IdentityTile size="lg" tone="brand"><BriefcaseBusiness size={20} aria-hidden /></IdentityTile>
            <div className="text-sm font-semibold">{product.name}</div>
            <Badge variant="outline" className="font-mono">{product.code}</Badge>
            <div className="text-2xl font-semibold tabular-nums">{formatUsd(product.currentPriceUsd)} <span className="text-sm font-normal text-muted-foreground">per unit</span></div>
            <div className="text-sm font-semibold tabular-nums text-up">{formatRate(product.dailyPriceGrowthPercent)} daily price growth</div>
          </div>
        )}
        renderDetailMeta={(product): RecordDetailMeta[] => [
          { label: "Description", value: product.description || "No product description." },
          { label: "Starting price", value: formatUsd(product.startingPriceUsd) },
          { label: "Current price", value: formatUsd(product.currentPriceUsd) },
          { label: "Daily price growth", value: formatRate(product.dailyPriceGrowthPercent) },
          { label: "Next price update", value: new Date(product.nextPriceAt).toLocaleString() },
          { label: "Investment range", value: `${formatUsd(product.minInvestmentUsd)} – ${formatUsd(product.maxInvestmentUsd)}` },
          { label: "Capacity remaining", value: formatUsd(product.remainingCapacityUsd) },
          { label: "Lock period", value: `${product.lockPeriodDays} days` },
        ]}
        renderDetailExtra={(product) => {
          const canInvest = product.remainingCapacityUsd === null ||
            Number(product.remainingCapacityUsd) >= Number(product.minInvestmentUsd);
          return selectedProductId === product.id ? (
            <div className="flex flex-col gap-3">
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
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" loading={submitting} disabled={!canInvest} onClick={() => void enroll(product)}>
                  <CircleDollarSign data-icon="inline-start" />
                  Enroll
                </Button>
                <Button type="button" variant="outline" onClick={() => { setSelectedProductId(null); setAmount(""); }}>
                  <X data-icon="inline-start" />
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              className="w-full"
              disabled={!canInvest}
              onClick={() => { setSelectedProductId(product.id); setAmount(product.minInvestmentUsd); setActionError(null); }}
            >
              <CircleDollarSign data-icon="inline-start" />
              Invest
            </Button>
          );
        }}
        emptyTitle="No ETFs are available right now"
        emptyHint="Check back later for new investment products."
        emptyIcon={<BriefcaseBusiness size={18} aria-hidden />}
      />

      <RecordList<EtfEnrollment>
        ariaLabel="ETF investment"
        title="Your investments"
        count={`${visibleEnrollments.length} of ${enrollments.length}`}
        description="Open investments show current unrealized price movement. Appreciation is credited when the investment closes."
        rows={visibleEnrollments}
        rowKey={(item) => item.id}
        search={{
          placeholder: "Search product, code, status, or investment ID",
          text: (item) => `${item.id} ${item.product.name} ${item.product.code} ${item.status} ${item.source}`,
        }}
        filters={
          <Select value={enrollmentStatusFilter} onValueChange={(value) => {
            if (value === "ALL" || value === "OPEN" || value === "CLOSED") {
              setEnrollmentStatusFilter(value);
            }
          }}>
            <SelectTrigger size="sm" className="w-full md:w-36" aria-label="Filter investments by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All statuses</SelectItem>
                <SelectItem value="OPEN">Open</SelectItem>
                <SelectItem value="CLOSED">Closed</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        leading={(item) => ({
          icon: <TrendingUp size={16} aria-hidden />,
          tone: item.status === "OPEN" ? "brand" : "muted",
          title: item.product.name,
          secondary: <span><span className="font-mono">{item.product.code}</span> · {item.source === "ADMIN" ? "Admin enrolled" : "Self enrolled"}</span>,
        })}
        columns={[
          {
            key: "principalUsd",
            label: "Principal",
            sortable: true,
            align: "right",
            render: (item) => <span className="tabular-nums">{formatUsd(item.principalUsd)}</span>,
          },
          {
            key: "currentValueUsd",
            label: "Market / close value",
            sortable: true,
            align: "right",
            render: (item) => <span className="font-semibold tabular-nums">{formatUsd(item.currentValueUsd)}</span>,
          },
          {
            key: "unrealizedPnlUsd",
            label: "Unrealized / realized P/L",
            sortable: true,
            align: "right",
            render: (item) => {
              const pnl = Number(item.status === "OPEN" ? item.unrealizedPnlUsd : item.realizedPnlUsd ?? "0");
              return <span className={`font-semibold tabular-nums ${pnl >= 0 ? "text-up" : "text-down"}`}>{formatUsd(pnl.toFixed(8))}</span>;
            },
          },
          {
            key: "profitPaidUsd",
            label: "Profit credited",
            sortable: true,
            align: "right",
            render: (item) => <span className="tabular-nums">{formatUsd(item.profitPaidUsd)}</span>,
          },
          {
            key: "status",
            label: "Status",
            render: (item) => <RecordStatusChip tone={item.status === "OPEN" ? "brand" : "muted"}>{item.status}</RecordStatusChip>,
          },
          {
            key: "openedAt",
            label: "Opened",
            sortable: true,
            align: "right",
            render: (item) => <span className="text-xs text-muted-foreground tabular-nums">{new Date(item.openedAt).toLocaleDateString()}</span>,
          },
        ]}
        sortValue={(item, key) => {
          switch (key) {
            case "principalUsd": return Number(item.principalUsd);
            case "currentValueUsd": return Number(item.currentValueUsd);
            case "unrealizedPnlUsd": return Number(item.status === "OPEN" ? item.unrealizedPnlUsd : item.realizedPnlUsd ?? "0");
            case "profitPaidUsd": return Number(item.profitPaidUsd);
            case "status": return item.status;
            case "openedAt": return new Date(item.openedAt).getTime();
            default: return "";
          }
        }}
        initialSort={{ key: "openedAt", direction: "desc" }}
        loading={loading && !portfolio}
        detailTitle="Investment details"
        renderDetailHero={(item) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <IdentityTile size="lg" tone={item.status === "OPEN" ? "brand" : "muted"}><TrendingUp size={20} aria-hidden /></IdentityTile>
            <div className="text-sm font-semibold">{item.product.name}</div>
            <div className="font-mono text-xs text-muted-foreground">{item.product.code}</div>
            <div className="text-2xl font-semibold tabular-nums">{formatUsd(item.currentValueUsd)}</div>
            <div className="text-sm text-muted-foreground">{item.status === "OPEN" ? "Current market value" : "Value at close"}</div>
            <RecordStatusChip tone={item.status === "OPEN" ? "brand" : "muted"}>{item.status}</RecordStatusChip>
          </div>
        )}
        renderDetailMeta={(item): RecordDetailMeta[] => [
          { label: "Invested principal", value: formatUsd(item.principalUsd) },
          { label: "ETF units", value: Number(item.units).toLocaleString("en-US", { maximumFractionDigits: 8 }) },
          { label: "Entry price", value: formatUsd(item.entryPriceUsd) },
          { label: item.status === "OPEN" ? "Current price" : "Close price", value: formatUsd(item.currentPriceUsd) },
          { label: item.status === "OPEN" ? "Unrealized P/L" : "Realized P/L", value: formatUsd(item.status === "OPEN" ? item.unrealizedPnlUsd : item.realizedPnlUsd) },
          { label: "Daily price growth", value: formatRate(item.dailyPriceGrowthPercent) },
          { label: "Profit credited", value: formatUsd(item.profitPaidUsd) },
          { label: "Opened", value: new Date(item.openedAt).toLocaleString() },
          { label: "Unlocks", value: new Date(item.unlocksAt).toLocaleString() },
          { label: "Enrollment source", value: item.source === "ADMIN" ? "Admin enrolled" : "Self enrolled" },
          ...(item.closedAt ? [{ label: "Closed", value: new Date(item.closedAt).toLocaleString() }] : []),
        ]}
        renderDetailExtra={(item) => {
          const isUnlocked = Date.now() >= new Date(item.unlocksAt).getTime();
          return item.status === "OPEN" ? (
            <div className="flex flex-col gap-2">
              {!isUnlocked && (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Clock3 size={13} aria-hidden />
                  Available to close after {new Date(item.unlocksAt).toLocaleString()}.
                </p>
              )}
              <Button type="button" variant="outline" className="w-full" disabled={!isUnlocked} onClick={() => setCloseTarget(item)}>
                <ArrowDownToLine data-icon="inline-start" />
                Close investment
              </Button>
            </div>
          ) : null;
        }}
        emptyTitle="No ETF investments yet"
        emptyHint="Your active and closed investments will appear here."
        emptyIcon={<TrendingUp size={18} aria-hidden />}
      />

      <ConfirmDialog
        open={closeTarget !== null}
        title="Close ETF investment?"
        message={closeTarget ? `Sell ${Number(closeTarget.units).toLocaleString("en-US", { maximumFractionDigits: 8 })} units of ${closeTarget.product.name} at the latest daily price. The current value of ${formatUsd(closeTarget.currentValueUsd)} will be returned to available USD, including any price appreciation.` : ""}
        confirmLabel="Close investment"
        busy={closing}
        onConfirm={() => void closeEnrollment()}
        onCancel={() => { if (!closing) setCloseTarget(null); }}
      />
    </div>
  );
}
