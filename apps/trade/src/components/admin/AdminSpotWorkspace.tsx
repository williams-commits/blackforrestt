"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CandlestickChart, Coins, RefreshCw, Users } from "lucide-react";
import { UserSpotHoldingsPanel } from "@/components/admin/UserSpotHoldingsPanel";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { RecordList, type RecordDetailMeta } from "@/components/ui/RecordList";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "@/components/ui/StatCard";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { SectionHeader } from "./SectionHeader";

type SpotCategory = "ALL" | "STOCK" | "CRYPTO";

interface AdminSpotAccount {
  user: {
    id: string;
    name: string | null;
    email: string | null;
    accountNo: string | null;
  };
  positionCount: number;
  assetSymbols: string[];
  costBasisUsd: string;
  realizedPnlUsd: string;
  marketValueUsd: string | null;
  unrealizedPnlUsd: string | null;
  pricedPositions: number;
  markedPositions: number;
}

interface AdminSpotHoldingsResponse {
  accounts: AdminSpotAccount[];
  totalAccounts: number;
  nextCursor: string | null;
  error?: string;
}

const PAGE_SIZE = 50;

export function AdminSpotWorkspace() {
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SpotCategory>("ALL");
  const [accounts, setAccounts] = useState<AdminSpotAccount[]>([]);
  const [totalAccounts, setTotalAccounts] = useState(0);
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
    setAccounts([]);
    setTotalAccounts(0);
    setNextCursor(null);

    void (async () => {
      try {
        const response = await fetch(requestUrl(), { cache: "no-store", signal: controller.signal });
        const payload = await response.json().catch(() => null) as AdminSpotHoldingsResponse | null;
        if (!response.ok) throw new Error(payload?.error ?? "Unable to load Spot accounts.");
        if (!isAdminSpotHoldingsResponse(payload)) {
          throw new Error("Spot accounts response was invalid.");
        }
        if (generation !== requestGeneration.current) return;
        setAccounts(payload.accounts);
        setTotalAccounts(payload.totalAccounts);
        setNextCursor(payload.nextCursor);
      } catch (cause) {
        if (controller.signal.aborted || generation !== requestGeneration.current) return;
        setError(cause instanceof Error ? cause.message : "Unable to load Spot accounts.");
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
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load more Spot accounts.");
      if (!isAdminSpotHoldingsResponse(payload)) {
        throw new Error("Spot accounts response was invalid.");
      }
      if (generation !== requestGeneration.current) return;
      setAccounts((current) => [...current, ...payload.accounts]);
      setTotalAccounts(payload.totalAccounts);
      setNextCursor(payload.nextCursor);
    } catch (cause) {
      if (generation === requestGeneration.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load more Spot accounts.");
      }
    } finally {
      if (generation === requestGeneration.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  const refresh = () => setRefreshKey((current) => current + 1);
  const positionsLoaded = accounts.reduce((count, account) => count + account.positionCount, 0);
  const assetsLoaded = new Set(accounts.flatMap((account) => account.assetSymbols)).size;
  const summaryLoading = loading && accounts.length === 0;
  const accountNoun = accounts.length === 1 ? "account" : "accounts";
  const positionNoun = positionsLoaded === 1 ? "position" : "positions";

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        eyebrow="Trading operations"
        title="Spot oversight"
        description="Review user-owned Spot portfolios, marked values, and cost basis across the platform."
        icon={<CandlestickChart size={19} strokeWidth={1.8} />}
        onRefresh={refresh}
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 sm:gap-3">
        <SummaryCard
          label="Accounts matching filters"
          value={summaryLoading ? "—" : totalAccounts.toLocaleString("en-US")}
          detail="Active Spot holders matching your search and asset class."
          icon={<Users size={15} aria-hidden />}
        />
        <SummaryCard
          label="Accounts loaded"
          value={summaryLoading ? "—" : accounts.length.toLocaleString("en-US")}
          detail={`${accounts.length.toLocaleString("en-US")} of ${totalAccounts.toLocaleString("en-US")} matching account groups loaded.`}
          icon={<CandlestickChart size={15} aria-hidden />}
        />
        <SummaryCard
          label="Distinct assets in view"
          value={summaryLoading ? "—" : assetsLoaded.toLocaleString("en-US")}
          detail={`${positionsLoaded.toLocaleString("en-US")} active ${positionNoun} across ${accounts.length.toLocaleString("en-US")} loaded ${accountNoun}.`}
          icon={<Coins size={15} aria-hidden />}
        />
      </div>

      {error && (
        <Alert tone="err" role="alert">
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button type="button" size="sm" variant="outline" onClick={refresh}>
              <RefreshCw data-icon="inline-start" />Retry
            </Button>
          </div>
        </Alert>
      )}

      <RecordList<AdminSpotAccount>
        storageKey="blckforest:admin:list:spot-accounts"
        ariaLabel="Spot account"
        title="Spot accounts"
        count={`${totalAccounts.toLocaleString("en-US")} ${totalAccounts === 1 ? "account" : "accounts"}`}
        description="Select an account to inspect its Spot holdings and portfolio details."
        rows={accounts}
        rowKey={(account) => account.user.id}
        search={{
          placeholder: "Search user, email, account, or asset",
          value: searchText,
          onChange: setSearchText,
          text: (account) => `${account.user.id} ${account.user.name ?? ""} ${account.user.email ?? ""} ${account.user.accountNo ?? ""} ${account.assetSymbols.join(" ")}`,
        }}
        filters={
          <Select
            value={category}
            onValueChange={(value) => {
              if (value === "ALL" || value === "STOCK" || value === "CRYPTO") setCategory(value);
            }}
          >
            <SelectTrigger size="sm" className="w-full md:w-40" aria-label="Filter Spot accounts by asset class">
              <SelectValue />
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
        leading={(account) => ({
          icon: <UserAvatar identity={account.user.id} name={account.user.name ?? account.user.email} size="sm" />,
          tone: "muted",
          title: account.user.name ?? account.user.email ?? "Unnamed account",
          secondary: `${account.user.email ?? "No email"} · #${account.user.accountNo ?? "—"}`,
        })}
        columns={[
          {
            key: "positionCount",
            label: "Positions",
            sortable: true,
            align: "right",
            render: (account) => <span className="tabular-nums">{account.positionCount}</span>,
          },
          {
            key: "costBasisUsd",
            label: "Cost basis",
            sortable: true,
            align: "right",
            render: (account) => <span className="tabular-nums">{formatUsd(account.costBasisUsd)}</span>,
          },
          {
            key: "marketValueUsd",
            label: "Market value",
            sortable: true,
            align: "right",
            render: (account) => <span className="tabular-nums">{formatUsd(account.marketValueUsd)}</span>,
          },
          {
            key: "unrealizedPnlUsd",
            label: "Unrealized P/L",
            sortable: true,
            align: "right",
            render: (account) => <span className={`font-semibold tabular-nums ${pnlTone(account.unrealizedPnlUsd)}`}>{formatUsd(account.unrealizedPnlUsd)}</span>,
          },
        ]}
        sortValue={(account, key) => {
          switch (key) {
            case "positionCount": return account.positionCount;
            case "costBasisUsd": return Number(account.costBasisUsd);
            case "marketValueUsd": return account.marketValueUsd === null ? Number.NEGATIVE_INFINITY : Number(account.marketValueUsd);
            case "unrealizedPnlUsd": return account.unrealizedPnlUsd === null ? Number.NEGATIVE_INFINITY : Number(account.unrealizedPnlUsd);
            default: return "";
          }
        }}
        initialSort={{ key: "costBasisUsd", direction: "desc" }}
        loading={loading && accounts.length === 0}
        loadingMore={loadingMore}
        hasMore={nextCursor !== null}
        onLoadMore={() => void loadMore()}
        detailTitle="Spot account details"
        sheetWidth="sm:max-w-4xl"
        renderDetailHero={(account) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <UserAvatar identity={account.user.id} name={account.user.name ?? account.user.email} size="lg" />
            <div className="text-sm font-semibold">{account.user.name ?? "Unnamed account"}</div>
            <div className="text-xs text-muted-foreground">{account.user.email ?? "No email"} · #{account.user.accountNo ?? "—"}</div>
          </div>
        )}
        renderDetailMeta={(account): RecordDetailMeta[] => [
          { label: "Positions", value: account.positionCount.toLocaleString("en-US") },
          { label: "Assets", value: account.assetSymbols.join(", ") || "—" },
          { label: "Cost basis", value: formatUsd(account.costBasisUsd) },
          { label: "Known market value", value: `${formatUsd(account.marketValueUsd)} · ${account.pricedPositions}/${account.positionCount} marked` },
          { label: "Known unrealized P/L", value: `${formatUsd(account.unrealizedPnlUsd)} · ${account.markedPositions}/${account.positionCount} marked` },
          { label: "Realized P/L", value: formatUsd(account.realizedPnlUsd) },
        ]}
        renderDetailExtra={(account) => (
          <UserSpotHoldingsPanel
            userId={account.user.id}
            category={category === "ALL" ? undefined : category}
          />
        )}
        emptyTitle={query || category !== "ALL" ? "No matching Spot accounts" : "No active Spot accounts"}
        emptyHint={query || category !== "ALL"
          ? "Try another search or clear the asset-class filter."
          : "User portfolios will appear here when an account holds an approved asset."}
        emptyIcon={<CandlestickChart size={18} aria-hidden />}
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
  return <StatCard label={label} value={value} hint={detail} icon={icon} />;
}

function isAdminSpotHoldingsResponse(value: unknown): value is AdminSpotHoldingsResponse {
  if (!value || typeof value !== "object") return false;
  const response = value as Record<string, unknown>;
  if (
    !Array.isArray(response.accounts) ||
    typeof response.totalAccounts !== "number" ||
    (response.nextCursor != null && typeof response.nextCursor !== "string")
  ) return false;

  return response.accounts.every((value) => {
    if (!value || typeof value !== "object") return false;
    const account = value as Record<string, unknown>;
    if (!account.user || typeof account.user !== "object") return false;
    const user = account.user as Record<string, unknown>;
    return typeof user.id === "string" &&
      (typeof user.name === "string" || user.name === null) &&
      (typeof user.email === "string" || user.email === null) &&
      (typeof user.accountNo === "string" || user.accountNo === null) &&
      typeof account.positionCount === "number" &&
      Array.isArray(account.assetSymbols) &&
      account.assetSymbols.every((symbol) => typeof symbol === "string") &&
      typeof account.costBasisUsd === "string" &&
      typeof account.realizedPnlUsd === "string" &&
      (typeof account.marketValueUsd === "string" || account.marketValueUsd === null) &&
      (typeof account.unrealizedPnlUsd === "string" || account.unrealizedPnlUsd === null) &&
      typeof account.pricedPositions === "number" &&
      typeof account.markedPositions === "number";
  });
}

function formatUsd(value: string | null): string {
  if (value == null) return "—";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function pnlTone(value: string | null): string {
  if (value == null) return "text-muted-foreground";
  const amount = Number(value);
  if (amount > 0) return "text-up";
  if (amount < 0) return "text-down";
  return "text-foreground";
}
