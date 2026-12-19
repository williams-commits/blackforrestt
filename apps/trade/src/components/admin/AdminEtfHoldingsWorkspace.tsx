"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BriefcaseBusiness, RefreshCw, TrendingDown, TrendingUp, Users } from "lucide-react";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { RecordList, type RecordDetailMeta } from "@/components/ui/RecordList";
import { StatCard } from "@/components/ui/StatCard";
import { UserEtfHoldingsPanel } from "./UserEtfHoldingsPanel";

interface AdminEtfAccount {
  user: {
    id: string;
    name: string | null;
    email: string | null;
    accountNo: string | null;
  };
  holdingCount: number;
  productCodes: string[];
  productNames: string[];
  principalUsd: string;
  marketValueUsd: string;
  unrealizedPnlUsd: string;
}

interface AdminEtfHoldingsResponse {
  accounts: AdminEtfAccount[];
  totalAccounts: number;
  nextCursor: string | null;
  error?: string;
}

const PAGE_SIZE = 50;

export function AdminEtfHoldingsWorkspace({ refreshToken = 0 }: { refreshToken?: number }) {
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [accounts, setAccounts] = useState<AdminEtfAccount[]>([]);
  const [totalAccounts, setTotalAccounts] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const requestGeneration = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(searchText.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const requestUrl = useCallback((cursor?: string) => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (query) params.set("q", query);
    if (cursor) params.set("cursor", cursor);
    return `/api/admin/etfs/holdings?${params.toString()}`;
  }, [query]);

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
        const payload = await response.json().catch(() => null) as AdminEtfHoldingsResponse | null;
        if (!response.ok) throw new Error(payload?.error ?? "Unable to load ETF accounts.");
        if (!isAdminEtfHoldingsResponse(payload)) throw new Error("ETF accounts response was invalid.");
        if (generation !== requestGeneration.current) return;
        setAccounts(payload.accounts);
        setTotalAccounts(payload.totalAccounts);
        setNextCursor(payload.nextCursor);
      } catch (cause) {
        if (controller.signal.aborted || generation !== requestGeneration.current) return;
        setError(cause instanceof Error ? cause.message : "Unable to load ETF accounts.");
      } finally {
        if (!controller.signal.aborted && generation === requestGeneration.current) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [refreshToken, reloadKey, requestUrl]);

  const loadMore = async () => {
    if (!nextCursor || loadingMoreRef.current) return;
    const generation = requestGeneration.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const response = await fetch(requestUrl(nextCursor), { cache: "no-store" });
      const payload = await response.json().catch(() => null) as AdminEtfHoldingsResponse | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load more ETF accounts.");
      if (!isAdminEtfHoldingsResponse(payload)) throw new Error("ETF accounts response was invalid.");
      if (generation !== requestGeneration.current) return;
      setAccounts((current) => [...current, ...payload.accounts]);
      setTotalAccounts(payload.totalAccounts);
      setNextCursor(payload.nextCursor);
    } catch (cause) {
      if (generation === requestGeneration.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load more ETF accounts.");
      }
    } finally {
      if (generation === requestGeneration.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  const refresh = () => setReloadKey((current) => current + 1);
  const holdingsLoaded = accounts.reduce((count, account) => count + account.holdingCount, 0);
  const principalLoaded = useMemo(
    () => accounts.reduce((sum, account) => sum + Number(account.principalUsd), 0),
    [accounts],
  );
  const marketValueLoaded = useMemo(
    () => accounts.reduce((sum, account) => sum + Number(account.marketValueUsd), 0),
    [accounts],
  );
  const unrealizedPnlLoaded = useMemo(
    () => accounts.reduce((sum, account) => sum + Number(account.unrealizedPnlUsd), 0),
    [accounts],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4 sm:gap-3">
        <StatCard
          label="Users holding ETFs"
          value={loading && accounts.length === 0 ? "—" : totalAccounts.toLocaleString("en-US")}
          hint="Accounts matching the current search."
          icon={<Users size={15} aria-hidden />}
        />
        <StatCard
          label="Holdings loaded"
          value={loading && accounts.length === 0 ? "—" : holdingsLoaded.toLocaleString("en-US")}
          hint={`${accounts.length.toLocaleString("en-US")} of ${totalAccounts.toLocaleString("en-US")} accounts loaded.`}
          icon={<BriefcaseBusiness size={15} aria-hidden />}
        />
        <StatCard
          label="Market value loaded"
          value={loading && accounts.length === 0 ? "—" : formatUsd(marketValueLoaded)}
          hint={`Principal ${formatUsd(principalLoaded)}`}
          icon={<BriefcaseBusiness size={15} aria-hidden />}
        />
        <StatCard
          label="Unrealized P/L loaded"
          value={loading && accounts.length === 0 ? "—" : formatUsd(unrealizedPnlLoaded)}
          hint="Open holdings marked to current ETF prices."
          icon={unrealizedPnlLoaded >= 0
            ? <TrendingUp size={15} aria-hidden />
            : <TrendingDown size={15} aria-hidden />}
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

      <RecordList<AdminEtfAccount>
        storageKey="blckforest:admin:list:etf-holders"
        ariaLabel="ETF holding account"
        title="User holdings"
        count={`${totalAccounts.toLocaleString("en-US")} ${totalAccounts === 1 ? "account" : "accounts"}`}
        description="Select a user to review each open ETF investment and its current marked value."
        rows={accounts}
        rowKey={(account) => account.user.id}
        search={{
          placeholder: "Search user, email, account, ETF, or code",
          value: searchText,
          onChange: setSearchText,
          text: (account) => `${account.user.id} ${account.user.name ?? ""} ${account.user.email ?? ""} ${account.user.accountNo ?? ""} ${account.productCodes.join(" ")} ${account.productNames.join(" ")}`,
        }}
        leading={(account) => ({
          icon: <UserAvatar identity={account.user.id} name={account.user.name ?? account.user.email} size="sm" />,
          tone: "muted",
          title: account.user.name ?? account.user.email ?? "Unnamed account",
          secondary: `${account.user.email ?? "No email"} · #${account.user.accountNo ?? "—"}`,
        })}
        columns={[
          {
            key: "holdingCount",
            label: "Holdings",
            sortable: true,
            align: "right",
            render: (account) => <span className="tabular-nums">{account.holdingCount}</span>,
          },
          {
            key: "principalUsd",
            label: "Principal",
            sortable: true,
            align: "right",
            render: (account) => <span className="tabular-nums">{formatUsd(Number(account.principalUsd))}</span>,
          },
          {
            key: "marketValueUsd",
            label: "Market value",
            sortable: true,
            align: "right",
            render: (account) => <span className="tabular-nums">{formatUsd(Number(account.marketValueUsd))}</span>,
          },
          {
            key: "unrealizedPnlUsd",
            label: "Unrealized P/L",
            sortable: true,
            align: "right",
            render: (account) => (
              <span className={`font-semibold tabular-nums ${pnlTone(account.unrealizedPnlUsd)}`}>
                {formatUsd(Number(account.unrealizedPnlUsd))}
              </span>
            ),
          },
        ]}
        sortValue={(account, key) => {
          switch (key) {
            case "holdingCount": return account.holdingCount;
            case "principalUsd": return Number(account.principalUsd);
            case "marketValueUsd": return Number(account.marketValueUsd);
            case "unrealizedPnlUsd": return Number(account.unrealizedPnlUsd);
            default: return "";
          }
        }}
        initialSort={{ key: "marketValueUsd", direction: "desc" }}
        loading={loading && accounts.length === 0}
        loadingMore={loadingMore}
        hasMore={nextCursor !== null}
        onLoadMore={() => void loadMore()}
        detailTitle="ETF user holdings"
        sheetWidth="sm:max-w-4xl"
        renderDetailHero={(account) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <UserAvatar identity={account.user.id} name={account.user.name ?? account.user.email} size="lg" />
            <div className="text-sm font-semibold">{account.user.name ?? "Unnamed account"}</div>
            <div className="text-xs text-muted-foreground">{account.user.email ?? "No email"} · #{account.user.accountNo ?? "—"}</div>
          </div>
        )}
        renderDetailMeta={(account): RecordDetailMeta[] => [
          { label: "Open holdings", value: account.holdingCount.toLocaleString("en-US") },
          { label: "ETF products", value: account.productCodes.join(", ") || "—" },
          { label: "Principal", value: formatUsd(Number(account.principalUsd)) },
          { label: "Market value", value: formatUsd(Number(account.marketValueUsd)) },
          { label: "Unrealized P/L", value: formatUsd(Number(account.unrealizedPnlUsd)) },
        ]}
        renderDetailExtra={(account) => <UserEtfHoldingsPanel userId={account.user.id} />}
        emptyTitle={query ? "No matching ETF accounts" : "No users holding ETFs"}
        emptyHint={query
          ? "Try another search term."
          : "User accounts will appear here when an ETF investment is open."}
        emptyIcon={<BriefcaseBusiness size={18} aria-hidden />}
      />
    </div>
  );
}

function isAdminEtfHoldingsResponse(value: unknown): value is AdminEtfHoldingsResponse {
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
      typeof account.holdingCount === "number" &&
      Array.isArray(account.productCodes) &&
      account.productCodes.every((code) => typeof code === "string") &&
      Array.isArray(account.productNames) &&
      account.productNames.every((name) => typeof name === "string") &&
      typeof account.principalUsd === "string" &&
      typeof account.marketValueUsd === "string" &&
      typeof account.unrealizedPnlUsd === "string";
  });
}

function formatUsd(value: number): string {
  return Number.isFinite(value)
    ? value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

function pnlTone(value: string): string {
  const amount = Number(value);
  if (amount > 0) return "text-up";
  if (amount < 0) return "text-down";
  return "text-foreground";
}
