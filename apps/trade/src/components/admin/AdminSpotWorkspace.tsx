"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CandlestickChart, Coins, RefreshCw, Users } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RecordList } from "@/components/ui/RecordList";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { SectionHeader } from "./SectionHeader";

type SpotCategory = "ALL" | "STOCK" | "CRYPTO";

interface AdminSpotHolding {
  id: string;
  user: {
    id: string;
    name: string | null;
    email: string | null;
    accountNo: string | null;
  };
  symbol: string;
  name: string;
  category: Exclude<SpotCategory, "ALL">;
  quantity: string;
  averageCostUsd: string;
  costBasisUsd: string;
  realizedPnlUsd: string;
  bidUsd: string | null;
  marketValueUsd: string | null;
  unrealizedPnlUsd: string | null;
  dataStatus: string;
  updatedAt: string;
}

interface AdminSpotHoldingsResponse {
  holdings: AdminSpotHolding[];
  total: number;
  summary: {
    activePositions: number;
    accountsHolding: number;
    assetsHeld: number;
  };
  nextCursor: string | null;
  error?: string;
}

const PAGE_SIZE = 50;

export function AdminSpotWorkspace() {
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SpotCategory>("ALL");
  const [holdings, setHoldings] = useState<AdminSpotHolding[]>([]);
  const [summary, setSummary] = useState<AdminSpotHoldingsResponse["summary"] | null>(null);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const requestGeneration = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchText.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const requestUrl = useCallback((cursor?: string) => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (query) params.set("q", query);
    if (category !== "ALL") params.set("category", category);
    if (cursor) params.set("cursor", cursor);
    return `/api/admin/spot/holdings?${params.toString()}`;
  }, [category, query]);

  useEffect(() => {
    const controller = new AbortController();
    const generation = ++requestGeneration.current;
    loadingMoreRef.current = false;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setHoldings([]);
    setSummary(null);
    setTotal(0);
    setNextCursor(null);

    void (async () => {
      try {
        const response = await fetch(requestUrl(), { cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => null) as AdminSpotHoldingsResponse | null;
        if (!response.ok) throw new Error(payload?.error ?? "Unable to load Spot holdings.");
        if (
          !payload ||
          !Array.isArray(payload.holdings) ||
          typeof payload.total !== "number" ||
          !payload.summary ||
          typeof payload.summary.activePositions !== "number" ||
          typeof payload.summary.accountsHolding !== "number" ||
          typeof payload.summary.assetsHeld !== "number"
        ) {
          throw new Error("Spot holdings response was invalid.");
        }
        if (generation !== requestGeneration.current) return;
        setHoldings(payload.holdings);
        setSummary(payload.summary);
        setTotal(payload.total);
        setNextCursor(payload.nextCursor);
      } catch (cause) {
        if (controller.signal.aborted || generation !== requestGeneration.current) return;
        setError(cause instanceof Error ? cause.message : "Unable to load Spot holdings.");
      } finally {
        if (!controller.signal.aborted && generation === requestGeneration.current) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [refreshKey, requestUrl]);

  const loadMore = async () => {
    if (!nextCursor || loadingMoreRef.current) return;
    const generation = requestGeneration.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const response = await fetch(requestUrl(nextCursor), { cache: "no-store" });
      const payload = await response.json().catch(() => null) as AdminSpotHoldingsResponse | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load more Spot holdings.");
      if (
        !payload ||
        !Array.isArray(payload.holdings) ||
        typeof payload.total !== "number" ||
        !payload.summary ||
        typeof payload.summary.activePositions !== "number" ||
        typeof payload.summary.accountsHolding !== "number" ||
        typeof payload.summary.assetsHeld !== "number"
      ) {
        throw new Error("Spot holdings response was invalid.");
      }
      if (generation !== requestGeneration.current) return;
      setHoldings((current) => [...current, ...payload.holdings]);
      setSummary(payload.summary);
      setTotal(payload.total);
      setNextCursor(payload.nextCursor);
    } catch (cause) {
      if (generation === requestGeneration.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load more Spot holdings.");
      }
    } finally {
      if (generation === requestGeneration.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  const refresh = () => setRefreshKey((current) => current + 1);
  const rows = holdings;

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        eyebrow="Trading operations"
        title="Spot oversight"
        description="Review user-owned Spot positions, marked values, and cost basis across the platform."
        icon={<CandlestickChart size={19} strokeWidth={1.8} />}
        onRefresh={refresh}
      />

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <SummaryCard
          label="Open positions"
          value={summary?.activePositions.toLocaleString("en-US") ?? "—"}
          detail="Matching the current filters"
          icon={<CandlestickChart size={15} aria-hidden />}
        />
        <SummaryCard
          label="Accounts holding"
          value={summary?.accountsHolding.toLocaleString("en-US") ?? "—"}
          detail="With a positive Spot quantity"
          icon={<Users size={15} aria-hidden />}
        />
        <SummaryCard
          label="Assets represented"
          value={summary?.assetsHeld.toLocaleString("en-US") ?? "—"}
          detail="Distinct symbols in these results"
          icon={<Coins size={15} aria-hidden />}
        />
      </div>

      {error && (
        <Alert tone="err" role="alert">
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button type="button" size="sm" variant="outline" onClick={refresh}>
              <RefreshCw size={13} aria-hidden /> Retry
            </Button>
          </div>
        </Alert>
      )}

      <RecordList<AdminSpotHolding>
        ariaLabel="Asset"
        title="User Spot positions"
        description="Current positive balances. Market values use the latest usable bid quote; unavailable marks are shown as dashes."
        count={summary == null ? "— positions" : `${total.toLocaleString("en-US")} ${total === 1 ? "position" : "positions"}`}
        rows={rows}
        rowKey={(holding) => holding.id}
        leading={(holding) => ({
          icon: <InstrumentIcon symbol={holding.symbol} size={34} />,
          title: holding.symbol,
          secondary: <span>{holding.name} · {holding.category.toLowerCase()}</span>,
        })}
        columns={[
          {
            key: "account",
            label: "Account",
            render: (holding) => (
              <div className="flex min-w-0 items-center gap-2.5">
                <UserAvatar
                  identity={holding.user.id}
                  name={holding.user.name ?? holding.user.email ?? "User"}
                  size="sm"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{holding.user.name ?? "Unnamed account"}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {holding.user.email ?? "No email"} · #{holding.user.accountNo ?? "—"}
                  </p>
                </div>
              </div>
            ),
          },
          {
            key: "quantity",
            label: "Quantity",
            align: "right",
            render: (holding) => <span className="tabular-nums">{formatQuantity(holding.quantity)}</span>,
          },
          {
            key: "costBasis",
            label: "Cost basis",
            align: "right",
            render: (holding) => <span className="tabular-nums">{formatUsd(holding.costBasisUsd)}</span>,
          },
          {
            key: "marketValue",
            label: "Market value",
            align: "right",
            render: (holding) => <span className="tabular-nums">{formatUsd(holding.marketValueUsd)}</span>,
          },
          {
            key: "unrealizedPnl",
            label: "Unrealized P/L",
            align: "right",
            render: (holding) => (
              <span className={`tabular-nums font-medium ${pnlTone(holding.unrealizedPnlUsd)}`}>
                {formatUsd(holding.unrealizedPnlUsd)}
              </span>
            ),
          },
        ]}
        sortValue={(holding, key) => {
          switch (key) {
            case "id": return holding.id;
            case "quantity": return Number(holding.quantity);
            case "costBasis": return Number(holding.costBasisUsd);
            case "marketValue": return Number(holding.marketValueUsd ?? 0);
            case "unrealizedPnl": return Number(holding.unrealizedPnlUsd ?? 0);
            default: return holding.user.name ?? holding.user.email ?? "";
          }
        }}
        initialSort={{ key: "id", direction: "asc" }}
        search={{
          placeholder: "Search asset, name, email or account",
          text: (holding) => `${holding.symbol} ${holding.name} ${holding.user.name ?? ""} ${holding.user.email ?? ""} ${holding.user.accountNo ?? ""} ${holding.user.id}`,
          value: searchText,
          onChange: setSearchText,
        }}
        filters={
          <Select
            value={category}
            onValueChange={(value) => {
              if (value === "ALL" || value === "STOCK" || value === "CRYPTO") setCategory(value);
            }}
          >
            <SelectTrigger aria-label="Filter Spot holdings by asset class" className="w-full sm:w-40">
              <SelectValue placeholder="Asset class" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All asset classes</SelectItem>
                <SelectItem value="STOCK">Stocks</SelectItem>
                <SelectItem value="CRYPTO">Crypto</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        loading={loading}
        loadingMore={loadingMore}
        hasMore={nextCursor != null}
        onLoadMore={() => void loadMore()}
        pageSize={PAGE_SIZE}
        emptyTitle={error && holdings.length === 0
          ? "Spot positions could not be loaded"
          : query || category !== "ALL"
            ? "No matching Spot positions"
            : "No active Spot positions"}
        emptyHint={error && holdings.length === 0
          ? "Retry the request to check for current positions."
          : query || category !== "ALL"
            ? "Try another search or clear the asset-class filter."
            : "User Spot positions will appear here when an account holds an approved asset."}
        emptyIcon={<CandlestickChart size={18} aria-hidden />}
        mobilePrimary={(holding) => (
          <span className="tabular-nums">{formatUsd(holding.marketValueUsd)}</span>
        )}
        detailTitle="Spot position"
        renderDetailHero={(holding) => (
          <div className="rounded-xl bg-muted/50 px-4 py-4">
            <div className="flex min-w-0 items-center gap-3">
              <InstrumentIcon symbol={holding.symbol} size={42} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{holding.symbol}</span>
                  <Badge variant="secondary">{holding.category.toLowerCase()}</Badge>
                </div>
                <p className="truncate text-sm text-muted-foreground">{holding.name}</p>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {holding.user.name ?? "Unnamed account"} · #{holding.user.accountNo ?? "—"}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className="text-base font-semibold tabular-nums">{formatUsd(holding.marketValueUsd)}</p>
                <p className="text-xs text-muted-foreground">Market value</p>
              </div>
            </div>
          </div>
        )}
        renderDetailMeta={(holding) => [
          { label: "Account email", value: holding.user.email ?? "—" },
          { label: "Quantity", value: formatQuantity(holding.quantity) },
          { label: "Average cost", value: `${formatUsd(holding.averageCostUsd)} / unit` },
          { label: "Cost basis", value: formatUsd(holding.costBasisUsd) },
          { label: "Bid", value: holding.bidUsd == null ? "—" : `${formatUsd(holding.bidUsd)} / unit` },
          { label: "Unrealized P/L", value: formatUsd(holding.unrealizedPnlUsd) },
          { label: "Realized P/L", value: formatUsd(holding.realizedPnlUsd) },
          { label: "Quote status", value: holding.dataStatus.replaceAll("_", " ").toLowerCase() },
          { label: "Last holding update", value: formatDateTime(holding.updatedAt) },
        ]}
      />
    </div>
  );
}

function SummaryCard({
  label,
  value,
  detail,
  icon,
}: {
  label: string;
  value: string;
  detail: string;
  icon: ReactNode;
}) {
  return (
    <Card className="gap-0 rounded-xl bg-card">
      <CardHeader className="gap-2 p-3 pb-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            {icon}
          </span>
          <CardDescription className="min-w-0 text-[10px] leading-tight">{label}</CardDescription>
        </div>
        <CardTitle className="truncate text-xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="px-3 pb-3 pt-0">
        <p className="sr-only text-[10px] text-muted-foreground sm:not-sr-only">{detail}</p>
      </CardContent>
    </Card>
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

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function pnlTone(value: string | null): string {
  if (value == null) return "text-muted-foreground";
  const amount = Number(value);
  if (amount > 0) return "text-up";
  if (amount < 0) return "text-down";
  return "text-foreground";
}
