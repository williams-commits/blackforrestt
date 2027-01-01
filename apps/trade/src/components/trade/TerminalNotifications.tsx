"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Bell, Check, CheckCheck, TrendingDown, TrendingUp, Wallet, X } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { NotificationDetailDialog, type NotificationDetailRow } from "@/components/NotificationDetailDialog";

type NotificationRow = NotificationDetailRow;

interface NotificationFeed {
  notifications: NotificationRow[];
  unreadCount: number;
}

const FETCH_LIMIT = 8;
const POLL_MS = 15_000;

function notificationIcon(type: string) {
  if (type === "TRADE_OPENED") return TrendingUp;
  if (type === "TRADE_CLOSED") return TrendingDown;
  if (type.startsWith("PAYMENT_")) return Wallet;
  return Bell;
}

function notificationTone(type: string): string {
  if (type === "TRADE_OPENED" || type === "PAYMENT_APPROVED") return "text-up";
  if (type === "TRADE_CLOSED" || type === "PAYMENT_REJECTED") return "text-down";
  return "text-brand";
}

/**
 * Persisted notification feed. Dismissal acknowledges the database row as read,
 * keeping the unread badge accurate across reloads and other account surfaces.
 */
export function TerminalNotifications() {
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [selected, setSelected] = useState<NotificationRow | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/notifications?scope=recent&limit=${FETCH_LIMIT}&unreadOnly=1`, {
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as
        | (NotificationFeed & { error?: string })
        | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to load notifications.");
      setNotifications((payload?.notifications ?? []).filter((item) => item.readAt == null));
      setUnread(payload?.unreadCount ?? 0);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load notifications.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onCountsChanged = () => void refresh();
    window.addEventListener("blckforest:counts-changed", onCountsChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("blckforest:counts-changed", onCountsChanged);
    };
  }, [refresh]);

  const dismiss = async (id: string) => {
    setDismissing(id);
    setError(null);
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to dismiss notification.");
      setNotifications((current) => current.filter((item) => item.id !== id));
      await refresh();
      window.dispatchEvent(new CustomEvent("blckforest:counts-changed"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to dismiss notification.");
    } finally {
      setDismissing(null);
    }
  };

  const clearAll = async () => {
    if (unread === 0 || clearingAll) return;
    setClearingAll(true);
    setError(null);
    try {
      const response = await fetch("/api/notifications", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      if (!response.ok) throw new Error(payload?.error ?? "Unable to clear notifications.");
      setNotifications([]);
      setUnread(0);
      window.dispatchEvent(new CustomEvent("blckforest:counts-changed"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to clear notifications.");
    } finally {
      setClearingAll(false);
    }
  };

  const openDetail = (item: NotificationRow) => {
    setOpen(false);
    setSelected({ ...item, readAt: new Date().toISOString() });
    void dismiss(item.id);
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void refresh();
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ""}`}
          className="relative flex size-8 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-panel-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Bell size={15} strokeWidth={2} aria-hidden />
          {unread > 0 && (
            <Badge className="absolute -right-0.5 -top-0.5 h-3.5 min-w-3.5 border border-canvas px-0.5 text-[8px] font-semibold leading-none">
              {unread > 99 ? "99+" : unread}
            </Badge>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 rounded-lg border border-border bg-canvas p-0 text-xs shadow-xl">
        <div className="flex items-center justify-between border-b border-border-soft bg-panel-2/50 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <Bell size={14} strokeWidth={2} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-text">Notifications</p>
              <p className="text-(length:--term-text-2xs) text-text-faint">Recent activity</p>
            </div>
          </div>
          <Badge className="shrink-0 border border-brand/15 bg-brand-soft px-2 text-(length:--term-text-2xs) font-semibold text-brand">
            {unread} unread
          </Badge>
        </div>
        <div className="max-h-80 overflow-y-auto">
          {error ? (
            <p className="px-3 py-4 text-xs text-down" role="alert">{error}</p>
          ) : notifications.length === 0 ? (
            <div className="flex flex-col items-center px-4 py-7 text-center">
              <span className="flex size-9 items-center justify-center rounded-full bg-panel-2 text-text-muted">
                <CheckCheck size={16} strokeWidth={1.8} aria-hidden />
              </span>
              <p className="mt-2 text-xs font-medium text-text">You&apos;re all caught up</p>
              <p className="mt-0.5 text-(length:--term-text-2xs) text-text-faint">
                New activity will appear here.
              </p>
            </div>
          ) : (
            <ul>
              {notifications.map((item) => {
                const Icon = notificationIcon(item.type);
                return (
                  <li key={item.id} className="flex items-start gap-2 border-b border-border-soft px-3 py-2.5 last:border-b-0">
                    <button
                      type="button"
                      onClick={() => openDetail(item)}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-2 focus-visible:outline-brand"
                    >
                      <span className={`mt-0.5 shrink-0 ${notificationTone(item.type)}`}>
                        <Icon size={13} strokeWidth={2} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-text">{item.title}</span>
                        <span className="mt-0.5 line-clamp-2 block text-(length:--term-text-2xs) text-text-muted">{item.body}</span>
                        <time className="mt-1 block text-(length:--term-text-2xs) tnum text-text-faint" dateTime={item.createdAt}>
                          {new Date(item.createdAt).toLocaleTimeString("en-GB", { hour12: false })}
                        </time>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Dismiss ${item.title}`}
                      title="Dismiss notification"
                      disabled={dismissing === item.id}
                      onClick={() => void dismiss(item.id)}
                      className="flex size-7 shrink-0 items-center justify-center rounded-md text-text-faint hover:bg-panel-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50"
                    >
                      {dismissing === item.id
                        ? <Check size={13} strokeWidth={2} aria-hidden />
                        : <X size={13} strokeWidth={2} aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="flex items-center gap-1.5 border-t border-border-soft bg-panel-2/30 p-1.5">
          <DropdownMenuItem
            disabled={unread === 0 || clearingAll}
            title="Mark all unread notifications as read"
            onSelect={(event) => {
              event.preventDefault();
              void clearAll();
            }}
            className="h-8 flex-1 justify-center gap-1.5 rounded-md px-2 text-(length:--term-text-2xs) font-medium text-text-muted focus:bg-panel-2 focus:text-text"
          >
            <CheckCheck size={13} strokeWidth={2} aria-hidden />
            <span>{clearingAll ? "Clearing…" : "Clear all"}</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            asChild
            className="h-8 flex-1 justify-center gap-1.5 rounded-md px-2 text-(length:--term-text-2xs) font-semibold text-brand focus:bg-brand-soft focus:text-brand"
          >
            <Link href="/account?tab=notifications">
              <span>View all</span>
              <ArrowRight size={13} strokeWidth={2} aria-hidden />
            </Link>
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
      <NotificationDetailDialog
        selected={selected}
        onClose={() => setSelected(null)}
        actionError={error}
        messagesHref="/account?tab=messages"
      />
    </DropdownMenu>
  );
}
