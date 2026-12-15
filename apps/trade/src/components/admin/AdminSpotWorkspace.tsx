"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode, SyntheticEvent } from "react";
import { CandlestickChart, ChevronDown, Coins, RefreshCw, Search, Users } from "lucide-react";
import { UserSpotHoldingsPanel } from "@/components/admin/UserSpotHoldingsPanel";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/Input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/Skeleton";
import { IdentityTile } from "@/components/ui/Initial";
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

      <Card className="gap-0">
        <CardHeader className="gap-1 pb-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <CardTitle className="text-base">Spot accounts</CardTitle>
              <CardDescription>
                Accounts are grouped together. Expand a row to inspect that user&apos;s Spot positions.
              </CardDescription>
            </div>
            <Badge variant="secondary" className="shrink-0">
              {loading && accounts.length === 0
                ? "Loading"
                : `${totalAccounts.toLocaleString("en-US")} ${totalAccounts === 1 ? "account" : "accounts"}`}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="Search user, email, account, or asset"
              aria-label="Search Spot accounts"
              className="h-10 sm:flex-1"
              startIcon={<Search size={13} strokeWidth={2} aria-hidden />}
            />
            <Select
              value={category}
              onValueChange={(value) => {
                if (value === "ALL" || value === "STOCK" || value === "CRYPTO") setCategory(value);
              }}
            >
              <SelectTrigger aria-label="Filter Spot accounts by asset class" className="h-10 w-full sm:w-44">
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

          {loading && accounts.length === 0 && (
            <div className="flex flex-col gap-2" role="status" aria-label="Loading Spot accounts">
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-28 w-full" />
              <Skeleton className="h-28 w-full" />
            </div>
          )}

          {!loading && !error && accounts.length === 0 && (
            <div className="flex flex-col items-center rounded-xl bg-muted/30 px-4 py-8 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <CandlestickChart size={18} aria-hidden />
              </span>
              <p className="mt-2 text-sm font-medium">
                {query || category !== "ALL" ? "No matching Spot accounts" : "No active Spot accounts"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {query || category !== "ALL"
                  ? "Try another search or clear the asset-class filter."
                  : "User portfolios will appear here when an account holds an approved asset."}
              </p>
            </div>
          )}

          {accounts.length > 0 && (
            <div className="flex flex-col gap-2">
              {accounts.map((account) => (
                <SpotAccountDropdown
                  key={account.user.id}
                  account={account}
                  category={category === "ALL" ? undefined : category}
                />
              ))}
            </div>
          )}

          {nextCursor && (
            <div className="flex justify-center border-t border-border/60 pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                <RefreshCw size={13} aria-hidden className={loadingMore ? "animate-spin" : undefined} />
                {loadingMore ? "Loading accounts..." : "Load more accounts"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SpotAccountDropdown({
  account,
  category,
}: {
  account: AdminSpotAccount;
  category?: Exclude<SpotCategory, "ALL">;
}) {
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const userName = account.user.name ?? account.user.email ?? "User";

  const handleToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const isOpen = event.currentTarget.open;
    setOpen(isOpen);
    if (isOpen) setHasOpened(true);
  };

  return (
    <details
      className="group overflow-hidden rounded-xl border border-border/60 bg-card"
      onToggle={handleToggle}
    >
      <summary
        className="list-none cursor-pointer select-none p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-4 [&::-webkit-details-marker]:hidden"
        aria-label={`Toggle Spot holdings for ${userName}`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <UserAvatar identity={account.user.id} name={userName} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <p className="truncate text-sm font-semibold">{account.user.name ?? "Unnamed account"}</p>
                <Badge variant="secondary" className="shrink-0 text-[10px]">
                  {account.positionCount} {account.positionCount === 1 ? "position" : "positions"}
                </Badge>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {account.user.email ?? "No email"} · #{account.user.accountNo ?? "—"}
              </p>
            </div>
            <ChevronDown
              size={16}
              aria-hidden
              className="shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:w-2/3 sm:max-w-140 sm:grid-cols-3">
            <AccountMetric label="Cost basis" value={formatUsd(account.costBasisUsd)} />
            <AccountMetric
              label="Known market value"
              value={formatUsd(account.marketValueUsd)}
              detail={`${account.pricedPositions}/${account.positionCount} marked`}
            />
            <div className="col-span-2 sm:col-span-1">
              <AccountMetric
                label="Known unrealized P/L"
                value={formatUsd(account.unrealizedPnlUsd)}
                detail={`${account.markedPositions}/${account.positionCount} marked`}
                tone={pnlTone(account.unrealizedPnlUsd)}
              />
            </div>
          </div>
        </div>
      </summary>
      {hasOpened && (
        <div hidden={!open} className="border-t border-border/60 bg-muted/10 p-2 sm:p-3">
          <UserSpotHoldingsPanel userId={account.user.id} category={category} />
        </div>
      )}
    </details>
  );
}

function AccountMetric({
  label,
  value,
  detail,
  tone = "text-foreground",
}: {
  label: string;
  value: string;
  detail?: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg bg-muted/35 px-2.5 py-2">
      <p className="truncate text-[9px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={`mt-1 truncate text-xs font-semibold tabular-nums ${tone}`}>{value}</p>
      {detail && <p className="mt-0.5 truncate text-[9px] text-muted-foreground">{detail}</p>}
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
    <Card className="glass-stat-surface gap-0 py-0 shadow-panel">
      <CardContent className="flex items-start gap-3 p-4">
        <IdentityTile tone="brand">{icon}</IdentityTile>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline justify-between gap-3">
            <CardDescription className="truncate text-xs font-medium">{label}</CardDescription>
            <p className="shrink-0 text-2xl font-semibold leading-none tabular-nums">{value}</p>
          </div>
          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{detail}</p>
        </div>
      </CardContent>
    </Card>
  );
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
