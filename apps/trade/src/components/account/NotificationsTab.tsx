"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/Alert";
import { Bell, CheckCheck, ChevronDown, MessageCircle, RefreshCw, Search, X } from "lucide-react";
import { SimpleDialog as Dialog } from "@/components/ui/Dialog";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fmtAgo, fmtDateTime } from "@/lib/dates";
import { notificationMeta, notificationTileClass } from "@/lib/notificationMeta";

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

const PAGE_SIZE = 10;

const GROUP_LABELS: Record<string, string> = {
  all: "All",
  messages: "Messages",
  payments: "Payments",
  trades: "Trades",
  account: "Account",
};

const TYPE_TONES: Record<string, string> = {
  ADMIN_MESSAGE: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  ADMIN_BROADCAST: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  ADMIN_CHAT: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  CUSTOMER_MESSAGE: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  TRADE_OPENED: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  TRADE_CLOSED: "bg-muted text-muted-foreground",
  ACCOUNT_STATUS: "bg-(--term-danger-bg) text-(--term-danger-fg)",
  PAYMENT_APPROVED: "bg-(--term-success-bg) text-(--term-success-fg)",
  PAYMENT_REJECTED: "bg-(--term-danger-bg) text-(--term-danger-fg)",
  PAYMENT_PREPARED: "bg-(--term-warning-bg) text-(--term-warning-fg)",
  PAYMENT_CANCELLED: "bg-muted text-muted-foreground",
  PAYMENT_REVERSED: "bg-muted text-muted-foreground",
};

/** Persisted notification feed — tonal rows with unread emphasis, category
 *  filtering, mark-all-read, and Load more over the paginated API. Rows open a
 *  detail modal (opening an unread item marks it read). */
export function NotificationsTab({ onActivity, onOpenMessages }: { onActivity?: () => void; onOpenMessages?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [accumulated, setAccumulated] = useState<NotificationRow[]>([]);
  const [selected, setSelected] = useState<NotificationRow | null>(null);
  const [group, setGroup] = useState("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const queryClient = useQueryClient();

  // Server state via react-query: 15s auto-sync while the tab is visible
  // (interval pauses in background tabs) + immediate refetch whenever the
  // shell's badge watcher reports new activity. Pages accumulate client-side
  // so Load more extends the feed without losing rows.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(queryText.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [queryText]);

  const { data, isPending, isFetching, error: queryError, refetch } = useQuery({
    queryKey: ["account-notifications", page, group, unreadOnly, debouncedQuery],
    queryFn: async () => {
      const params = new URLSearchParams({
        scope: "all",
        limit: String(PAGE_SIZE),
        offset: String((page - 1) * PAGE_SIZE),
      });
      if (group !== "all") params.set("group", group);
      if (unreadOnly) params.set("unreadOnly", "1");
      if (debouncedQuery) params.set("q", debouncedQuery);
      const response = await fetch(`/api/notifications?${params.toString()}`, { cache: "no-store" });
      const payload = await response.json().catch(() => null) as {
        notifications?: NotificationRow[];
        unreadCount?: number;
        groupCounts?: Record<string, number>;
        totalCount?: number;
        hasMore?: boolean;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load notifications.");
      return {
        items: payload?.notifications ?? [],
        unreadCount: payload?.unreadCount ?? 0,
        groupCounts: payload?.groupCounts ?? { all: 0, messages: 0, payments: 0, trades: 0, account: 0 },
        totalCount: payload?.totalCount ?? 0,
        hasMore: payload?.hasMore ?? false,
      };
    },
    refetchInterval: 15_000,
    staleTime: 10_000,
  });

  // First page replaces the feed (filters changed / fresh sync); later pages
  // append. Keyed by id so re-syncs never duplicate rows.
  useEffect(() => {
    if (!data) return;
    setAccumulated((prev) => {
      if (page === 1) return data.items;
      const seen = new Set(prev.map((i) => i.id));
      return [...prev, ...data.items.filter((i) => !seen.has(i.id))];
    });
  }, [data, page]);

  const unreadCount = data?.unreadCount ?? 0;
  const groupCounts = data?.groupCounts ?? { all: 0, messages: 0, payments: 0, trades: 0, account: 0 };
  const error = queryError instanceof Error ? queryError.message : null;
  const hasMore = data?.hasMore ?? false;
  const totalCount = data?.totalCount ?? 0;

  useEffect(() => {
    const onCountsChanged = () => void queryClient.invalidateQueries({ queryKey: ["account-notifications"] });
    window.addEventListener("blckforest:counts-changed", onCountsChanged);
    return () => window.removeEventListener("blckforest:counts-changed", onCountsChanged);
  }, [queryClient]);

  async function markRead(id: string) {
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to mark this notification as read.");
      const readAt = new Date().toISOString();
      setSelected((current) => current?.id === id ? { ...current, readAt } : current);
      setAccumulated((current) => unreadOnly
        ? current.filter((item) => item.id !== id)
        : current.map((item) => item.id === id ? { ...item, readAt } : item));
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ["account-notifications"] });
      onActivity?.();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to mark this notification as read.");
    }
  }

  async function markAllRead() {
    setBusy(true);
    setActionError(null);
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to mark notifications as read.");
      const readAt = new Date().toISOString();
      setAccumulated((current) => unreadOnly
        ? []
        : current.map((item) => ({ ...item, readAt: item.readAt ?? readAt })));
      await queryClient.invalidateQueries({ queryKey: ["account-notifications"] });
      onActivity?.();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to mark notifications as read.");
    } finally {
      setBusy(false);
    }
  }

  const rows = useMemo(() => accumulated, [accumulated]);
  const activeFilterCount = (group !== "all" ? 1 : 0) + (unreadOnly ? 1 : 0) + (queryText.trim() ? 1 : 0);
  const hasActiveFilters = activeFilterCount > 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">  
            <Bell size={16} strokeWidth={1.8} aria-hidden />
          </span>
          Notifications
        </CardTitle>
        <CardDescription>Your full notification history — available whenever you sign in.</CardDescription>
        <div className="col-span-full w-full min-w-0 space-y-3 pt-2">
          <div className="flex w-full min-w-0 flex-col gap-2 sm:flex-row">
            <label className="relative min-w-0 flex-1">
              <Search size={14} strokeWidth={2} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={queryText}
                onChange={(event) => {
                  setQueryText(event.target.value);
                  setPage(1);
                  setAccumulated([]);
                }}
                placeholder="Search notifications"
                className="h-9 w-full rounded-lg border border-border bg-background/70 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
            </label>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {Object.entries(GROUP_LABELS).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => { setGroup(key); setPage(1); setAccumulated([]); }}
                aria-pressed={group === key}
                className={`h-8 rounded-full border px-3 text-xs font-medium transition-colors ${
                  group === key
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background/70 text-muted-foreground hover:bg-muted"
                }`}
              >
                {label}{groupCounts[key] > 0 ? ` ${groupCounts[key] > 99 ? "99+" : groupCounts[key]}` : ""}
              </button>
            ))}
            <button
              type="button"
              onClick={() => { setUnreadOnly((value) => !value); setPage(1); setAccumulated([]); }}
              aria-pressed={unreadOnly}
              className={`h-8 rounded-full border px-3 text-xs font-medium transition-colors ${
                unreadOnly
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background/70 text-muted-foreground hover:bg-muted"
              }`}
            >
              Unread{unreadCount > 0 ? ` ${unreadCount > 99 ? "99+" : unreadCount}` : ""}
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => { setGroup("all"); setUnreadOnly(false); setQueryText(""); setDebouncedQuery(""); setPage(1); setAccumulated([]); }}
                className="h-8 rounded-full px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </div>
        {unreadCount > 0 && (
          <CardAction className="flex items-center gap-2">
            <Badge className="bg-primary text-primary-foreground">{unreadCount} unread</Badge>
            <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => void markAllRead()}>
              <CheckCheck size={12} strokeWidth={2} aria-hidden /> Mark all read
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        {error && <Alert tone="err">{error}</Alert>}
        {actionError && selected === null && <Alert tone="err">{actionError}</Alert>}

        {isPending && page === 1 ? (
          <div className="space-y-2" role="status" aria-label="Loading notifications">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted/50" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Bell size={18} strokeWidth={1.75} aria-hidden />
            </div>
            <p className="text-sm font-medium">
              {hasActiveFilters
                ? "No notifications match these filters."
                : "No notifications yet."}
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3 px-1 text-xs text-muted-foreground">
              <span>{totalCount.toLocaleString()} notification{totalCount === 1 ? "" : "s"}</span>
              <Button type="button" size="sm" variant="ghost" loading={isFetching} onClick={() => void refetch()}>
                <RefreshCw size={12} strokeWidth={2} aria-hidden /> Refresh
              </Button>
            </div>
            <ul className="space-y-2">
              {rows.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => {
                      // Opening the detail modal marks the notification read —
                      // the user has seen it; no second click required.
                      if (!item.readAt) void markRead(item.id);
                      setSelected(item);
                    }}
                    className={`w-full rounded-2xl p-4 text-left transition-colors bg-muted/30 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
                      item.readAt ? "bg-card" : "bg-panel-2/70"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${notificationTileClass(item.type)}`}>
                        {(() => { const M = notificationMeta(item.type); return <M.icon size={15} strokeWidth={2} aria-hidden />; })()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm font-medium">{item.title}</span>
                            {!item.readAt && <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-label="New" />}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{fmtAgo(item.createdAt)}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.body}</p>
                        <span className={`mt-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide ${TYPE_TONES[item.type] ?? "bg-muted text-muted-foreground"}`}>
                          {notificationMeta(item.type).label}
                        </span>
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            {hasMore && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <Button type="button" variant="outline" size="sm" loading={isFetching && page > 1} onClick={() => setPage((p) => p + 1)}>
                  <ChevronDown size={13} strokeWidth={2} aria-hidden /> Load more
                </Button>
                <span className="text-xs text-muted-foreground tabular-nums">{rows.length} of {totalCount.toLocaleString()} loaded</span>
              </div>
            )}
          </>
        )}
      </CardContent>

      <Dialog
        open={selected !== null}
        onClose={() => setSelected(null)}
        title={selected?.title ?? "Notification"}
        description={selected ? `${fmtDateTime(selected.createdAt)} · ${fmtAgo(selected.createdAt)}` : undefined}
        className="sm:max-w-md"
      >
        {selected && (
          <div className="space-y-4 px-5 py-4">
            {actionError && <Alert tone="err">{actionError}</Alert>}
            <div className="flex items-center gap-2.5">
              <span className={`flex size-9 items-center justify-center rounded-full ${notificationTileClass(selected.type)}`}>
                {(() => { const M = notificationMeta(selected.type); return <M.icon size={15} strokeWidth={2} aria-hidden />; })()}
              </span>
              <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${TYPE_TONES[selected.type] ?? "bg-muted text-muted-foreground"}`}>
                {notificationMeta(selected.type).label}
              </span>
              {!selected.readAt && <span className="text-xs font-semibold text-primary">● unread</span>}
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{selected.body}</p>
            <div className="flex flex-wrap justify-end gap-2">
              {(selected.type === "ADMIN_CHAT" || selected.type === "CUSTOMER_MESSAGE") && onOpenMessages && (
                <Button type="button" variant="default" onClick={() => { setSelected(null); onOpenMessages(); }}>
                  <MessageCircle size={13} strokeWidth={2} aria-hidden /> Open conversation
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={() => setSelected(null)}><X size={13} strokeWidth={2} aria-hidden /> Close</Button>
            </div>
          </div>
        )}
      </Dialog>
    </Card>
  );
}
