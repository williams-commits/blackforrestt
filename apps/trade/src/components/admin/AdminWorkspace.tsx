"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useId } from "react";
import { KycReview } from "./KycReview";
import { PaymentsReview, type PaymentRequestRow } from "./PaymentsReview";
import { ReconciliationReview } from "./ReconciliationReview";
import { AdminUserActions } from "./AdminUserActions";
import { AdminSpotWorkspace } from "./AdminSpotWorkspace";
import { AdminEtfWorkspace } from "./AdminEtfWorkspace";
import { UserSpotHoldingsPanel } from "./UserSpotHoldingsPanel";
import { AdminMessages } from "./AdminMessages";
import { GroupsPanel } from "./GroupsPanel";
import { useAdminPersistentState } from "./useAdminPersistentState";
import { SectionHeader } from "./SectionHeader";
import { ClassLeveragePolicyEditor, SettingsForm, type UserSettingsConfig } from "./SettingsForm";
import type { LeveragePolicySummary } from "@/server/leverage";
import { Button } from "@/components/ui/Button";
import { SimpleDialog, SimpleDialog as Dialog } from "@/components/ui/Dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useCommandDialog } from "@/components/ui/useCommandDialog";
import { Skeleton } from "@/components/ui/Skeleton";

import { ADMIN_TAB_ICONS, TabIcon, type LucideIcon } from "@/components/ui/tabIcons";
import { ClipboardCheck, CreditCard, HeartPulse, IdCard, LayoutDashboard, LayoutGrid, BookOpenText, ListTree, PanelLeftClose, PanelLeftOpen, Plus, RotateCcw, Scale, ShieldCheck, Users, X } from "lucide-react";
import { CsvExportButton } from "@/components/ui/CsvExport";
import { createDeviceId } from "@/lib/device";
import { cn } from "@/lib/utils";
import { fmtAgo, fmtDateTime } from "@/lib/dates";
import { toast } from "@/lib/toast";
import { NativeSelect } from "@/components/ui/NativeSelect";
import { Input } from "@/components/ui/Input";
import { Checkbox } from "@/components/ui/checkbox";
import { IdentityTile, initialsOf } from "@/components/ui/Initial";
import { UserAvatar } from "@/components/ui/UserAvatar";

import type { ManagedUserRow } from "@/components/admin/AdminUserActions";
import { RecordList, RecordStatusChip, type RecordSort } from "@/components/ui/RecordList";
import { ChipGroup } from "@/components/ui/ChipGroup";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/badge";
import { ArrowDown, ArrowDownToLine, ArrowLeftRight, ArrowUp, ArrowUpFromLine, Ban, CandlestickChart, CheckCircle2, Coins, DollarSign, Download, FileText, LifeBuoy, Percent, RefreshCw, ScrollText, Search, Server, ShieldAlert, SlidersHorizontal, Tag, TrendingDown, TrendingUp, TriangleAlert, UserRound } from "lucide-react";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { SymbolLink } from "@/components/trade/SymbolLink";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatCard } from "@/components/ui/StatCard";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/Textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccountBar } from "@/components/trade/AccountBar";

type Permission = string;
type TabKey =
  | "overview"
  | "users"
  | "kyc"
  | "payments"
  | "ledger"
  | "spot"
  | "etfs"
  | "executions"
  | "reconciliation"
  | "support"
  | "messages"
  | "instruments"
  | "risk"
  | "audit"
  | "health"
  | "changes"
  | "groups";

interface Props {
  permissions: Permission[];
  simpleApproval?: boolean;
  isSimulation?: boolean;
}

interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refresh: (options?: { silent?: boolean }) => Promise<void>;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
    diagnostic?: { reference: string; detail: string };
  } & T;
  if (!response.ok) {
    const message = body.error ?? `Request failed with status ${response.status}.`;
    const diagnostic = body.diagnostic
      ? `\nDiagnostic ${body.diagnostic.reference}: ${body.diagnostic.detail}`
      : "";
    throw new Error(`${message}${diagnostic}`);
  }
  return body;
}

function useResource<T>(url: string, pollMs = 15_000): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Stale-while-revalidate: when the URL changes (search queries), keep the
  // previous data on screen while fetching — only the very first load of a
  // module shows the skeleton. Without this, every keystroke flashes the
  // whole table into a loading state.
  const hasDataRef = useRef(false);
  // Debounced searches fire overlapping requests; without a sequence guard a
  // slow response for the OLD query lands last and overwrites the fresh one.
  const requestSeqRef = useRef(0);
  const refresh = useCallback(async (options: { silent?: boolean } = {}) => {
    const requestSeq = ++requestSeqRef.current;
    if (!options.silent && !hasDataRef.current) setLoading(true);
    setError(null);
    try {
      const result = await requestJson<T>(url);
      if (requestSeqRef.current !== requestSeq) return; // superseded by a newer request
      hasDataRef.current = true;
      setData(result);
    } catch (cause) {
      if (requestSeqRef.current !== requestSeq) return;
      setError(cause instanceof Error ? cause.message : "Unable to load module.");
    } finally {
      if (requestSeqRef.current === requestSeq) setLoading(false);
    }
  }, [url]);
  useEffect(() => { void refresh(); }, [refresh]);
  // Silent polling keeps the active panel in sync with changes from other
  // operators and traders; hidden browser tabs pause their API requests.
  // Paused while the tab is hidden so background admin tabs stop loading the
  // API (the visibility listener catches up on return).
  useEffect(() => {
    if (!pollMs) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh({ silent: true });
    }, pollMs);
    const onVisible = () => {
      if (!document.hidden) void refresh({ silent: true });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh, pollMs]);
  return { data, loading, error, refresh };
}

const TAB_DEFINITIONS: Array<{ key: TabKey; label: string; permission: Permission }> = [
  { key: "overview", label: "Overview", permission: "ADMIN_DASHBOARD" },
  { key: "users", label: "Users", permission: "USER_READ" },
  { key: "groups", label: "Groups", permission: "USER_READ" },
  { key: "kyc", label: "KYC", permission: "KYC_READ" },
  { key: "payments", label: "Payments", permission: "PAYMENT_READ" },
  { key: "ledger", label: "Ledger", permission: "LEDGER_READ" },
  { key: "spot", label: "Spot", permission: "USER_READ" },
  { key: "etfs", label: "ETFs", permission: "ETF_MANAGE" },
  { key: "executions", label: "Executions", permission: "EXECUTION_READ" },
  { key: "reconciliation", label: "Reconciliation", permission: "RECONCILIATION_READ" },
  { key: "support", label: "Support", permission: "SUPPORT_READ" },
  { key: "messages", label: "Messages", permission: "SUPPORT_READ" },
  { key: "instruments", label: "Instruments", permission: "INSTRUMENT_READ" },
  { key: "risk", label: "Risk", permission: "RISK_READ" },
  { key: "audit", label: "Audit", permission: "AUDIT_READ" },
  { key: "health", label: "Service health", permission: "SERVICE_HEALTH_READ" },
  { key: "changes", label: "Approvals", permission: "CHANGE_REQUEST_READ" },
];

/** Sidebar grouping — mirrors how an operations team thinks about the console. */
const NAV_SECTIONS: Array<{ label: string; tabs: TabKey[] }> = [
  { label: "Operations", tabs: ["overview", "users", "groups"] },
  { label: "Finance", tabs: ["kyc", "payments", "ledger", "spot", "etfs", "executions", "reconciliation"] },
  { label: "Risk & Compliance", tabs: ["risk", "audit", "changes"] },
  { label: "Platform", tabs: ["support", "messages", "instruments", "health"] },
];

const ADMIN_TAB_STORAGE_KEY = "blckforest:admin-tab";

interface BadgeStats {
  stats?: { pendingKyc?: number; pendingPayments?: number; pendingChanges?: number };
}

export function AdminWorkspace({ permissions, simpleApproval = false, isSimulation = true }: Props) {
  const allowedTabs = useMemo(
    () => TAB_DEFINITIONS.filter((tab) => permissions.includes(tab.permission)),
    [permissions],
  );
  const allowedKeys = useMemo(() => new Set(allowedTabs.map((t) => t.key)), [allowedTabs]);
  const [tab, setTabState] = useState<TabKey>(allowedTabs[0]?.key ?? "overview");
  const [navOpen, setNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [chatWith, setChatWith] = useState<{ userId: string; label: string } | null>(null);
  // Role change prefill from the Users tab — opens the Approvals composer
  // with the target already selected (admin creation via UI, maker-checker).
  const [roleChangeFor, setRoleChangeFor] = useState<{ userId: string; label: string; action: "ASSIGN_ROLE" | "REVOKE_ROLE" } | null>(null);

  // Restore tab: ?tab= in the URL wins, then the last-visited tab, then default.
  // Runs once — the permission-gated key set is read from the ref, not deps.
  const allowedKeysRef = useRef(allowedKeys);
  allowedKeysRef.current = allowedKeys;
  useEffect(() => {
    const urlTab = new URLSearchParams(window.location.search).get("tab") as TabKey | null;
    if (urlTab && allowedKeysRef.current.has(urlTab)) {
      setTabState(urlTab);
      return;
    }
    const stored = window.localStorage.getItem(ADMIN_TAB_STORAGE_KEY);
    if (stored && allowedKeysRef.current.has(stored as TabKey)) {
      setTabState(stored as TabKey);
    }
  }, []);

  useEffect(() => {
    setSidebarCollapsed(window.localStorage.getItem("blckforest:admin-sidebar") === "collapsed");
  }, []);

  // Browser Back/Forward move between tabs (URL kept in sync below).
  useEffect(() => {
    const onPopState = () => {
      const param = new URLSearchParams(window.location.search).get("tab") as TabKey | null;
      if (param && allowedKeysRef.current.has(param)) {
        setTabState(param);
        window.localStorage.setItem(ADMIN_TAB_STORAGE_KEY, param);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const setTab = useCallback((next: TabKey) => {
    setTabState(next);
    window.localStorage.setItem(ADMIN_TAB_STORAGE_KEY, next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.pushState(null, "", url);
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((current) => {
      const next = !current;
      window.localStorage.setItem("blckforest:admin-sidebar", next ? "collapsed" : "open");
      return next;
    });
  }, []);

  // Lightweight queue counts for the sidebar badges. Skips polling while hidden.
  const badges = useResource<BadgeStats>("/api/admin/overview", 20_000);
  // Support-inbox unread count — updated INSTANTLY by activity pushes (a
  // customer message just landed) with a 20s poll as the fallback.
  const [messagesUnread, setMessagesUnread] = useState(0);
  const [supportOpen, setSupportOpen] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [messages, support] = await Promise.all([
          fetch("/api/admin/messages?summary=1", { cache: "no-store" }),
          fetch("/api/admin/support?limit=1", { cache: "no-store" }),
        ]);
        if (!messages.ok || !support.ok) return;
        const messagesData = await messages.json() as { totalUnread?: number };
        const supportData = await support.json() as { openCount?: number };
        if (!cancelled) {
          setMessagesUnread(messagesData.totalUnread ?? 0);
          setSupportOpen(supportData.openCount ?? 0);
        }
      } catch { /* transient — next poll retries */ }
    };
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 20_000);
    const onRealtime = (event: Event) => {
      const message = (event as CustomEvent<{ type?: string; counts?: { operatorMessages?: number } }>).detail;
      if (message?.type === "activity" && typeof message.counts?.operatorMessages === "number") {
        setMessagesUnread(message.counts.operatorMessages);
      } else {
        void load();
      }
    };
    window.addEventListener("blckforest:realtime", onRealtime);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("blckforest:realtime", onRealtime);
    };
  }, []);
  const badgeFor = (key: TabKey): number | null => {
    const stats = badges.data?.stats;
    if (!stats) return null;
    if (key === "kyc" && stats.pendingKyc) return stats.pendingKyc;
    if (key === "payments" && stats.pendingPayments) return stats.pendingPayments;
    if (key === "changes" && stats.pendingChanges) return stats.pendingChanges;
    if (key === "messages" && messagesUnread > 0) return messagesUnread;
    if (key === "support" && supportOpen > 0) return supportOpen;
    return null;
  };

  const can = useCallback((permission: Permission) => permissions.includes(permission), [permissions]);

  const tabButton = (item: { key: TabKey; label: string }, mode: "sidebar" | "sheet", collapsed = false) => {
    const active = tab === item.key;
    const badge = badgeFor(item.key);
    const tabIcon = ADMIN_TAB_ICONS[item.key];
    return (
      <button
        key={item.key}
        type="button"
        onClick={() => {
          setTab(item.key);
          if (mode === "sheet") setNavOpen(false);
        }}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex w-full items-center rounded-md text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          collapsed ? "mx-auto size-10 justify-center" : "gap-2.5 px-3 py-2 text-left",
          active
            ? "bg-brand-soft font-medium text-brand before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-brand"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        {tabIcon && <TabIcon icon={tabIcon} size={16} />}
        <span className={collapsed ? "sr-only" : "min-w-0 truncate"}>{item.label}</span>
        {badge != null && badge > 0 && (
          <span className={cn(
            "ml-auto rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums",
            active ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
          )}>
            {badge}
          </span>
        )}
      </button>
    );
  };

  const groupedNav = (mode: "sidebar" | "sheet", collapsed = false) => (
    <nav aria-label="Administrative modules">
      {NAV_SECTIONS.map((section) => {
        const items = allowedTabs.filter((t) => section.tabs.includes(t.key));
        if (items.length === 0) return null;
        return (
          <div key={section.label} className={cn("mb-2 last:mb-0", collapsed && "mb-1")}>
            {!collapsed && <p className="px-3 pt-3 pb-1.5 text-xs font-medium text-muted-foreground first:pt-1">{section.label}</p>}
            <ul className="flex flex-col gap-0.5">
              {items.map((item) => (
                <li key={item.key}>{tabButton(item, mode, collapsed)}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
  const activeTab = allowedTabs.find((item) => item.key === tab);
  const activeBadge = badgeFor(tab);

  return (
    <>
    <AccountBar
      current="admin"
      sticky
      accountSidebar
      accountSidebarCollapsed={sidebarCollapsed}
      accountSidebarToggle={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={toggleSidebar}
          aria-label={sidebarCollapsed ? "Expand admin navigation" : "Collapse admin navigation"}
          aria-expanded={!sidebarCollapsed}
          title={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
          className="shrink-0 text-muted-foreground"
        >
          {sidebarCollapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
        </Button>
      }
      headerExtra={
        <span
          className={`hidden rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide sm:inline-flex ${
            isSimulation
              ? "border-transparent bg-(--term-warning-bg) text-(--term-warning-fg)"
              : "border-down/30 bg-down/10 text-down"
          }`}
          title={`Market data mode: ${isSimulation ? "simulation" : "live"}`}
        >
          {isSimulation ? "SIM" : "Live"}
        </span>
      }
    />
    <div className={cn(
      "relative z-10 grid min-w-0 grid-cols-1 bg-canvas transition-[grid-template-columns] duration-200 motion-reduce:transition-none lg:gap-0",
      sidebarCollapsed
        ? "lg:grid-cols-[4.5rem_minmax(0,1fr)]"
        : "lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)]",
    )}>
        <aside className="hidden lg:block">
          <div className={cn(
            "fixed left-0 top-12 z-30 h-[calc(100dvh-3rem)] transition-[width] duration-200 ease-in-out motion-reduce:transition-none",
            sidebarCollapsed ? "w-18" : "w-55 xl:w-60",
          )}>
            <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas p-2">
              <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
                {groupedNav("sidebar", sidebarCollapsed)}
              </div>
            </div>
          </div>
        </aside>
        <div className="min-w-0 bg-canvas lg:pr-4">
          <div className="min-h-screen min-w-0 lg:min-h-[calc(100dvh-3rem)] lg:rounded-t-2xl lg:border-2 lg:border-border lg:bg-panel">
            <div className="mx-auto w-full max-w-360 px-4 py-8 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:px-6 sm:py-8 md:pb-6 lg:px-8">
              <button
                type="button"
                onClick={() => setNavOpen(true)}
                aria-haspopup="dialog"
                className="bevel-surface mb-5 flex w-full items-center justify-between gap-3 rounded-xl bg-card px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:hidden"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <LayoutGrid size={16} strokeWidth={2} aria-hidden className="shrink-0 text-muted-foreground" />
                  <span className="truncate text-sm font-medium">{activeTab?.label ?? "Overview"}</span>
                  {activeBadge != null && activeBadge > 0 && (
                    <span className="rounded-full bg-primary px-1.5 py-0.5 text-xs font-bold text-primary-foreground">{activeBadge}</span>
                  )}
                </span>
                <span className="shrink-0 text-xs font-medium text-muted-foreground">All sections</span>
              </button>
              <div className="min-w-0 space-y-4">

      {tab === "overview" && <OverviewPanel />}
      {tab === "users" && <UsersPanel canAdjustBalance={can("USER_BALANCE_ADJUST")} canManage={can("USER_ACCESS_MANAGE")} onOpenChat={(user) => { setChatWith({ userId: user.id, label: user.name ?? user.email ?? user.id }); setTab("messages"); }} onProposeRole={can("USER_ACCESS_MANAGE") ? (user, action) => { setRoleChangeFor({ userId: user.id, label: user.name ?? user.email ?? user.id, action }); setTab("changes"); } : undefined} />}
      {tab === "groups" && <GroupsPanel canManage={can("USER_ACCESS_MANAGE")} />}
      {tab === "kyc" && <KycPanel canDecide={can("KYC_DECIDE")} canAccess={can("KYC_DOCUMENT_ACCESS")} />}
      {tab === "payments" && <PaymentsPanel canPrepare={can("PAYMENT_PREPARE")} canApprove={can("PAYMENT_APPROVE")} simpleApproval={simpleApproval} />}
      {tab === "ledger" && <LedgerPanel />}
      {tab === "spot" && <AdminSpotWorkspace />}
      {tab === "etfs" && <AdminEtfWorkspace />}
      {tab === "executions" && <ExecutionsPanel canManage={can("EXECUTION_MANAGE")} />}
      {tab === "reconciliation" && <ReconciliationReview canManage={can("RECONCILIATION_MANAGE")} />}
      {tab === "messages" && <AdminMessages chatWith={chatWith} onChatHandled={() => setChatWith(null)} />}
      {tab === "support" && <SupportPanel canManage={can("SUPPORT_MANAGE")} />}
      {tab === "instruments" && <InstrumentsPanel canManage={can("INSTRUMENT_MANAGE")} />}
      {tab === "risk" && <RiskPanel canManage={can("RISK_MANAGE")} />}
      {tab === "audit" && <AuditPanel canVerify={can("AUDIT_VERIFY")} canExport={can("AUDIT_EXPORT")} />}
      {tab === "health" && <HealthPanel />}
      {tab === "changes" && (
        <ChangesPanel
          prefill={roleChangeFor}
          onPrefillHandled={() => setRoleChangeFor(null)}
          canProposeAccess={can("USER_ACCESS_MANAGE")}
          canProposeRisk={can("RISK_MANAGE")}
          canProposeInstrument={can("INSTRUMENT_MANAGE")}
        />
      )}
              </div>
            </div>
          </div>
        </div>
      </div>
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="h-full w-[min(20rem,calc(100vw-1rem))] gap-0 overflow-hidden p-0 sm:max-w-none">
          <SheetHeader className="shrink-0 border-b pb-3 pt-4">
            <SheetTitle>Administrative modules</SheetTitle>
            <SheetDescription>Jump to any part of the operations console.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)]">
            {groupedNav("sheet")}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function ModuleState({ loading, error, onRetry, children }: { loading: boolean; error: string | null; onRetry: () => void; children: React.ReactNode }) {
  if (loading) {
    // Table-shaped shimmer instead of a text line — no layout jank on refresh.
    return (
      <div role="status" aria-label="Loading module" className="space-y-3 p-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-3 w-72" />
        <div className="space-y-2 pt-2">
          {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
      </div>
    );
  }
  if (error) return <Alert tone="err" className="flex flex-wrap items-center gap-2 p-4 text-sm"><TriangleAlert size={16} strokeWidth={1.75} aria-hidden />{error}<Button type="button" size="sm" variant="outline" onClick={onRetry} className="ml-auto flex items-center gap-1.5"><RotateCcw size={12} strokeWidth={1.75} aria-hidden />Retry</Button></Alert>;
  return <>{children}</>;
}

/** Icons for the overview stat grid — inferred from the stat key. */
const OVERVIEW_STAT_ICONS: Record<string, LucideIcon> = {
  totalUsers: Users,
  verifiedUsers: ShieldCheck,
  usersOnline: Users,
  usersLoggedIn: UserRound,
  usersTrading: CandlestickChart,
  openPositions: CandlestickChart,
  closedPositions: CandlestickChart,
  pendingKyc: IdCard,
  pendingPayments: CreditCard,
  openReconciliationCases: Scale,
  activeBlocks: ShieldAlert,
  openSupportCases: LifeBuoy,
  pendingChanges: ClipboardCheck,
  auditEvents: ScrollText,
};

const OVERVIEW_STAT_LABELS: Record<string, string> = {
  totalUsers: "Total users",
  verifiedUsers: "Verified users",
  usersOnline: "Users online",
  usersLoggedIn: "Users logged in",
  usersTrading: "Users trading",
  openPositions: "Open positions",
  closedPositions: "Closed positions",
  pendingKyc: "Pending KYC",
  pendingPayments: "Pending payments",
  openReconciliationCases: "Open reconciliation cases",
  activeBlocks: "Active blocks",
  openSupportCases: "Open support cases",
  pendingChanges: "Pending changes",
  auditEvents: "Audit events",
};

const OVERVIEW_STAT_GROUPS: Array<{ label: string; keys: string[] }> = [
  { label: "Accounts & activity", keys: ["totalUsers", "verifiedUsers", "usersOnline", "usersLoggedIn", "usersTrading"] },
  { label: "Trading & finance", keys: ["openPositions", "closedPositions", "pendingKyc", "pendingPayments"] },
  { label: "Risk & service", keys: ["openReconciliationCases", "activeBlocks", "openSupportCases", "pendingChanges", "auditEvents"] },
];

interface OverviewResponse {
  environment: { simulationOnly: boolean; executionProvider: string; marketDataMode: string };
  stats: Record<string, number>;
}
function OverviewPanel() {
  const resource = useResource<OverviewResponse>("/api/admin/overview", 15_000);
  const overview = resource.data;
  return (
    <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>
      {overview && (
        <div className="space-y-5">
          <SectionHeader
            eyebrow="Operations"
            icon={<LayoutDashboard size={18} strokeWidth={2} aria-hidden />}
            title="Platform overview"
            description="A live view of account activity, trading operations, and review queues."
            onRefresh={() => void resource.refresh()}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <AdminSummaryCard
              label="Execution environment"
              icon={Server}
              value={overview.environment.simulationOnly ? "Simulation only" : formatAdminValue(overview.environment.executionProvider)}
              detail={overview.environment.simulationOnly
                ? "Live execution is disabled in this environment."
                : overview.environment.executionProvider === "NOT_CONFIGURED"
                  ? "No execution provider is connected."
                  : "Configured execution provider."}
            />
            <AdminSummaryCard
              label="Market data"
              icon={CandlestickChart}
              value={marketDataLabel(overview.environment.marketDataMode)}
              detail="Price feed source."
            />
          </div>
          {OVERVIEW_STAT_GROUPS.map((group) => {
            const stats = group.keys.filter((key) => key in overview.stats);
            if (stats.length === 0) return null;
            return (
              <section key={group.label} className="space-y-3" aria-label={group.label}>
                <h2 className="text-sm font-semibold tracking-tight text-foreground">{group.label}</h2>
                <div className="grid grid-cols-2 gap-3 xl:grid-cols-3 2xl:grid-cols-4">
                  {stats.map((key) => {
                    const StatGlyph = OVERVIEW_STAT_ICONS[key];
                    return (
                      <OverviewStatCard
                        key={key}
                        label={OVERVIEW_STAT_LABELS[key] ?? key}
                        value={overview.stats[key]}
                        icon={StatGlyph ? <StatGlyph size={16} strokeWidth={1.75} aria-hidden /> : undefined}
                      />
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </ModuleState>
  );
}

function OverviewStatCard({ label, value, icon }: { label: string; value: number; icon?: React.ReactNode }) {
  return <StatCard label={label} value={value.toLocaleString("en-US")} icon={icon} />;
}

function AdminSummaryCard({ label, value, detail, valueClassName, icon: Icon }: { label: string; value: string; detail?: string; valueClassName?: string; icon: LucideIcon }) {
  const tone = valueClassName?.includes("text-up")
    ? "up"
    : valueClassName?.includes("text-down")
      ? "down"
      : "default";
  return <StatCard label={label} value={value} tone={tone} hint={detail} icon={<Icon size={15} strokeWidth={1.8} aria-hidden />} />;
}

function formatAdminValue(value: string): string {
  return value
    .trim()
    .replaceAll(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function marketDataLabel(mode: string): string {
  const labels: Record<string, string> = {
    alphavantage: "Alpha Vantage",
    finnhub: "Finnhub",
    lse: "London Strategic Edge",
    simulation: "Simulation feed",
    sifting: "Sifting",
    tickerlayer: "TickerLayer",
  };
  return labels[mode.toLowerCase()] ?? formatAdminValue(mode);
}

function executionModeLabel(mode: string): string {
  return mode === "INTERNAL" ? "Internal engine" : formatAdminValue(mode);
}

interface UserRow {
  id: string; email: string | null; name: string | null; accountNo: string | null; verified: boolean;
  /** Brand family the user signed up under (null = primary/legacy). */
  brandDomain: string | null;
  lockedUntil: string | null; mfaEnabledAt: string | null; createdAt: string;
  isAdmin: boolean; suspendedAt: string | null; blockedAt: string | null; deletedAt: string | null;
  /** Live presence — user has an open WebSocket right now. */
  online: boolean;
  lastActiveAt: string | null;
  kyc: { status: string; country: string | null; city: string | null } | null;
  adminRoles: Array<{ role: string }>;
  metrics: { balance: string; equity: string; floatingPl: string; marginLevel: string | null } | null;
  _count: { positions: number; securitySessions: number; reconciliationBlocks: number };
}
function UsersPanel({ canAdjustBalance, canManage, onOpenChat, onProposeRole }: { canAdjustBalance: boolean; canManage: boolean; onOpenChat: (user: UserRow) => void; onProposeRole?: (user: UserRow, action: "ASSIGN_ROLE" | "REVOKE_ROLE") => void }) {
  const [userSearch, setUserSearch] = useAdminPersistentState(
    "blckforest:admin:filter:users-search",
    "",
    (value) => typeof value === "string" ? value : undefined,
  );
  const [debouncedSearch, setDebouncedSearch] = useState(userSearch.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(userSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [userSearch]);
  const url = useMemo(() => {
    const params = new URLSearchParams({ limit: "1000" });
    if (debouncedSearch) params.set("q", debouncedSearch);
    return `/api/admin/users?${params.toString()}`;
  }, [debouncedSearch]);

  const resource = useResource<{ users: UserRow[]; total: number }>(url, 15_000);
  const [selectedUser, setSelectedUser] = useState<UserRow | null>(null);
  const [settingsUser, setSettingsUser] = useState<UserRow | null>(null);

  const users = useMemo(() => resource.data?.users ?? [], [resource.data]);
  const truncated = resource.data ? resource.data.total > resource.data.users.length : false;
  return (
    <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>
      {resource.data ? (
        <div className="space-y-4">
          <SectionHeader eyebrow="Operations" icon={<Users size={18} strokeWidth={2} aria-hidden />} title="Users and access" description="Identity, verification, account exposure, active roles, sessions, reconciliation restrictions, and audited balance operations." onRefresh={() => void resource.refresh()} />
          {truncated && (
            <Alert tone="info">
              Showing {resource.data.users.length.toLocaleString("en-US")} of {resource.data.total.toLocaleString("en-US")} accounts. Search by name, email, account number, ID, brand, role, or KYC location.
            </Alert>
          )}
          <PaginatedUsers
            users={users}
            search={userSearch}
            onSearchChange={setUserSearch}
            emptyLabel="No accounts match."
            canAdjustBalance={canAdjustBalance}
            canManage={canManage}
            onManageBalance={setSelectedUser}
            onEditSettings={setSettingsUser}
            onOpenChat={onOpenChat}
            onProposeRole={onProposeRole}
            onChanged={() => void resource.refresh({ silent: true })}
          />
          <UserBalanceDialog
            user={selectedUser}
            open={Boolean(selectedUser)}
            onClose={() => setSelectedUser(null)}
            onAdjusted={async () => { await resource.refresh({ silent: true }); }}
          />
          <UserSettingsDialog
            user={settingsUser}
            open={Boolean(settingsUser)}
            onClose={() => setSettingsUser(null)}
          />
        </div>
      ) : null}
    </ModuleState>
  );
}

function PaginatedUsers({
  users, search, onSearchChange, onChanged, onOpenChat, onProposeRole, canManage, canAdjustBalance, emptyLabel, onManageBalance, onEditSettings,
}: {
  users: UserRow[];
  search: string;
  onSearchChange: (value: string) => void;
  onChanged: () => void;
  onOpenChat: (user: UserRow) => void;
  onProposeRole?: (user: UserRow, action: "ASSIGN_ROLE" | "REVOKE_ROLE") => void;
  canManage: boolean;
  canAdjustBalance: boolean;
  emptyLabel?: string;
  onManageBalance?: (user: UserRow) => void;
  onEditSettings?: (user: UserRow) => void;
}) {
  const [sort, setSort] = useAdminPersistentState<RecordSort>(
    "blckforest:admin:filter:users-sort",
    { key: "createdAt", direction: "desc" as const },
    (value) => {
      if (typeof value !== "object" || value === null) return undefined;
      const saved = value as { key?: unknown; direction?: unknown };
      return typeof saved.key === "string" &&
        ["createdAt", "name", "balance", "equity", "positions"].includes(saved.key) &&
        (saved.direction === "asc" || saved.direction === "desc")
        ? { key: saved.key, direction: saved.direction }
        : undefined;
    },
  );
  const onSort = (key: string) =>
    setSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "desc" },
    );

  const sortedUsers = useMemo(() => {
    const dir = sort.direction === "asc" ? 1 : -1;
    return [...users].sort((a, b) => {
      switch (sort.key) {
        case "name": return (a.name ?? "").localeCompare(b.name ?? "") * dir;
        case "balance": return (Number(a.metrics?.balance ?? 0) - Number(b.metrics?.balance ?? 0)) * dir;
        case "equity": return (Number(a.metrics?.equity ?? 0) - Number(b.metrics?.equity ?? 0)) * dir;
        case "positions": return (a._count.positions - b._count.positions) * dir;
        default: return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
      }
    });
  }, [users, sort]);

  const csvRows = sortedUsers.map((u) => [
    u.name ?? "Unnamed", u.email ?? "", u.accountNo ?? "", u.verified ? "Verified" : "Unverified",
    u.kyc?.status ?? "", u.mfaEnabledAt ? "MFA on" : "MFA off",
    u.adminRoles.map((r) => r.role).join("; "), Number(u.metrics?.balance ?? 0).toFixed(2),
    Number(u.metrics?.equity ?? 0).toFixed(2), u._count.positions, fmtDateTime(u.createdAt),
    u.lastActiveAt ? fmtDateTime(u.lastActiveAt) : "", [u.kyc?.city, u.kyc?.country].filter(Boolean).join(", "),
  ]);

  return (
    <RecordList<UserRow>
      ariaLabel="Account"
      title="Accounts"
      count={`${sortedUsers.length} users`}
      rows={users}
      rowKey={(u) => u.id}
      search={{
        placeholder: "Search name, email, account, ID, brand, role, or KYC location…",
        value: search,
        onChange: onSearchChange,
        text: (u) => [
          u.id,
          u.name,
          u.email,
          u.accountNo,
          u.brandDomain,
          u.kyc?.status,
          u.kyc?.country,
          u.kyc?.city,
          ...u.adminRoles.map((role) => role.role),
        ].filter(Boolean).join(" "),
      }}
      filters={
        <div className="flex items-center gap-1">
          <Select value={sort.key} onValueChange={onSort}>
            <SelectTrigger size="sm" className="w-36" aria-label="Sort accounts by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="createdAt">Newest</SelectItem>
                <SelectItem value="name">Name</SelectItem>
                <SelectItem value="balance">Balance</SelectItem>
                <SelectItem value="equity">Equity</SelectItem>
                <SelectItem value="positions">Positions</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Sort ${sort.direction === "asc" ? "descending" : "ascending"}; currently ${sort.direction}`}
            title={`Currently ${sort.direction}. Activate to sort ${sort.direction === "asc" ? "descending" : "ascending"}.`}
            onClick={() => setSort((current) => ({ ...current, direction: current.direction === "asc" ? "desc" : "asc" }))}
          >
            {sort.direction === "asc" ? <ArrowUp data-icon="inline-start" aria-hidden /> : <ArrowDown data-icon="inline-start" aria-hidden />}
            {sort.direction === "asc" ? "Ascending" : "Descending"}
          </Button>
        </div>
      }
      filtersLabel="Sort accounts by"
      sortControl={{ value: sort, onChange: setSort }}
      toolbarEnd={
        <CsvExportButton
          filename="users"
          columns={["Name", "Email", "Account", "Status", "KYC", "Security", "Roles", "Balance", "Equity", "Positions", "Created", "Last active", "Location"]}
          rows={csvRows}
          disabled={sortedUsers.length === 0}
        />
      }
      leading={(u) => ({
        icon: null,
        tone: u.online ? "up" : "muted",
        title: (
          <span className="flex min-w-0 items-center gap-3 whitespace-normal">
            <UserAvatar
              identity={u.id}
              name={u.name ?? u.email}
              size="md"
              className={cn("shrink-0", u.online ? "ring-2 ring-up/30 ring-offset-2 ring-offset-card" : undefined)}
            />
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate">{u.name ?? "Unnamed"}</span>
                {u.online && <span className="relative flex size-2 shrink-0"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-up opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-up" /></span>}
              </span>
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-normal text-muted-foreground">
                <span className="min-w-0 truncate">{u.email ?? "—"} · #{u.accountNo ?? "—"}</span>
                {!u.verified && <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-xs">unverified</Badge>}
                {u.lockedUntil && <Badge variant="secondary" className="shrink-0 bg-down/10 px-1.5 py-0 text-xs text-down">locked</Badge>}
                {u.adminRoles.length > 0 && (
                  <Badge variant="secondary" className="shrink-0 bg-primary/10 px-1.5 py-0 text-xs text-primary">
                    {u.adminRoles[0].role.toLowerCase()}
                    {u.adminRoles.length > 1 ? ` +${u.adminRoles.length - 1}` : ""}
                  </Badge>
                )}
              </span>
            </span>
          </span>
        ),
      })}
      columns={[
        { key: "kycStatus", label: "KYC", render: (u) => (
          <RecordStatusChip tone={u.kyc?.status === "APPROVED" ? "up" : u.kyc?.status === "PENDING" ? "warn" : "muted"}>
            {u.kyc?.status ?? "NOT_SUBMITTED"}
          </RecordStatusChip>
        ) },
        { key: "balance", label: "Balance", align: "right", render: (u) => (
          <span className="tabular-nums">{formatUsd(u.metrics?.balance ?? "0")}</span>
        ) },
        { key: "equity", label: "Equity", align: "right", render: (u) => (
          <span className="tabular-nums">{formatUsd(u.metrics?.equity ?? "0")}</span>
        ) },
        { key: "positions", label: "Positions", align: "right", render: (u) => (
          <span className={`tabular-nums ${u._count.positions > 0 ? "text-up" : ""}`}>{u._count.positions}</span>
        ) },
      ]}
      sortValue={(u, key) => {
        switch (key) {
          case "name": return u.name ?? "";
          case "createdAt": return new Date(u.createdAt).getTime();
          case "balance": return Number(u.metrics?.balance ?? 0);
          case "equity": return Number(u.metrics?.equity ?? 0);
          case "positions": return u._count.positions;
          default: return String((u as unknown as Record<string, unknown>)[key] ?? "");
        }
      }}
      mobilePrimary={(u) => <span className="tabular-nums">{formatUsd(u.metrics?.balance ?? "0")}</span>}
      detailTitle="Account Detail"
      renderDetailHero={(u) => (
        <div className="rounded-xl bg-muted/50 px-4 py-5">
          <div className="flex items-center gap-4">
            <UserAvatar
              identity={u.id}
              name={u.name ?? u.email}
              size="lg"
              className={u.online ? "ring-2 ring-up/30" : undefined}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-base font-semibold">{u.name ?? "Unnamed"}</span>
                <RecordStatusChip tone={u.online ? "up" : "muted"}>{u.online ? "Online" : "Offline"}</RecordStatusChip>
              </div>
              <div className="mt-0.5 truncate text-sm text-muted-foreground">{u.email ?? "—"}</div>
              <div className="mt-0.5 font-mono text-xs text-muted-foreground">#{u.accountNo ?? "—"}</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {!u.verified && <Badge variant="secondary" className="px-1.5 py-0 text-xs">unverified</Badge>}
                {u.lockedUntil && <Badge variant="secondary" className="bg-down/10 px-1.5 py-0 text-xs text-down">locked</Badge>}
                {u.adminRoles.map((r) => (
                  <Badge key={r.role} variant="secondary" className="bg-primary/10 px-1.5 py-0 text-xs text-primary">{r.role.toLowerCase()}</Badge>
                ))}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="text-lg font-semibold tabular-nums">{formatUsd(u.metrics?.balance ?? "0")}</div>
              <div className="text-xs text-muted-foreground">balance</div>
            </div>
          </div>
        </div>
      )}
      renderDetailMeta={(u) => [
        { label: "Balance", value: formatUsd(u.metrics?.balance ?? "0") },
        { label: "Equity", value: formatUsd(u.metrics?.equity ?? "0") },
        { label: "Floating P/L", value: formatUsd(u.metrics?.floatingPl ?? "0") },
        { label: "KYC", value: u.kyc?.status ?? "NOT_SUBMITTED" },
        { label: "MFA", value: u.mfaEnabledAt ? "Enabled" : "Off" },
        { label: "Sessions", value: String(u._count.securitySessions) },
        { label: "Positions", value: String(u._count.positions) },
        { label: "Recon blocks", value: String(u._count.reconciliationBlocks) },
        { label: "Created", value: fmtDateTime(u.createdAt) },
        { label: "Last active", value: u.lastActiveAt ? fmtDateTime(u.lastActiveAt) : "Never" },
        { label: "Location", value: [u.kyc?.city, u.kyc?.country].filter(Boolean).join(", ") || "—" },
      ]}
      renderDetailExtra={(u) => (
        <div className="mt-4 flex flex-col gap-4">
          <UserSpotHoldingsPanel key={u.id} userId={u.id} />
          {(canManage || canAdjustBalance) && (
            <AdminUserActions
              user={u as unknown as ManagedUserRow}
              onChanged={onChanged}
              onOpenChat={(usr) => onOpenChat(users.find((c) => c.id === usr.id) ?? u)}
              onManageBalance={canAdjustBalance && onManageBalance ? (usr) => onManageBalance(users.find((c) => c.id === usr.id) ?? u) : undefined}
              onEditSettings={canAdjustBalance && onEditSettings ? (usr) => onEditSettings(users.find((c) => c.id === usr.id) ?? u) : undefined}
              onProposeRole={onProposeRole ? (usr, action) => onProposeRole(users.find((c) => c.id === usr.id) ?? u, action) : undefined}
              canManage={canManage}
            />
          )}
        </div>
      )}
      emptyTitle={emptyLabel ?? "No users found."}
    />
  );
}


interface UserFinanceTransaction {
  id: string;
  type: string;
  status: string;
  amount: string;
  asset: string;
  description: string | null;
  reference: string | null;
  createdAt: string;
}
interface UserFinanceResponse {
  user: { id: string; email: string | null; name: string | null; accountNo: string | null };
  metrics: { balance: string; credit: string; equity: string; free: string; margin: string; floatingPl: string } | null;
  wallet: { asset: string; free: string; locked: string } | null;
  transactions: UserFinanceTransaction[];
}
function UserSettingsDialog({ user, open, onClose }: { user: UserRow | null; open: boolean; onClose: () => void }) {
  const [settings, setSettings] = useState<UserSettingsConfig>({});
  const [currentLeveragePolicy, setCurrentLeveragePolicy] = useState<LeveragePolicySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !open) return;
    setLoading(true);
    setError(null);
    setCurrentLeveragePolicy(null);
    fetch(`/api/admin/users/${user.id}/profile`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error("Failed to load settings");
        const data = await res.json() as {
          profile?: { settings?: UserSettingsConfig | null } | null;
          currentLeveragePolicy?: LeveragePolicySummary | null;
        };
        setSettings(data.profile?.settings ?? {});
        setCurrentLeveragePolicy(data.currentLeveragePolicy ?? null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load settings."))
      .finally(() => setLoading(false));
  }, [user, open]);

  const handleSave = async (newSettings: UserSettingsConfig) => {
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/users/${user.id}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: newSettings }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Failed to save settings");
      }
      toast.success("User settings saved", `${user.name ?? user.email ?? "User"}'s overrides were updated.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save settings.");
    } finally {
      setSaving(false);
    }
  };

  if (!open || !user) return null;

  return (
    <Dialog open={open} onClose={saving ? () => undefined : onClose} title={`User settings · ${user.name ?? user.email ?? "User"}`} description="Per-user overrides for trading, deposits, withdrawals, P/L, and referrals. Empty fields inherit the effective class, group, or global setting." className="sm:max-w-4xl">
      <div className="max-h-[74dvh] overflow-y-auto px-5 py-4">
        {error && <Alert tone="err" className="mb-3">{error}</Alert>}
        {loading ? (
          <div className="space-y-3" role="status" aria-label="Loading settings">
            <Skeleton className="h-5 w-40" />
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9 w-full" />)}
          </div>
        ) : (
          <SettingsForm
            initial={settings}
            onSave={handleSave}
            saving={saving}
            saveLabel="Save User Settings"
            showUserLeverageOverride
            currentLeveragePolicy={currentLeveragePolicy}
          />
        )}
      </div>
    </Dialog>
  );
}

function UserBalanceDialog({
  user,
  open,
  onClose,
  onAdjusted,
}: {
  user: UserRow | null;
  open: boolean;
  onClose: () => void;
  onAdjusted: () => Promise<void>;
}) {
  const [data, setData] = useState<UserFinanceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [action, setAction] = useState<"CREDIT" | "DEBIT" | "ADVANCE" | "REPAY_ADVANCE">("CREDIT");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  // One idempotency key per logical adjustment: minted when the dialog opens,
  // reused across failed submit attempts (so a retry after a network error
  // replays instead of double-posting), and rotated after each success so the
  // next intentional adjustment is a distinct command.
  const commandKeyRef = useRef<string>("");

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      setData(await requestJson<UserFinanceResponse>(`/api/admin/users/${user.id}/finance?limit=100`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load finance history.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!open) return;
    setAction("CREDIT");
    setAmount("");
    setReason("");
    setNotice(null);
    commandKeyRef.current = `admin-balance-${createDeviceId()}`;
    void load();
  }, [open, load]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || busy) return;
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    if (reason.trim().length < 5) {
      setError("An audited reason of at least five characters is required.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await requestJson(`/api/admin/users/${user.id}/finance`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": commandKeyRef.current || `admin-balance-${createDeviceId()}`,
        },
        body: JSON.stringify({ action, amount, reason }),
      });
      commandKeyRef.current = `admin-balance-${createDeviceId()}`;
      setAmount("");
      setReason("");
      toast.success({
        CREDIT: "Balance top-up posted",
        DEBIT: "Balance deduction posted",
        ADVANCE: "Advance credit issued",
        REPAY_ADVANCE: "Advance repayment posted",
      }[action]);
      await Promise.all([load(), onAdjusted()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to adjust the balance.");
    } finally {
      setBusy(false);
    }
  }

  const transactions = data?.transactions ?? [];

  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={`Manage balance · ${user?.name ?? user?.email ?? "User"}`}
          description="Administrative adjustments are posted through the double-entry ledger and immutable audit chain."
      className="sm:max-w-4xl"
    >
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        {loading && !data ? <div className="rounded-xl bg-muted/40 p-8 text-center text-sm text-muted-foreground">Loading account finance…</div> : null}
        {data ? (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <MetricCard label="Ledger balance" value={formatUsd(data.metrics?.balance ?? "0")} />
              <MetricCard label="Advance outstanding" value={formatUsd(data.metrics?.credit ?? "0")} />
              <MetricCard label="Available" value={formatUsd(data.wallet?.free ?? data.metrics?.free ?? "0")} />
              <MetricCard label="Locked" value={formatUsd(data.wallet?.locked ?? "0")} />
              <MetricCard label="Equity" value={formatUsd(data.metrics?.equity ?? "0")} />
            </div>
            <form onSubmit={submit} className="rounded-xl bg-muted/30 p-4">
              <ChipGroup
                ariaLabel="Balance adjustment type"
                value={action}
                onChange={setAction}
                className="flex-wrap"
                options={[
                  { value: "CREDIT" as const, label: "Top up" },
                  { value: "DEBIT" as const, label: "Deduct" },
                  { value: "ADVANCE" as const, label: "Advance credit" },
                  { value: "REPAY_ADVANCE" as const, label: "Repay advance" },
                ]}
              />
              <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,12rem)_1fr_auto] md:items-end">
                <Label className="text-xs font-medium">Amount (USD)
                  <Input type="number" inputMode="decimal" min="0.00000001" max="1000000" step="0.00000001" required value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 h-10" placeholder="0.00" startIcon={<DollarSign size={13} strokeWidth={2} aria-hidden />} />
                </Label>
                <Label className="text-xs font-medium">Audited reason
                  <Input type="text" minLength={5} maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 h-10" placeholder="Ticket, customer request, or correction reason" startIcon={<FileText size={13} strokeWidth={2} aria-hidden />} />
                </Label>
                <Button type="submit" variant={action === "DEBIT" ? "destructive" : "default"} loading={busy} loadingLabel="Posting adjustment">
                  {action === "CREDIT" ? <><ArrowDownToLine size={13} strokeWidth={2} aria-hidden /> Post top-up</> : null}
                  {action === "DEBIT" ? <><ArrowUpFromLine size={13} strokeWidth={2} aria-hidden /> Post deduction</> : null}
                  {action === "ADVANCE" ? <><ArrowDownToLine size={13} strokeWidth={2} aria-hidden /> Issue advance</> : null}
                  {action === "REPAY_ADVANCE" ? <><ArrowUpFromLine size={13} strokeWidth={2} aria-hidden /> Repay advance</> : null}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {action === "ADVANCE"
                  ? "Advance funds are added to balance; the outstanding amount is shown as Credit and deducted once from equity and free margin."
                  : action === "REPAY_ADVANCE"
                    ? "Repayment reduces available balance and outstanding Credit. It cannot exceed either amount; margin and pending withdrawals are not consumed."
                    : "Deductions cannot exceed available balance. Margin and pending withdrawals are never silently consumed."}
              </p>
            </form>
            {error ? <Alert tone="err">{error}</Alert> : null}
            {notice ? <Alert tone="ok">{notice}</Alert> : null}
            <section aria-label="Transaction history">
              <RecordList<UserFinanceTransaction>
                storageKey="blckforest:admin:list:user-finance"
                    ariaLabel="Transaction"
                    title="Transaction history"
                    count={`${transactions.length} records`}
                    description="Deposits, withdrawals, settlements, bonuses, fees, adjustments, and advance repayments."
                    toolbarEnd={<Button size="sm" variant="ghost" onClick={() => void load()} disabled={loading}><RefreshCw size={13} strokeWidth={2} aria-hidden /> Refresh</Button>}
                    rows={transactions}
                    rowKey={(t) => t.id}
                    search={{ placeholder: "Search type, status, asset, amount, description, or reference…", text: (t) => `${t.id} ${t.type} ${t.status} ${t.asset} ${t.amount} ${t.description ?? ""} ${t.reference ?? ""} ${t.createdAt}` }}
                    leading={(t) => ({
                      icon: null,
                      tone: Number(t.amount) >= 0 ? "up" : "down",
                      title: t.type.replaceAll("_", " ").toLowerCase(),
                      secondary: t.description ?? "—",
                    })}
                    columns={[
                      { key: "createdAt", label: "Date", sortable: true, align: "right", render: (t) => (
                        <span className="text-xs text-muted-foreground tabular-nums">{new Date(t.createdAt).toLocaleString()}</span>
                      ) },
                      { key: "reference", label: "Reference", render: (t) => <span className="font-mono text-xs text-muted-foreground">{t.reference ?? "—"}</span> },
                      { key: "amount", label: "Amount", sortable: true, align: "right", render: (t) => {
                        const numeric = Number(t.amount);
                        return <span className={`font-semibold tabular-nums ${numeric >= 0 ? "text-up" : "text-down"}`}>{numeric >= 0 ? "+" : ""}{formatUsd(t.amount)}</span>;
                      } },
                      { key: "status", label: "Status", render: (t) => (
                        <RecordStatusChip tone={t.status === "COMPLETED" ? "up" : t.status === "PENDING" ? "warn" : "down"}>{t.status}</RecordStatusChip>
                      ) },
                    ]}
                    sortValue={(t, key) => {
                      switch (key) {
                        case "amount": return Number(t.amount);
                        case "createdAt": return new Date(t.createdAt).getTime();
                        default: return String((t as unknown as Record<string, unknown>)[key] ?? "");
                      }
                    }}
                    initialSort={{ key: "createdAt", direction: "desc" }}
                    detailTitle="Transaction Detail"
                    renderDetailHero={(t) => {
                      const numeric = Number(t.amount);
                      return (
                        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
                          <IdentityTile size="lg" tone={numeric >= 0 ? "up" : "down"}>
                            <ArrowDownToLine size={20} strokeWidth={2} aria-hidden />
                          </IdentityTile>
                          <div className="text-sm font-medium">{t.type.replaceAll("_", " ").toLowerCase()}</div>
                          <div className={`text-2xl font-semibold tabular-nums ${numeric >= 0 ? "text-up" : "text-down"}`}>
                            {numeric >= 0 ? "+" : ""}{formatUsd(t.amount)} <span className="text-sm font-normal text-muted-foreground">{t.asset}</span>
                          </div>
                          <RecordStatusChip tone={t.status === "COMPLETED" ? "up" : t.status === "PENDING" ? "warn" : "down"}>{t.status}</RecordStatusChip>
                        </div>
                      );
                    }}
                    renderDetailMeta={(t) => [
                      { label: "Description", value: t.description ?? "—" },
                      { label: "Reference", value: <span className="font-mono text-xs">{t.reference ?? "—"}</span> },
                      { label: "Date", value: new Date(t.createdAt).toLocaleString() },
                    ]}
                    emptyTitle="No transactions."
                  />
            </section>
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 justify-end border-t px-4 py-3 sm:px-5"><Button variant="ghost" onClick={onClose} disabled={busy}><X size={13} strokeWidth={2} aria-hidden /> Close</Button></div>
    </Dialog>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return <StatCard label={label} value={value} size="compact" />;
}

function formatUsd(value: string | number): string {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(numeric)
    : "$0.00";
}

interface KycSubmission {
  id: string; userId: string; status: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
  firstName: string | null; lastName: string | null; dob: string | null; country: string | null; address: string | null;
  city: string | null; postalCode: string | null; docType: string | null; docReference: string | null; note: string | null;
  submittedAt: string | null; reviewedAt: string | null; user: { email: string | null; name: string | null; accountNo: string | null };
}
function KycPanel({ canDecide, canAccess }: { canDecide: boolean; canAccess: boolean }) {
  const resource = useResource<{ pending: KycSubmission[]; reviewed: KycSubmission[]; total: number; pendingTotal?: number; reviewedTotal?: number }>("/api/admin/kyc/workspace", 15_000);
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <KycReview pending={resource.data.pending} pendingTotal={resource.data.pendingTotal} reviewed={resource.data.reviewed} totalCount={resource.data.total} reviewedTotal={resource.data.reviewedTotal} canDecide={canDecide} canAccessDocuments={canAccess} onQueueChange={() => void resource.refresh()} />}</ModuleState>;
}

function PaymentsPanel({ canPrepare, canApprove, simpleApproval = false }: { canPrepare: boolean; canApprove: boolean; simpleApproval?: boolean }) {
  const resource = useResource<{ requests: PaymentRequestRow[] }>("/api/admin/payments?limit=100", 15_000);
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <PaymentsReview initialRequests={resource.data.requests} canPrepare={canPrepare} canApprove={canApprove} simpleApproval={simpleApproval} />}</ModuleState>;
}

interface LedgerEntryView { id: string; direction: string; amount: string; asset: string; account: { code: string; name: string } }
interface LedgerTransactionView { id: string; reference: string; kind: string; status: string; description: string; userId: string | null; user: { email: string | null; accountNo: string | null } | null; sourceType: string | null; sourceId: string | null; effectiveAt: string; entries: LedgerEntryView[] }
interface LedgerResponse { trialBalance: Array<{ asset: string; direction: string; amount: string }>; total: number; transactions: LedgerTransactionView[] }

/** Text-only tone (amounts) matching the kind badge. */
function ledgerKindTextTone(kind: string): string {
  if (kind === "DEPOSIT" || kind === "BONUS") return "text-up";
  if (kind === "WITHDRAWAL" || kind === "FEE") return "text-down";
  return "text-muted-foreground";
}

/** Total credited per asset — for double-entry postings this is the gross amount moved. */
function ledgerCreditTotals(entries: LedgerEntryView[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    if (entry.direction !== "CREDIT") continue;
    totals.set(entry.asset, (totals.get(entry.asset) ?? 0) + Number(entry.amount));
  }
  return totals;
}

function ledgerDirectionTotals(entries: LedgerEntryView[], direction: "CREDIT" | "DEBIT"): Map<string, number> {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    if (entry.direction !== direction) continue;
    totals.set(entry.asset, (totals.get(entry.asset) ?? 0) + Number(entry.amount));
  }
  return totals;
}

function normalizeLedgerAmount(value: string): string {
  const [integer, fraction] = value.split(".");
  if (fraction == null) return integer;
  const normalizedFraction = fraction.replace(/0+$/, "");
  return normalizedFraction ? `${integer}.${normalizedFraction}` : integer;
}

function LedgerPanel() {
  const resource = useResource<LedgerResponse>("/api/admin/ledger?limit=200", 15_000);
  const [kindFilter, setKindFilter] = useAdminPersistentState(
    "blckforest:admin:filter:ledger-kind",
    "ALL",
    (value) => typeof value === "string" ? value : undefined,
  );

  const all = useMemo(() => resource.data?.transactions ?? [], [resource.data]);
  const trialBalanceByAsset = useMemo(() => {
    const balances = new Map<string, { credit: string; debit: string }>();
    for (const row of resource.data?.trialBalance ?? []) {
      const balance = balances.get(row.asset) ?? { credit: "0", debit: "0" };
      if (row.direction === "CREDIT") balance.credit = row.amount;
      else if (row.direction === "DEBIT") balance.debit = row.amount;
      balances.set(row.asset, balance);
    }
    return [...balances.entries()];
  }, [resource.data?.trialBalance]);
  // Kind chips cover the posting kinds present in the loaded window.
  const kinds = useMemo(() => [...new Set(all.map((t) => t.kind))].sort(), [all]);
  const filtered = useMemo(() => all.filter((t) => kindFilter === "ALL" || t.kind === kindFilter), [all, kindFilter]);
  const filtering = kindFilter !== "ALL";
  const ledgerBalanced = trialBalanceByAsset.length > 0 && trialBalanceByAsset.every(
    ([, balance]) => normalizeLedgerAmount(balance.credit) === normalizeLedgerAmount(balance.debit),
  );

  const csvRows = filtered.flatMap((t) => t.entries.map((entry) => [
    t.reference, t.kind, t.status, t.user?.email ?? "system", t.user?.accountNo ?? "",
    fmtDateTime(t.effectiveAt), entry.direction, entry.account.name, entry.account.code,
    entry.asset, Number(entry.amount).toFixed(8),
  ]));

  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <div className="space-y-4">
    <SectionHeader eyebrow="Finance" icon={<BookOpenText size={18} strokeWidth={2} aria-hidden />} title="Double-entry ledger" description="Posted transaction headers and immutable debit/credit entries." onRefresh={() => void resource.refresh()} />
    <Card className="gap-3 py-4 shadow-panel">
      <CardHeader className="flex flex-row items-start justify-between gap-3 px-4 py-0">
        <div className="grid gap-1">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Scale size={15} strokeWidth={1.8} aria-hidden className="text-muted-foreground" />
            All-time control totals
          </CardTitle>
          <CardDescription>Debits and credits across the ledger, grouped by asset.</CardDescription>
        </div>
        {ledgerBalanced && <Badge variant="secondary" className="shrink-0 bg-(--term-success-bg) text-(--term-success-fg)">Balanced</Badge>}
      </CardHeader>
      <CardContent className="grid gap-3 px-4 sm:grid-cols-2">
        {trialBalanceByAsset.map(([asset, balance]) => (
          <div key={asset} className="contents">
            <div className="min-w-0 rounded-lg bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">Credits · {asset}</p>
              <p className="mt-1 truncate text-base font-semibold tabular-nums text-up">{fmtExecNumber(balance.credit)}</p>
            </div>
            <div className="min-w-0 rounded-lg bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">Debits · {asset}</p>
              <p className="mt-1 truncate text-base font-semibold tabular-nums text-down">{fmtExecNumber(balance.debit)}</p>
            </div>
          </div>
        ))}
        {trialBalanceByAsset.length === 0 && <p className="text-sm text-muted-foreground">No ledger totals are available.</p>}
      </CardContent>
    </Card>
    <RecordList<LedgerTransactionView>
      storageKey="blckforest:admin:list:ledger"
      ariaLabel="Posting"
      title="Postings"
      count={`${filtered.length} shown`}
      description={`Latest ${all.length.toLocaleString("en-US")} of ${resource.data.total.toLocaleString("en-US")} transactions${filtering ? ` · ${filtered.length} matching` : ""}`}
      rows={filtered}
      rowKey={(t) => t.id}
      search={{
        placeholder: "Search postings by reference, kind, or account…",
        text: (t) => `${t.id} ${t.reference} ${t.kind} ${t.status} ${t.description} ${t.userId ?? ""} ${t.user?.email ?? ""} ${t.user?.accountNo ?? ""} ${t.sourceType ?? ""} ${t.sourceId ?? ""} ${t.entries.map((entry) => `${entry.direction} ${entry.amount} ${entry.asset} ${entry.account.code} ${entry.account.name}`).join(" ")}`,
      }}
      leading={(t) => ({
        icon: <ArrowLeftRight size={15} strokeWidth={2} aria-hidden />,
        tone: t.kind === "DEPOSIT" || t.kind === "BONUS" ? "up" : t.kind === "WITHDRAWAL" || t.kind === "FEE" ? "down" : "muted",
        title: <span className="font-mono">{t.reference}</span>,
        secondary: <span>{t.kind.replaceAll("_", " ").toLowerCase()} · {t.user?.email ?? t.user?.accountNo ?? "system"}</span>,
      })}
      columns={[
        { key: "status", label: "Status", render: (t) => (
          <RecordStatusChip tone="muted">{t.status}</RecordStatusChip>
        ) },
        { key: "effectiveAt", label: "Effective", sortable: true, align: "right", render: (t) => (
          <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(t.effectiveAt)}</span>
        ) },
        { key: "movement", label: "Debit / credit", sortable: true, align: "right", render: (t) => {
          const credits = ledgerDirectionTotals(t.entries, "CREDIT");
          const debits = ledgerDirectionTotals(t.entries, "DEBIT");
          const formatTotals = (totals: Map<string, number>) =>
            [...totals.entries()].map(([asset, amount]) => `${asset} ${fmtExecNumber(amount.toFixed(8))}`).join(" · ") || "—";
          return (
            <div className="grid gap-1 text-right text-xs tabular-nums">
              <span className="font-medium text-down"><span className="text-muted-foreground">Dr </span>{formatTotals(debits)}</span>
              <span className="font-medium text-up"><span className="text-muted-foreground">Cr </span>{formatTotals(credits)}</span>
            </div>
          );
        } },
      ]}
      sortValue={(t, key) => {
        switch (key) {
          case "effectiveAt": return new Date(t.effectiveAt).getTime();
          case "movement": return [...ledgerCreditTotals(t.entries).values()].reduce((a, b) => a + b, 0);
          default: return String((t as unknown as Record<string, unknown>)[key] ?? "");
        }
      }}
      initialSort={{ key: "effectiveAt", direction: "desc" }}
      filters={
        <Select value={kindFilter} onValueChange={setKindFilter}>
          <SelectTrigger size="sm" className="w-44" aria-label="Filter postings by kind">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">All kinds</SelectItem>
              {kinds.map((kind) => (
                <SelectItem key={kind} value={kind}>{kind.replaceAll("_", " ").toLowerCase()}</SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      }
      toolbarEnd={
        <CsvExportButton filename="ledger" columns={["Reference", "Kind", "Status", "User", "Account", "Effective", "Direction", "Account name", "Account code", "Asset", "Amount"]} rows={csvRows} disabled={filtered.length === 0} />
      }
      detailTitle="Posting Detail"
      renderDetailHero={(t) => {
        const totals = ledgerCreditTotals(t.entries);
        const cls = ledgerKindTextTone(t.kind);
        return (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <IdentityTile size="lg" tone={t.kind === "DEPOSIT" || t.kind === "BONUS" ? "up" : t.kind === "WITHDRAWAL" || t.kind === "FEE" ? "down" : "muted"}>
              <ArrowLeftRight size={20} strokeWidth={2} aria-hidden />
            </IdentityTile>
            <div className="text-sm font-medium">{t.kind.replaceAll("_", " ").toLowerCase()}</div>
            <div className={`text-2xl font-semibold tabular-nums ${cls}`}>
              {[...totals.entries()].map(([asset, total]) => `${asset} ${fmtExecNumber(total.toFixed(8))}`).join(" · ")}
            </div>
            <RecordStatusChip tone="muted">{t.status}</RecordStatusChip>
          </div>
        );
      }}
      renderDetailMeta={(t) => [
        { label: "Reference", value: <span className="font-mono text-xs">{t.reference}</span> },
        { label: "User", value: t.user?.email ?? t.user?.accountNo ?? "system" },
        { label: "Effective", value: fmtDateTime(t.effectiveAt) },
        { label: "Description", value: t.description || "—" },
        ...(t.sourceType ? [{ label: "Source", value: `${t.sourceType}${t.sourceId ? ` ${t.sourceId}` : ""}` }] : []),
      ]}
      renderDetailExtra={(t) => (
        <div className="rounded-xl bg-muted/40 p-4">
          <div className="text-xs font-medium text-muted-foreground">Entries</div>
          <div className="mt-3 space-y-1.5">
            {t.entries.map((entry) => (
              <div key={entry.id} className="flex items-center justify-between gap-2 rounded-lg bg-card px-3 py-2 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <RecordStatusChip tone={entry.direction === "DEBIT" ? "down" : "up"}>{entry.asset} {entry.direction}</RecordStatusChip>
                  <span className="truncate" title={`${entry.account.name} (${entry.account.code})`}>{entry.account.name}</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">{fmtExecNumber(entry.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      emptyTitle="No ledger transactions."
    />
  </div>}</ModuleState>;
}

interface ExecutionPosition {
  id: string;
  symbol: string;
  instrument?: { name: string; category: string } | null;
  user: { email: string | null; accountNo: string | null };
  type?: string;
  side: string;
  status: string;
  volume: string;
  openRate?: string;
  currentRate?: string;
  commission?: string;
  swap?: string;
  profit: string;
  adminPnlAdjustment: string;
  netProfit: string;
  openedAt: string;
  closedAt?: string | null;
  closeReason?: string | null;
}
interface ExecutionResponse { executionMode: string; marketDataMode: string; engineReady: boolean; providerWarning: string; total: number; positions: ExecutionPosition[] }

type ExecutionStatusFilter = "ALL" | "OPEN" | "CLOSED";


/** Compact decimal for fixed-point strings like "0.10000000" → "0.1". */
function fmtExecNumber(value: string | number): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 }).format(numeric);
}

function pnlClass(value: number): string {
  if (value > 0) return "text-up";
  if (value < 0) return "text-down";
  return "text-muted-foreground";
}

/** Stable identity for grouping execution rows by user. */

function ExecutionsPanel({ canManage }: { canManage: boolean }) {
  const resource = useResource<ExecutionResponse>("/api/admin/executions?limit=200");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useAdminPersistentState(
    "blckforest:admin:filter:executions-status",
    "ALL" as ExecutionStatusFilter,
    (value): ExecutionStatusFilter | undefined =>
      value === "ALL" || value === "OPEN" || value === "CLOSED" ? value : undefined,
  );
  const [positionFilter, setPositionFilter] = useAdminPersistentState(
    "blckforest:admin:filter:executions-position",
    "ALL" as "ALL" | "OPEN" | "CLOSED",
    (value): "ALL" | "OPEN" | "CLOSED" | undefined =>
      value === "ALL" || value === "OPEN" || value === "CLOSED" ? value : undefined,
  );
  const [profitTarget, setProfitTarget] = useState<ExecutionPosition | null>(null);
  const [profitValue, setProfitValue] = useState("");
  const [profitReason, setProfitReason] = useState("");
  const [closeTarget, setCloseTarget] = useState<ExecutionPosition | null>(null);
  const [closeReason, setCloseReason] = useState("");

  async function submitProfit() {
    if (!profitTarget || !/^-?\d+(\.\d+)?$/.test(profitValue) || profitReason.trim().length < 5) return;
    setBusy(profitTarget.id);
    setError(null);
    try {
      await requestJson(`/api/admin/executions/${profitTarget.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "SET_PROFIT", targetProfit: Number(profitValue), reason: profitReason.trim() }),
      });
      setProfitTarget(null);
      setProfitValue("");
      setProfitReason("");
      await resource.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to adjust the position P/L.");
    } finally { setBusy(null); }
  }

  async function submitClose() {
    if (!closeTarget || closeReason.trim().length < 5) return;
    setBusy(closeTarget.id);
    setError(null);
    try {
      await requestJson(`/api/admin/executions/${closeTarget.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "CLOSE", reason: closeReason.trim() }),
      });
      setCloseTarget(null);
      setCloseReason("");
      await resource.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to close the position.");
    } finally { setBusy(null); }
  }

  const allPositions = useMemo(() => resource.data?.positions ?? [], [resource.data]);
  const openCount = allPositions.filter((p) => p.status === "OPEN").length;
  const closedCount = allPositions.length - openCount;
  const filtered = useMemo(() => allPositions.filter((p) => statusFilter === "ALL" || p.status === statusFilter), [allPositions, statusFilter]);
  const totalNetPl = filtered.reduce((sum, p) => sum + Number(p.netProfit), 0);
  const filtering = statusFilter !== "ALL";

  const csvRows = filtered.map((p) => [
    p.user.email ?? "", p.user.accountNo ?? "", p.symbol, p.type ?? "", p.side, p.status,
    Number(p.volume), fmtDateTime(p.openedAt), p.closedAt ? fmtDateTime(p.closedAt) : "",
    Number(p.profit).toFixed(2), Number(p.adminPnlAdjustment).toFixed(2), Number(p.netProfit).toFixed(2),
  ]);

  interface UserGroup {
    key: string;
    label: string;
    accountNo: string | null;
    positions: ExecutionPosition[];
    open: number;
    netPl: number;
  }
  const groups = useMemo(() => {
    const byUser = new Map<string, UserGroup>();
    for (const p of filtered) {
      const key = p.user.email ?? p.user.accountNo ?? p.id;
      const g = byUser.get(key) ?? { key, label: p.user.email ?? p.user.accountNo ?? "Unknown", accountNo: p.user.accountNo, positions: [], open: 0, netPl: 0 };
      g.positions.push(p);
      g.open += p.status === "OPEN" ? 1 : 0;
      g.netPl += Number(p.netProfit);
      byUser.set(key, g);
    }
    return [...byUser.values()].sort((a, b) => b.open - a.open || b.netPl - a.netPl || a.label.localeCompare(b.label));
  }, [filtered]);

  const positionFilterLabel = (g: UserGroup) => {
    const counts = {
      ALL: g.positions.length,
      OPEN: g.positions.filter((p) => p.status === "OPEN").length,
      CLOSED: g.positions.filter((p) => p.status === "CLOSED").length,
    };
    return counts;
  };

  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <div className="space-y-4">
    <SectionHeader eyebrow="Finance" icon={<CandlestickChart size={18} strokeWidth={2} aria-hidden />} title="Execution and position surveillance" description={resource.data.providerWarning} onRefresh={() => void resource.refresh()} />
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <AdminSummaryCard label="Execution model" icon={CandlestickChart} value={executionModeLabel(resource.data.executionMode)} />
      <AdminSummaryCard label="Market data" icon={CandlestickChart} value={marketDataLabel(resource.data.marketDataMode)} detail="Price feed source." />
      <HealthCard name="Trading engine" status={resource.data.engineReady ? "UP" : "STARTING"} detail={resource.data.engineReady ? "Ready to process positions." : "Waiting for engine startup."} />
    </div>
    {error && <Alert tone="err" className="whitespace-pre-wrap wrap-break-words">{error}</Alert>}
    {resource.data.total > allPositions.length && (
      <Alert tone="info">Showing the {allPositions.length} most recent positions of {resource.data.total.toLocaleString("en-US")} — narrow with the status filter.</Alert>
    )}
    <RecordList<UserGroup>
      storageKey="blckforest:admin:list:executions"
      ariaLabel="Account"
      title="Positions by user"
      sheetWidth="sm:max-w-2xl"
      count={`${groups.length} accounts`}
      description={
        <>
          {filtering ? `${filtered.length} of ${allPositions.length}` : `${allPositions.length}`} positions
          {" · net P/L "}
          <span className={pnlClass(totalNetPl)}>{fmtExecNumber(totalNetPl.toFixed(2))}</span>
        </>
      }
      rows={groups}
      rowKey={(g) => g.key}
      search={{
        placeholder: "Search user, account, symbol, side, status, or position details…",
        text: (g) => `${g.key} ${g.label} ${g.accountNo ?? ""} ${g.positions.map((p) => `${p.id} ${p.symbol} ${p.instrument?.name ?? ""} ${p.type ?? ""} ${p.side} ${p.status} ${p.volume} ${p.openRate ?? ""} ${p.currentRate ?? ""} ${p.profit} ${p.adminPnlAdjustment} ${p.netProfit} ${p.closeReason ?? ""} ${p.openedAt} ${p.closedAt ?? ""}`).join(" ")}`,
      }}
      filters={
        <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as ExecutionStatusFilter)}>
          <SelectTrigger size="sm" className="w-40" aria-label="Filter positions by status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="ALL">{`All · ${allPositions.length}`}</SelectItem>
              <SelectItem value="OPEN">{`Open · ${openCount}`}</SelectItem>
              <SelectItem value="CLOSED">{`Closed · ${closedCount}`}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      }
      toolbarEnd={
        <CsvExportButton
          filename="executions"
          columns={["User", "Account", "Symbol", "Type", "Side", "Status", "Volume", "Opened", "Closed", "Gross P/L", "Adjustment", "Net P/L"]}
          rows={csvRows}
          disabled={filtered.length === 0}
        />
      }
      leading={(g) => ({
        icon: <IdentityTile tone={g.open > 0 ? "up" : "muted"}>{initialsOf(g.label)}</IdentityTile>,
        title: g.label,
        secondary: <span>{g.accountNo && g.accountNo !== g.label ? `#${g.accountNo} · ` : ""}{g.positions.length} position{g.positions.length === 1 ? "" : "s"}</span>,
      })}
      columns={[
        { key: "open", label: "Open", sortable: true, align: "right", render: (g) => (
          g.open > 0
            ? <Badge variant="secondary" className="bg-primary/10 px-1.5 py-0 text-xs text-primary">{g.open}</Badge>
            : <span className="text-xs text-muted-foreground">0</span>
        ) },
        { key: "netPl", label: "Net P/L", sortable: true, align: "right", render: (g) => (
          <span className={`font-semibold tabular-nums ${pnlClass(g.netPl)}`}>
            {g.netPl >= 0 ? "+" : ""}{fmtExecNumber(g.netPl.toFixed(2))}
          </span>
        ) },
      ]}
      sortValue={(g, key) => {
        switch (key) {
          case "open": return g.open;
          case "netPl": return g.netPl;
          default: return String((g as unknown as Record<string, unknown>)[key] ?? "");
        }
      }}
      initialSort={{ key: "open", direction: "desc" }}
      mobilePrimary={(g) => (
        <span className={pnlClass(g.netPl)}>{g.netPl >= 0 ? "+" : ""}{fmtExecNumber(g.netPl.toFixed(2))}</span>
      )}
      detailTitle="Account Positions"
      renderDetailHero={(g) => (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
          <IdentityTile size="lg" tone={g.open > 0 ? "up" : "muted"}>{initialsOf(g.label)}</IdentityTile>
          <div className="text-sm font-medium">{g.label}</div>
          {g.accountNo && <div className="font-mono text-xs text-muted-foreground">#{g.accountNo}</div>}
          <div className={`text-2xl font-semibold tabular-nums ${pnlClass(g.netPl)}`}>
            {g.netPl >= 0 ? "+" : ""}{fmtExecNumber(g.netPl.toFixed(2))} <span className="text-sm font-normal text-muted-foreground">USD</span>
          </div>
          <Badge variant="secondary" className="bg-primary/10 px-1.5 text-primary">{g.open} open · {g.positions.length - g.open} closed</Badge>
        </div>
      )}
      renderDetailMeta={(g) => [
        { label: "Positions", value: String(g.positions.length) },
        { label: "Open", value: String(g.open) },
        { label: "Closed", value: String(g.positions.length - g.open) },
        { label: "Net P/L", value: `${g.netPl >= 0 ? "+" : ""}${fmtExecNumber(g.netPl.toFixed(2))}` },
      ]}
      renderDetailExtra={(g) => {
        const counts = positionFilterLabel(g);
        const visible = g.positions.filter((p) => positionFilter === "ALL" || p.status === positionFilter);
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">Positions</span>
              <ChipGroup
                ariaLabel="Filter positions in this account"
                value={positionFilter}
                onChange={(v) => setPositionFilter(v)}
                options={[
                  { value: "ALL", label: `All · ${counts.ALL}` },
                  { value: "OPEN", label: `Open · ${counts.OPEN}` },
                  { value: "CLOSED", label: `Closed · ${counts.CLOSED}` },
                ]}
              />
            </div>
            {visible.map((p) => (
              <details key={p.id} className="rounded-xl bg-muted/40">
                <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 transition-colors hover:bg-muted/60">
                  <span className="flex min-w-0 items-center gap-2.5">
                    <IdentityTile tone={p.side === "BUY" ? "up" : "down"}>
                      <InstrumentIcon symbol={p.symbol} size={18} />
                    </IdentityTile>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold"><SymbolLink symbol={p.symbol} showIcon={false} /></span>
                        <Badge variant="secondary" className={`px-1.5 py-0 text-xs ${p.side === "BUY" ? "bg-up/10 text-up" : "bg-down/10 text-down"}`}>{p.side}</Badge>
                        <Badge variant="secondary" className={`px-1.5 py-0 text-xs ${p.status === "OPEN" ? "bg-(--term-warning-bg) text-(--term-warning-fg)" : "px-1.5 py-0 text-xs"}`}>{p.status}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {fmtExecNumber(p.volume)} lots @ {fmtExecNumber(p.openRate ?? "0")}{p.status === "OPEN" ? ` → ${fmtExecNumber(p.currentRate ?? "0")}` : ""}
                      </div>
                    </div>
                  </span>
                  <span className={`shrink-0 font-semibold tabular-nums ${pnlClass(Number(p.netProfit))}`}>
                    {Number(p.netProfit) >= 0 ? "+" : ""}{fmtExecNumber(p.netProfit)}
                  </span>
                </summary>
                <div className="space-y-3 border-t px-4 py-3">
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-3">
                    <div><dt className="text-muted-foreground">Type</dt><dd className="font-medium">{p.type ?? "CFD"}</dd></div>
                    <div><dt className="text-muted-foreground">Gross P/L</dt><dd className="font-medium tabular-nums">{fmtExecNumber(p.profit)}</dd></div>
                    <div><dt className="text-muted-foreground">Adjustment</dt><dd className="font-medium tabular-nums">{fmtExecNumber(p.adminPnlAdjustment)}</dd></div>
                    {Number(p.commission ?? 0) !== 0 && <div><dt className="text-muted-foreground">Commission</dt><dd className="font-medium tabular-nums">{fmtExecNumber(p.commission ?? "0")}</dd></div>}
                    {Number(p.swap ?? 0) !== 0 && <div><dt className="text-muted-foreground">Swap</dt><dd className="font-medium tabular-nums">{fmtExecNumber(p.swap ?? "0")}</dd></div>}
                    <div><dt className="text-muted-foreground">Opened</dt><dd className="font-medium tabular-nums">{fmtDateTime(p.openedAt)}</dd></div>
                    {p.closedAt && <div><dt className="text-muted-foreground">Closed</dt><dd className="font-medium tabular-nums">{fmtDateTime(p.closedAt)}</dd></div>}
                    {p.closeReason && <div className="col-span-2 sm:col-span-3"><dt className="text-muted-foreground">Close reason</dt><dd className="font-medium">{p.closeReason}</dd></div>}
                  </dl>
                  {canManage && p.status === "OPEN" && (
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => { setProfitTarget(p); setProfitValue(""); setProfitReason(""); }}>
                        <SlidersHorizontal size={13} strokeWidth={2} aria-hidden /> Set P/L
                      </Button>
                      <Button type="button" size="sm" variant="destructive" disabled={busy !== null} onClick={() => { setCloseTarget(p); setCloseReason(""); }}>
                        <X size={13} strokeWidth={2} aria-hidden /> Close position
                      </Button>
                    </div>
                  )}
                </div>
              </details>
            ))}
            {visible.length === 0 && (
              <div className="rounded-xl bg-muted/40 px-4 py-8 text-center text-sm text-muted-foreground">
                No {positionFilter.toLowerCase()} positions for this account.
              </div>
            )}
          </div>
        );
      }}
      emptyTitle="No positions."
    />

    {/* Set P/L dialog */}
    <SimpleDialog
      open={profitTarget !== null}
      onClose={() => { setProfitTarget(null); setProfitValue(""); }}
      title={profitTarget ? `Set P/L · ${profitTarget.symbol}` : "Set P/L"}
      description="Dealer adjustment for the net profit of this open position."
      className="sm:max-w-md"
    >
      <form onSubmit={(e) => { e.preventDefault(); void submitProfit(); }} className="space-y-4 px-5 py-4">
        <div>
          <Label htmlFor="profit-value" className="mb-1 block text-xs font-medium text-muted-foreground">New net P/L (USD, can be negative)</Label>
          <Input
            id="profit-value"
            type="text"
            required
            minLength={2}
            value={profitValue}
            onChange={(e) => setProfitValue(e.target.value)}
            placeholder="-12.50"
            startIcon={<DollarSign size={13} strokeWidth={2} />}
          />
        </div>
        <div>
          <Label htmlFor="profit-reason" className="mb-1 block text-xs font-medium text-muted-foreground">Audited reason (min 5 chars)</Label>
          <Textarea
            id="profit-reason"
            required
            minLength={5}
            maxLength={500}
            rows={2}
            value={profitReason}
            onChange={(e) => setProfitReason(e.target.value)}
            placeholder="e.g. Dealer correction — customer reported incorrect mark…"
            startIcon={<FileText size={13} strokeWidth={2} aria-hidden />}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => { setProfitTarget(null); setProfitValue(""); setProfitReason(""); }}>
            <X size={13} strokeWidth={2} aria-hidden /> Cancel
          </Button>
          <Button type="submit" loading={busy !== null} disabled={!/^-?\d+(\.\d+)?$/.test(profitValue) || profitReason.trim().length < 5}>
            <SlidersHorizontal size={13} strokeWidth={2} aria-hidden /> Post adjustment
          </Button>
        </div>
      </form>
    </SimpleDialog>

    {/* Close position dialog */}
    <SimpleDialog
      open={closeTarget !== null}
      onClose={() => { setCloseTarget(null); setCloseReason(""); }}
      title={closeTarget ? `Close position · ${closeTarget.symbol}` : "Close position"}
      description="Closes at the live price, or the last mark when the market is closed or quotes are stale. Overrides are audit-logged."
      className="sm:max-w-md"
    >
      <form onSubmit={(e) => { e.preventDefault(); void submitClose(); }} className="space-y-4 px-5 py-4">
        <div>
          <Label htmlFor="close-reason" className="mb-1 block text-xs font-medium text-muted-foreground">Reason (audited, min 5 chars)</Label>
          <Textarea
            id="close-reason"
            required
            minLength={5}
            maxLength={200}
            rows={3}
            value={closeReason}
            onChange={(e) => setCloseReason(e.target.value)}
            placeholder="e.g. Dealer close at customer request…"
            startIcon={<FileText size={13} strokeWidth={2} aria-hidden />}
          />
        </div>
        {error && <Alert tone="err" className="whitespace-pre-wrap wrap-break-words select-text">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => { setCloseTarget(null); setCloseReason(""); }}>
            <X size={13} strokeWidth={2} aria-hidden /> Cancel
          </Button>
          <Button type="submit" variant="destructive" loading={busy !== null} disabled={closeReason.trim().length < 5}>
            <X size={13} strokeWidth={2} aria-hidden /> Close position
          </Button>
        </div>
      </form>
    </SimpleDialog>
  </div>}</ModuleState>;
}


interface SupportCase { id: string; reference: string; userId: string | null; subject: string; category: string; priority: string; status: string; assignedToId: string | null; description: string; createdAt: string; brandDomain?: string | null }
function SupportPanel({ canManage }: { canManage: boolean }) {
  const resource = useResource<{ cases: SupportCase[] }>("/api/admin/support?limit=150");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { openCommand, commandDialog } = useCommandDialog();
  async function createCase() {
    const values = await openCommand({
      title: "Create support case",
      description: "Create an audited case for an operational or customer issue.",
      confirmLabel: "Create case",
      fields: [
        { name: "subject", label: "Subject", required: true, minLength: 3, maxLength: 160, placeholder: "Short issue summary" },
        { name: "description", label: "Description", type: "textarea", required: true, minLength: 5, maxLength: 2000, placeholder: "Describe the issue, impact, and known context." },
      ],
      validate: (input) => input.subject.length >= 3 && input.description.length >= 5 ? null : "Enter a subject and a complete issue description.",
    });
    if (!values) return;
    const { subject, description } = values;
    setBusy("create"); setError(null);
    try { await requestJson("/api/admin/support", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subject, description, category: "GENERAL", priority: "NORMAL" }) }); await resource.refresh(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to create case."); } finally { setBusy(null); }
  }
  async function updateCase(id: string, status: "IN_PROGRESS" | "RESOLVED") {
    let resolutionNote: string | undefined;
    if (status === "RESOLVED") {
      const values = await openCommand({
        title: "Resolve support case",
        description: "The resolution note becomes part of the audited support record.",
        confirmLabel: "Resolve case",
        fields: [{ name: "resolutionNote", label: "Resolution note", type: "textarea", required: true, minLength: 3, maxLength: 2000 }],
        validate: (input) => input.resolutionNote.length >= 3 ? null : "A resolution note is required.",
      });
      if (!values) return;
      resolutionNote = values.resolutionNote;
    }
    setBusy(id); setError(null);
    try { await requestJson(`/api/admin/support/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status, resolutionNote }) }); await resource.refresh(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update case."); } finally { setBusy(null); }
  }
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <div className="space-y-4"><SectionHeader eyebrow="Platform" icon={<LifeBuoy size={18} strokeWidth={2} aria-hidden />} title="Support operations" description="Audited customer issue ownership and resolution lifecycle." onRefresh={() => void resource.refresh()} action={canManage ? <Button size="sm" loading={busy === "create"} onClick={() => void createCase()}><Plus size={13} strokeWidth={2} aria-hidden /> New case</Button> : undefined} />{error && <Alert tone="err">{error}</Alert>}<RecordList<SupportCase>
      storageKey="blckforest:admin:list:support"
      ariaLabel="Case"
      title="Cases"
      count={`${resource.data.cases.length} cases`}
      rows={resource.data.cases}
      rowKey={(c) => c.id}
      search={{ placeholder: "Search reference, subject, category, priority, status, or assignee…", text: (c) => `${c.id} ${c.reference} ${c.userId ?? ""} ${c.subject} ${c.category} ${c.priority} ${c.status} ${c.assignedToId ?? ""} ${c.brandDomain ?? ""} ${c.description}` }}
      leading={(c) => ({
        icon: <LifeBuoy size={15} strokeWidth={2} aria-hidden />,
        tone: c.status === "RESOLVED" || c.status === "CLOSED" ? "muted" : c.status === "WAITING_CUSTOMER" ? "up" : "brand",
        title: c.subject,
        secondary: <span>{c.reference} · {c.category}{c.brandDomain && <span className="ml-1.5 rounded bg-primary/10 px-1 py-px text-xs font-semibold text-primary">{c.brandDomain}</span>}</span>,
      })}
      columns={[
        { key: "priority", label: "Priority", render: (c) => (
          <RecordStatusChip tone={c.priority === "URGENT" || c.priority === "HIGH" ? "down" : "muted"}>{c.priority}</RecordStatusChip>
        ) },
        { key: "status", label: "Status", render: (c) => (
          <RecordStatusChip tone={c.status === "RESOLVED" ? "up" : c.status === "OPEN" ? "warn" : "brand"}>{c.status}</RecordStatusChip>
        ) },
        { key: "createdAt", label: "Opened", sortable: true, align: "right", render: (c) => (
          <span className="text-xs text-muted-foreground tabular-nums">{fmtAgo(c.createdAt)}</span>
        ) },
      ]}
      sortValue={(c, key) => key === "createdAt" ? new Date(c.createdAt).getTime() : String((c as unknown as Record<string, unknown>)[key] ?? "")}
      initialSort={{ key: "createdAt", direction: "desc" }}
      detailTitle="Case Detail"
      renderDetailHero={(c) => (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
          <IdentityTile size="lg" tone={c.status === "RESOLVED" ? "muted" : "brand"}><LifeBuoy size={20} strokeWidth={2} aria-hidden /></IdentityTile>
          <div className="text-sm font-medium">{c.subject}</div>
          <div className="font-mono text-xs text-muted-foreground">{c.reference}</div>
          <RecordStatusChip tone={c.status === "RESOLVED" ? "up" : c.status === "OPEN" ? "warn" : "brand"}>{c.status}</RecordStatusChip>
        </div>
      )}
      renderDetailMeta={(c) => [
        { label: "Category", value: c.category },
        { label: "Priority", value: c.priority },
        { label: "Opened", value: fmtDateTime(c.createdAt) },
      ]}
      renderDetailExtra={(c) => (
        <div className="space-y-3">
          <div className="rounded-xl bg-muted/40 p-4">
            <div className="text-xs font-medium text-muted-foreground">Description</div>
            <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed">{c.description}</p>
          </div>
          {canManage && c.status !== "RESOLVED" && c.status !== "CLOSED" && (
            <div className="flex flex-wrap justify-end gap-2">
              {c.status === "OPEN" && <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void updateCase(c.id, "IN_PROGRESS")}><UserRound size={13} strokeWidth={2} aria-hidden /> Assign to me</Button>}
              <Button type="button" size="sm" disabled={busy !== null} onClick={() => void updateCase(c.id, "RESOLVED")}><CheckCircle2 size={13} strokeWidth={2} aria-hidden /> Resolve</Button>
            </div>
          )}
        </div>
      )}
      emptyTitle="No support cases."
    />
    {commandDialog}</div>}</ModuleState>;
}

interface InstrumentRow extends Record<string, unknown> { symbol: string; name: string; category: string; active: boolean; contractSize: string; leverageEnabled: boolean; pipSize: string; pipValue: string; marginPerLot: string; leverageDefault: string | null; leverageMax: string | null; commissionPerLot: string; swapLongPips: string; swapShortPips: string; feedSymbol: string | null; finnhubFeedSymbol: string | null; finnhubSupported: boolean; finnhubEnabled: boolean; spotEnabled: boolean; spotFeeBps: string }
function InstrumentsPanel({ canManage }: { canManage: boolean }) {
  const resource = useResource<{ instruments: InstrumentRow[]; mutationPolicy: string; finnhubSubscriptionLimit: number }>("/api/admin/instruments");
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <div className="space-y-4"><SectionHeader eyebrow="Platform" icon={<ListTree size={18} strokeWidth={2} aria-hidden />} title="Instrument configuration" description="Manage symbol availability, trading terms, and market-data mappings." onRefresh={() => void resource.refresh()} />{canManage && <ChangeHint title="Approval policy" text={resource.data.mutationPolicy} />}
    {canManage && <SpotApprovalEditor instruments={resource.data.instruments} onApplied={resource.refresh} />}
    <FinnhubAllowlistEditor instruments={resource.data.instruments} canManage={canManage} subscriptionLimit={resource.data.finnhubSubscriptionLimit} onApplied={resource.refresh} />
    <RecordList<InstrumentRow>
      storageKey="blckforest:admin:list:instruments"
      ariaLabel="Instrument"
      title="Symbols"
      count={`${resource.data.instruments.length} configured`}
      rows={resource.data.instruments}
      rowKey={(i) => i.symbol}
      search={{ placeholder: "Search symbol, name, feed, category, or status…", text: (i) => `${i.symbol} ${i.name} ${i.feedSymbol ?? ""} ${i.category} ${i.active ? "active" : "disabled"} ${i.spotEnabled ? "spot enabled" : "spot disabled"} ${i.spotFeeBps} ${i.contractSize} ${i.marginPerLot} ${i.leverageEnabled ? "leverage enabled" : "leverage disabled"} ${i.leverageDefault ?? ""} ${i.leverageMax ?? ""} ${i.commissionPerLot} ${i.swapLongPips} ${i.swapShortPips}` }}
      leading={(i) => ({
        icon: <InstrumentIcon symbol={i.symbol} size={18} />,
        tone: i.active ? "up" : "muted",
        title: <SymbolLink symbol={i.symbol} showIcon={false} />,
        secondary: `${i.name} · ${i.category}`,
      })}
      columns={[
        { key: "active", label: "Active", render: (i) => (
          <RecordStatusChip tone={i.active ? "up" : "muted"}>{i.active ? "Active" : "Disabled"}</RecordStatusChip>
        ) },
        { key: "spotEnabled", label: "Spot", render: (i) => (
          <RecordStatusChip tone={i.spotEnabled ? "up" : "muted"}>{i.spotEnabled ? "Approved" : "Off"}</RecordStatusChip>
        ) },
        { key: "spotFeeBps", label: "Spot fee", align: "right", render: (i) => <span className="tabular-nums">{i.spotFeeBps} bps</span> },
        { key: "contractSize", label: "Units/lot", align: "right", render: (i) => <span className="tabular-nums">{i.contractSize}</span> },
        { key: "marginPerLot", label: "Margin/lot", sortable: true, align: "right", render: (i) => <span className="tabular-nums">{i.marginPerLot}</span> },
        { key: "leverageMax", label: "Lev. max", align: "right", render: (i) => <span className="tabular-nums">{i.leverageMax ? `${i.leverageMax}x` : "—"}</span> },
        { key: "commissionPerLot", label: "Comm/lot", align: "right", render: (i) => <span className="tabular-nums">{i.commissionPerLot}</span> },
        { key: "feedSymbol", label: "Feed", render: (i) => <span className="font-mono text-xs text-muted-foreground">{i.feedSymbol}</span> },
      ]}
      sortValue={(i, key) => key === "marginPerLot" ? Number(i.marginPerLot) : String((i as unknown as Record<string, unknown>)[key] ?? "")}
      detailTitle="Instrument Detail"
      renderDetailHero={(i) => (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
          <IdentityTile size="lg" tone={i.active ? "up" : "muted"}><InstrumentIcon symbol={i.symbol} size={30} /></IdentityTile>
          <div className="text-sm font-medium"><SymbolLink symbol={i.symbol} showIcon={false} /></div>
          <div className="text-xs text-muted-foreground">{i.name}</div>
          <RecordStatusChip tone={i.active ? "up" : "muted"}>{i.active ? "Active" : "Disabled"}</RecordStatusChip>
        </div>
      )}
      renderDetailMeta={(i) => [
        { label: "Category", value: i.category },
        { label: "Contract size (units/lot)", value: String(i.contractSize) },
        { label: "Legacy pip size", value: i.pipSize },
        { label: "Legacy pip value", value: i.pipValue },
        { label: "Margin per lot", value: String(i.marginPerLot) },
        { label: "Asset leverage", value: i.leverageEnabled ? "Enabled" : "Disabled by administrator" },
        { label: "Asset leverage default", value: i.leverageDefault ? `${i.leverageDefault}x` : "Class default" },
        { label: "Asset leverage maximum", value: i.leverageMax ? `${i.leverageMax}x` : "Class maximum" },
        { label: "Commission per lot", value: String(i.commissionPerLot) },
        { label: "Spot ownership", value: i.spotEnabled ? "Approved" : "Not approved" },
        { label: "Spot fee", value: `${i.spotFeeBps} basis points` },
        { label: "Swap long (pips)", value: String(i.swapLongPips) },
        { label: "Swap short (pips)", value: String(i.swapShortPips) },
        { label: "Feed symbol", value: <span className="font-mono text-xs">{i.feedSymbol}</span> },
      ]}
      emptyTitle="No instruments."
    />
  </div>}</ModuleState>;
}

function SpotApprovalEditor({ instruments, onApplied }: { instruments: InstrumentRow[]; onApplied: () => Promise<void> }) {
  const eligible = useMemo(
    () => instruments.filter((instrument) => instrument.category === "STOCK" || instrument.category === "CRYPTO"),
    [instruments],
  );
  const [drafts, setDrafts] = useState<Record<string, { spotEnabled: boolean; spotFeeBps: string }>>(
    () => Object.fromEntries(eligible.map((instrument) => [
      instrument.symbol,
      { spotEnabled: instrument.spotEnabled, spotFeeBps: instrument.spotFeeBps },
    ])),
  );
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [requestNote, setRequestNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchId = useId();
  const categoryId = useId();
  useEffect(() => {
    setDrafts((current) => Object.fromEntries(eligible.map((instrument) => [
      instrument.symbol,
      current[instrument.symbol] ?? {
        spotEnabled: instrument.spotEnabled,
        spotFeeBps: instrument.spotFeeBps,
      },
    ])));
  }, [eligible]);
  const selectedSymbols = useMemo(
    () => new Set(Object.entries(drafts).filter(([, draft]) => draft.spotEnabled).map(([symbol]) => symbol)),
    [drafts],
  );
  const changedAssets = useMemo(
    () => eligible.filter((instrument) => {
      const draft = drafts[instrument.symbol];
      return draft && (
        draft.spotEnabled !== instrument.spotEnabled ||
        !/^\d+(?:\.\d{1,4})?$/.test(draft.spotFeeBps) ||
        Number(draft.spotFeeBps) !== Number(instrument.spotFeeBps)
      );
    }),
    [drafts, eligible],
  );
  const categories = useMemo(
    () => [...new Set(eligible.map((instrument) => instrument.category))].sort(),
    [eligible],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return eligible.filter((instrument) => {
      const draft = drafts[instrument.symbol];
      return (categoryFilter === "ALL" || instrument.category === categoryFilter) &&
        (!selectedOnly || selectedSymbols.has(instrument.symbol)) &&
        (!needle || `${instrument.symbol} ${instrument.name} ${instrument.category}`.toLowerCase().includes(needle)) &&
        Boolean(draft);
    });
  }, [categoryFilter, drafts, eligible, query, selectedOnly, selectedSymbols]);
  const enabledCount = eligible.filter((instrument) => drafts[instrument.symbol]?.spotEnabled).length;

  function updateDraft(
    instrument: InstrumentRow,
    patch: Partial<{ spotEnabled: boolean; spotFeeBps: string }>,
  ) {
    setError(null);
    setDrafts((current) => ({
      ...current,
      [instrument.symbol]: {
        spotEnabled: current[instrument.symbol]?.spotEnabled ?? instrument.spotEnabled,
        spotFeeBps: current[instrument.symbol]?.spotFeeBps ?? instrument.spotFeeBps,
        ...patch,
      },
    }));
  }

  async function submitChanges() {
    if (busy || changedAssets.length === 0) return;
    setError(null);
    const invalidFee = changedAssets.find((instrument) => {
      const feeBps = drafts[instrument.symbol]?.spotFeeBps ?? "";
      return !/^\d+(?:\.\d{1,4})?$/.test(feeBps) || Number(feeBps) < 0 || Number(feeBps) > 1000;
    });
    if (invalidFee) {
      setError(`${invalidFee.symbol}: enter a spot fee from 0 to 1,000 basis points, with up to 4 decimal places.`);
      return;
    }
    const inactiveAsset = changedAssets.find((instrument) =>
      drafts[instrument.symbol]?.spotEnabled && !instrument.active,
    );
    if (inactiveAsset) {
      setError(`${inactiveAsset.symbol}: activate this instrument before enabling spot ownership.`);
      return;
    }

    setBusy(true);
    try {
      await requestJson("/api/admin/change-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          commandKey: `admin-spot-approvals-${crypto.randomUUID()}`,
          requestNote: requestNote.trim() || "Update spot approval settings.",
          change: {
            action: "UPDATE_SPOT_APPROVALS",
            domain: "INSTRUMENT",
            entityType: "SpotApproval",
            entityId: "SPOT_APPROVALS",
            payload: {
              assets: changedAssets.map((instrument) => ({
                symbol: instrument.symbol,
                spotEnabled: drafts[instrument.symbol]?.spotEnabled ?? instrument.spotEnabled,
                spotFeeBps: drafts[instrument.symbol]?.spotFeeBps ?? instrument.spotFeeBps,
              })),
            },
          },
        }),
      });
      toast.success("Spot approvals applied", `${changedAssets.length} asset ${changedAssets.length === 1 ? "update was" : "updates were"} applied and audited.`);
      setRequestNote("");
      await onApplied();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to submit the spot change.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="bevel-surface">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <CandlestickChart size={16} strokeWidth={2} aria-hidden />
            Spot asset approvals
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="tabular-nums">{enabledCount} enabled</Badge>
            <Badge variant="outline" className="tabular-nums">{eligible.length} eligible assets</Badge>
            {changedAssets.length > 0 && <Badge variant="outline">{changedAssets.length} unsaved</Badge>}
          </div>
        </div>
        <CardDescription>
          Select stock and crypto assets for internal spot ownership and set each transaction fee. One authorized instrument admin applies the audited changes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {eligible.length === 0 ? (
          <Alert tone="info">No stock or crypto instruments are configured for spot ownership.</Alert>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid gap-3 md:grid-cols-[minmax(12rem,1fr)_minmax(10rem,0.55fr)_auto]">
              <Input
                id={searchId}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
                placeholder="Search symbol, name, or category…"
                className="w-full"
                startIcon={<Search size={13} strokeWidth={2} aria-hidden />}
              />
              <div>
                <Label htmlFor={categoryId} className="sr-only">Filter by category</Label>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger id={categoryId} className="h-9 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ALL">All categories</SelectItem>
                      {categories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <Label className="flex items-center gap-2 rounded-md px-2 text-xs text-muted-foreground">
                <Checkbox checked={selectedOnly} onCheckedChange={(value) => setSelectedOnly(value === true)} />
                Selected only
              </Label>
            </div>
            <ScrollArea className="h-80 rounded-lg border bg-muted/20">
              <div className="divide-y divide-border/70">
                {filtered.map((instrument) => {
                  const draft = drafts[instrument.symbol] ?? {
                    spotEnabled: instrument.spotEnabled,
                    spotFeeBps: instrument.spotFeeBps,
                  };
                  const changed = changedAssets.includes(instrument);
                  return (
                    <div
                      key={instrument.symbol}
                      className={cn(
                        "grid gap-3 px-3 py-3 transition-colors hover:bg-accent/50 sm:grid-cols-[minmax(0,1fr)_9rem]",
                        draft.spotEnabled && "bg-accent/20",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Checkbox
                          id={`spot-${instrument.symbol}`}
                          checked={draft.spotEnabled}
                          disabled={busy || (!instrument.active && !draft.spotEnabled)}
                          onCheckedChange={(value) => updateDraft(instrument, { spotEnabled: value === true })}
                        />
                        <Label htmlFor={`spot-${instrument.symbol}`} className="min-w-0 flex-1 cursor-pointer">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold">{instrument.symbol}</span>
                            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">{instrument.category}</Badge>
                            <RecordStatusChip tone={draft.spotEnabled ? "up" : "muted"}>
                              {draft.spotEnabled ? "Spot enabled" : "Spot off"}
                            </RecordStatusChip>
                            {!instrument.active && <Badge variant="outline" className="px-1.5 py-0 text-[10px]">Inactive</Badge>}
                            {changed && <Badge variant="outline" className="px-1.5 py-0 text-[10px]">Unsaved</Badge>}
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">{instrument.name}</span>
                        </Label>
                      </div>
                      <Label htmlFor={`spot-fee-${instrument.symbol}`} className="flex items-center justify-between gap-2 text-xs text-muted-foreground sm:justify-end">
                        Fee (bps)
                        <Input
                          id={`spot-fee-${instrument.symbol}`}
                          type="number"
                          min="0"
                          max="1000"
                          step="0.0001"
                          value={draft.spotFeeBps}
                          disabled={busy}
                          onChange={(event) => updateDraft(instrument, { spotFeeBps: event.currentTarget.value })}
                          className="h-8 w-28 text-right tabular-nums"
                          aria-label={`${instrument.symbol} spot fee in basis points`}
                        />
                      </Label>
                    </div>
                  );
                })}
                {filtered.length === 0 && (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                    {selectedOnly ? "No selected assets match these filters." : "No stock or crypto assets match these filters."}
                  </p>
                )}
              </div>
            </ScrollArea>
            <p className="text-xs text-muted-foreground">100 bps equals 1% of the trade value. Inactive assets cannot be newly enabled; spot cannot be disabled while customers hold a positive quantity.</p>
            <Input
              value={requestNote}
              onChange={(event) => setRequestNote(event.currentTarget.value)}
              placeholder="Optional reason or ticket reference"
              maxLength={1000}
              aria-label="Optional reason or ticket reference"
              startIcon={<FileText size={13} strokeWidth={2} aria-hidden />}
            />
            {error && <Alert tone="err">{error}</Alert>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {changedAssets.length > 0
                  ? `${changedAssets.length} changed asset${changedAssets.length === 1 ? "" : "s"} will be applied together.`
                  : "Changes are applied immediately and recorded in the audit trail."}
              </p>
              <div className="flex items-center gap-2">
                {changedAssets.length > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setDrafts(Object.fromEntries(eligible.map((instrument) => [
                        instrument.symbol,
                        { spotEnabled: instrument.spotEnabled, spotFeeBps: instrument.spotFeeBps },
                      ])));
                      setError(null);
                    }}
                  >
                    <RotateCcw size={13} strokeWidth={2} aria-hidden />
                    Discard
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || changedAssets.length === 0}
                  loading={busy}
                  loadingLabel="Applying spot changes"
                  onClick={() => void submitChanges()}
                >
                  <ClipboardCheck size={13} strokeWidth={2} aria-hidden />
                  Apply spot changes
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function FinnhubAllowlistEditor({ instruments, canManage, subscriptionLimit, onApplied }: { instruments: InstrumentRow[]; canManage: boolean; subscriptionLimit: number; onApplied: () => Promise<void> }) {
  const supported = useMemo(
    () => instruments.filter((instrument) => instrument.finnhubSupported),
    [instruments],
  );
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>(
    () => supported.filter((instrument) => instrument.finnhubEnabled).map((instrument) => instrument.symbol),
  );
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchId = useId();
  const categoryId = useId();

  const selected = useMemo(() => new Set(selectedSymbols), [selectedSymbols]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return supported.filter((instrument) =>
      (categoryFilter === "ALL" || instrument.category === categoryFilter) &&
      (!selectedOnly || selected.has(instrument.symbol)) &&
      (!needle || `${instrument.symbol} ${instrument.name} ${instrument.category} ${instrument.finnhubFeedSymbol ?? ""}`
        .toLowerCase().includes(needle)),
    );
  }, [categoryFilter, query, selected, selectedOnly, supported]);
  const persistedSymbols = useMemo(
    () => supported.filter((instrument) => instrument.finnhubEnabled).map((instrument) => instrument.symbol).sort(),
    [supported],
  );
  const proposedSymbols = useMemo(() => [...selectedSymbols].sort(), [selectedSymbols]);
  const isDirty = persistedSymbols.length !== proposedSymbols.length ||
    persistedSymbols.some((symbol, index) => symbol !== proposedSymbols[index]);
  const remainingSlots = Math.max(0, subscriptionLimit - selectedSymbols.length);
  const categories = useMemo(() => [...new Set(supported.map((instrument) => instrument.category))].sort(), [supported]);

  function toggleSymbol(symbol: string, checked: boolean) {
    setError(null);
    setSelectedSymbols((current) => checked
      ? [...new Set([...current, symbol])]
      : current.filter((value) => value !== symbol));
  }

  async function submitAllowlist() {
    if (busy || !isDirty || selectedSymbols.length > subscriptionLimit) return;
    setBusy(true);
    setError(null);
    try {
      await requestJson("/api/admin/change-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          commandKey: `admin-finnhub-allowlist-${crypto.randomUUID()}`,
          requestNote: "Update the Finnhub WebSocket symbol allowlist.",
          change: {
            action: "UPDATE_FINNHUB_ALLOWLIST",
            domain: "INSTRUMENT",
            entityType: "FinnhubAllowlist",
            entityId: "FINNHUB_ALLOWLIST",
            payload: { symbols: selectedSymbols },
          },
        }),
      });
      await onApplied();
      toast.success("Finnhub allowlist saved", "Feed subscriptions are updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to apply the Finnhub allowlist.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="bevel-surface">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <CandlestickChart size={16} strokeWidth={2} aria-hidden />
              Finnhub feed allowlist
            </CardTitle>
            <CardDescription className="mt-1">
              Select mapped symbols for Finnhub WebSocket updates. This does not change whether an instrument is available to trade.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="tabular-nums">{selectedSymbols.length} / {subscriptionLimit} selected</Badge>
            <Badge variant="outline" className="tabular-nums">
              {remainingSlots} {remainingSlots === 1 ? "slot" : "slots"} remaining
            </Badge>
            {isDirty && <Badge variant="outline">Unsaved changes</Badge>}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid gap-3 md:grid-cols-[minmax(12rem,1fr)_minmax(10rem,0.55fr)_auto]">
          <Input
            id={searchId}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search symbol, name, category, or feed…"
            className="w-full"
            startIcon={<Search size={13} strokeWidth={2} aria-hidden />}
          />
          <div>
            <Label htmlFor={categoryId} className="sr-only">Filter by category</Label>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger id={categoryId} className="h-9 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All categories</SelectItem>
                  {categories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <Label className="flex items-center gap-2 rounded-md px-2 text-xs text-muted-foreground">
            <Checkbox checked={selectedOnly} onCheckedChange={(value) => setSelectedOnly(value === true)} />
            Selected only
          </Label>
        </div>
        <ScrollArea className="h-80 rounded-lg border bg-muted/20">
          <div className="divide-y divide-border/70">
            {filtered.map((instrument) => {
              const checked = selected.has(instrument.symbol);
              const atLimit = !checked && selectedSymbols.length >= subscriptionLimit;
              return (
                <Label
                  key={instrument.symbol}
                  htmlFor={`finnhub-${instrument.symbol}`}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/50",
                    checked && "bg-accent/20",
                    canManage && !busy && !atLimit ? "cursor-pointer" : "cursor-default",
                    atLimit && "opacity-50",
                  )}
                >
                  <Checkbox
                    id={`finnhub-${instrument.symbol}`}
                    checked={checked}
                    disabled={!canManage || busy || atLimit}
                    onCheckedChange={(value) => toggleSymbol(instrument.symbol, value === true)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold">{instrument.symbol}</span>
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">{instrument.category}</Badge>
                      {!instrument.active && <Badge variant="outline" className="px-1.5 py-0 text-[10px]">Inactive</Badge>}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {instrument.name} · {instrument.finnhubFeedSymbol}
                    </span>
                  </span>
                </Label>
              );
            })}
            {filtered.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                {selectedOnly ? "No selected symbols match these filters." : "No mapped Finnhub symbols match these filters."}
              </p>
            )}
          </div>
        </ScrollArea>
        {error && <Alert tone="err">{error}</Alert>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!canManage
            ? <p className="text-xs text-muted-foreground">Your role can view but not change Finnhub feed coverage.</p>
            : <p className="text-xs text-muted-foreground">Mapping does not guarantee Finnhub entitlement. Changes apply immediately and are audited.</p>}
          {canManage && (
            <div className="flex items-center gap-2">
              {isDirty && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setSelectedSymbols(persistedSymbols);
                    setError(null);
                  }}
                >
                  <RotateCcw size={13} strokeWidth={2} aria-hidden />
                  Discard
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!isDirty || busy || selectedSymbols.length > subscriptionLimit}
                loading={busy}
                loadingLabel="Saving allowlist"
                onClick={() => void submitAllowlist()}
              >
                <CheckCircle2 size={13} strokeWidth={2} aria-hidden />
                Save allowlist
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

interface RiskRuleRow extends Record<string, unknown> { id: string; code: string; name: string; severity: string; enabled: boolean; version: number; configuration: unknown; updatedAt: string }
function RiskPanel({ canManage }: { canManage: boolean }) {
  const [leveragePolicyOpen, setLeveragePolicyOpen] = useState(false);
  const resource = useResource<{ rules: RiskRuleRow[]; exposure: Record<string, number>; mutationPolicy: string }>("/api/admin/risk");
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <div className="space-y-4"><SectionHeader eyebrow="Risk & compliance" icon={<ShieldAlert size={18} strokeWidth={2} aria-hidden />} title="Risk controls" description="Monitor account exposure, edit class leverage directly, and review the rules protecting trading activity." onRefresh={() => void resource.refresh()} action={canManage ? <Button type="button" size="sm" variant="outline" onClick={() => setLeveragePolicyOpen(true)}><Percent size={13} strokeWidth={2} aria-hidden /> Asset-class leverage policy</Button> : undefined} />
    {canManage && (
      <Dialog
        open={leveragePolicyOpen}
        onClose={() => setLeveragePolicyOpen(false)}
        title="Asset-class leverage policy"
        description="Set platform-wide defaults and caps by asset class. Changes apply immediately and are audited."
        className="sm:max-w-5xl"
      >
        {leveragePolicyOpen && <div className="p-4 sm:p-6"><ClassLeveragePolicyEditor /></div>}
      </Dialog>
    )}
    <div className="grid gap-3 sm:grid-cols-2">
      <AdminSummaryCard
        label="Active reconciliation blocks"
        icon={Ban}
        value={resource.data.exposure.activeReconciliationBlocks.toLocaleString("en-US")}
        detail={resource.data.exposure.activeReconciliationBlocks === 0 ? "No accounts are currently blocked." : "Accounts currently restricted by reconciliation."}
        valueClassName={resource.data.exposure.activeReconciliationBlocks === 0 ? "text-up" : "text-down"}
      />
      <AdminSummaryCard
        label="Accounts below margin warning"
        icon={TriangleAlert}
        value={resource.data.exposure.accountsBelowWarningMarginLevel.toLocaleString("en-US")}
        detail={resource.data.exposure.accountsBelowWarningMarginLevel === 0 ? "No accounts are below the warning threshold." : "Accounts below the configured margin threshold."}
        valueClassName={resource.data.exposure.accountsBelowWarningMarginLevel === 0 ? "text-up" : "text-down"}
      />
    </div>
    {canManage && <ChangeHint title="Change workflow" text={resource.data.mutationPolicy} />}
    <RecordList<RiskRuleRow>
      storageKey="blckforest:admin:list:risk"
      ariaLabel="Rule"
      title="Rules"
      count={`${resource.data.rules.length} rules`}
      rows={resource.data.rules}
      rowKey={(r) => r.id}
      search={{ placeholder: "Search code, name, severity, version, or configuration…", text: (r) => `${r.id} ${r.code} ${r.name} ${r.severity} ${r.enabled ? "enabled active" : "disabled inactive"} ${r.version} ${JSON.stringify(r.configuration) ?? ""}` }}
      leading={(r) => ({
        icon: <ShieldAlert size={15} strokeWidth={2} aria-hidden />,
        tone: r.severity === "CRITICAL" ? "down" : r.severity === "HIGH" ? "warn" : "muted",
        title: r.name,
        secondary: r.code,
      })}
      columns={[
        { key: "severity", label: "Severity", render: (r) => (
          <RecordStatusChip tone={r.severity === "CRITICAL" ? "down" : r.severity === "HIGH" ? "warn" : "muted"}>{r.severity}</RecordStatusChip>
        ) },
        { key: "enabled", label: "State", render: (r) => (
          <RecordStatusChip tone={r.enabled ? "up" : "muted"}>{r.enabled ? "Enabled" : "Disabled"}</RecordStatusChip>
        ) },
        { key: "version", label: "Version", sortable: true, align: "right", render: (r) => <span className="tabular-nums">v{r.version}</span> },
        { key: "updatedAt", label: "Updated", sortable: true, align: "right", render: (r) => (
          <span className="text-xs text-muted-foreground tabular-nums">{fmtAgo(r.updatedAt)}</span>
        ) },
      ]}
      sortValue={(r, key) => key === "version" ? r.version : key === "updatedAt" ? new Date(r.updatedAt).getTime() : String((r as unknown as Record<string, unknown>)[key] ?? "")}
      detailTitle="Rule Detail"
      renderDetailHero={(r) => (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
          <IdentityTile size="lg" tone={r.severity === "CRITICAL" ? "down" : r.severity === "HIGH" ? "warn" : "muted"}><ShieldAlert size={20} strokeWidth={2} aria-hidden /></IdentityTile>
          <div className="text-sm font-medium">{r.name}</div>
          <div className="font-mono text-xs text-muted-foreground">{r.code}</div>
          <RecordStatusChip tone={r.enabled ? "up" : "muted"}>{r.enabled ? "Enabled" : "Disabled"}</RecordStatusChip>
        </div>
      )}
      renderDetailMeta={(r) => [
        { label: "Severity", value: r.severity },
        { label: "Version", value: `v${r.version}` },
        { label: "Updated", value: fmtDateTime(r.updatedAt) },
      ]}
      renderDetailExtra={(r) => (
        <div className="rounded-xl bg-muted/40 p-4">
          <div className="text-xs font-medium text-muted-foreground">Configuration</div>
          <pre className="mt-2 overflow-auto rounded-lg bg-card p-3 text-xs">{JSON.stringify(r.configuration, null, 2)}</pre>
        </div>
      )}
      emptyTitle="No risk rules."
    />
  </div>}</ModuleState>;
}

interface AuditEventRow extends Record<string, unknown> { sequence: string; domain: string; action: string; entityType: string; entityId: string | null; actorId: string | null; createdAt: string; metadata: unknown; eventHash: string }
function AuditPanel({ canVerify, canExport }: { canVerify: boolean; canExport: boolean }) {
  const resource = useResource<{ events: AuditEventRow[]; redacted: boolean }>("/api/admin/audit?limit=150");
  async function verify() { try { const result = await requestJson<{ valid: boolean; checkedEvents: number }>("/api/admin/audit/verify", { method: "POST" }); toast.success(`Chain ${result.valid ? "valid" : "invalid"}`, `Checked ${result.checkedEvents} events.`); await resource.refresh(); } catch (cause) { toast.error("Verification failed", cause instanceof Error ? cause.message : "Verification failed."); } }
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && <div className="space-y-4"><SectionHeader eyebrow="Risk & compliance" icon={<ScrollText size={18} strokeWidth={2} aria-hidden />} title="Immutable audit trail" description="Full-domain event stream with export redaction and cryptographic chain verification." onRefresh={() => void resource.refresh()} action={<>{canVerify && <Button type="button" size="sm" onClick={() => void verify()}><ShieldCheck size={13} strokeWidth={2} aria-hidden /> Verify chain</Button>}{canExport && <Button type="button" size="sm" variant="outline" asChild><a href="/api/admin/audit/export?format=csv&limit=500"><Download size={13} strokeWidth={2} aria-hidden /> Export CSV</a></Button>}</>} /><RecordList<AuditEventRow>
      storageKey="blckforest:admin:list:audit"
      ariaLabel="Event"
      title="Events"
      count={`${resource.data.events.length} events`}
      description={resource.data.redacted ? "Export-redacted view." : undefined}
      rows={resource.data.events}
      rowKey={(e) => String(e.sequence)}
      search={{ placeholder: "Search domain, action, entity, actor, ID, or metadata…", text: (e) => `${e.sequence} ${e.domain} ${e.action} ${e.entityType} ${e.entityId ?? ""} ${e.actorId ?? ""} ${e.createdAt} ${e.eventHash} ${JSON.stringify(e.metadata) ?? ""}` }}
      leading={(e) => ({
        icon: <ScrollText size={15} strokeWidth={2} aria-hidden />,
        tone: e.domain === "ADMIN" ? "brand" : "muted",
        title: e.action.replaceAll(/([A-Z])/g, " $1").toLowerCase(),
        secondary: `${e.domain} · ${e.entityType}${e.entityId ? ` ${e.entityId.slice(0, 10)}…` : ""}`,
      })}
      columns={[
        { key: "actorId", label: "Actor", render: (e) => <span className="font-mono text-xs text-muted-foreground">{e.actorId ?? "system"}</span> },
        { key: "createdAt", label: "Recorded", sortable: true, align: "right", render: (e) => (
          <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(e.createdAt)}</span>
        ) },
      ]}
      sortValue={(e, key) => key === "createdAt" ? new Date(e.createdAt).getTime() : String((e as unknown as Record<string, unknown>)[key] ?? "")}
      initialSort={{ key: "createdAt", direction: "desc" }}
      detailTitle="Event Detail"
      renderDetailHero={(e) => (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
          <IdentityTile size="lg" tone={e.domain === "ADMIN" ? "brand" : "muted"}><ScrollText size={20} strokeWidth={2} aria-hidden /></IdentityTile>
          <div className="text-sm font-medium">{e.action.replaceAll(/([A-Z])/g, " $1").toLowerCase()}</div>
          <div className="text-xs text-muted-foreground">{e.domain} · sequence {e.sequence}</div>
        </div>
      )}
      renderDetailMeta={(e) => [
        { label: "Entity", value: `${e.entityType}${e.entityId ? ` · ${e.entityId}` : ""}` },
        { label: "Actor", value: <span className="font-mono text-xs">{e.actorId ?? "system"}</span> },
        { label: "Recorded", value: fmtDateTime(e.createdAt) },
        { label: "Event hash", value: <span className="font-mono text-xs">{e.eventHash.slice(0, 16)}…</span> },
      ]}
      renderDetailExtra={(e) => (
        <div className="rounded-xl bg-muted/40 p-4">
          <div className="text-xs font-medium text-muted-foreground">Metadata</div>
          <pre className="mt-2 overflow-auto rounded-lg bg-card p-3 text-xs">{JSON.stringify(e.metadata, null, 2)}</pre>
        </div>
      )}
      emptyTitle="No audit events."
    /></div>}</ModuleState>;
}

interface HealthResponse {
  status: "HEALTHY" | "DEGRADED";
  checkedAt: string;
  simulationOnly: boolean;
  executionProvider: string;
  marketDataMode: string;
  services: {
    database: { status: string; latencyMs: number; error: string | null };
    redis: { status: string; latencyMs: number; error: string | null };
    engine: { status: string; instrumentsLoaded: number };
  };
  marketData: {
    providerHealth: string;
    provider: string;
    feed: {
      state: string;
      connected: boolean;
      configuredSymbols: number;
      subscriptionLimit: number;
    };
  };
  reconciliation: { status: string; startedAt?: string; completedAt?: string | null; activeBlocks?: Array<{ reason: string }>; errorMessage?: string | null };
}
function HealthPanel() {
  const resource = useResource<HealthResponse>("/api/admin/service-health", 30_000);
  return <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>{resource.data && (
    <div className="space-y-4">
      <SectionHeader
        eyebrow="Platform"
        icon={<HeartPulse size={18} strokeWidth={2} aria-hidden />}
        title="Service health"
        description={`Checked ${fmtAgo(resource.data.checkedAt)} · ${resource.data.simulationOnly ? "simulation-only trading" : `${formatAdminValue(resource.data.executionProvider)} execution`} · ${marketDataLabel(resource.data.marketDataMode)} market data.`}
        onRefresh={() => void resource.refresh()}
      />
      <div className="bevel-surface flex items-center gap-2.5 rounded-xl bg-card p-4">
        <span className={`h-3 w-3 rounded-full ${resource.data.status === "HEALTHY" ? "bg-up" : "bg-down"}`} aria-hidden />
        <span className="text-sm font-semibold">{resource.data.status === "HEALTHY" ? "All systems operational" : "Degraded — one or more services are down"}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <HealthCard name="Database" status={resource.data.services.database.status} latencyMs={resource.data.services.database.latencyMs} error={resource.data.services.database.error} detail="PostgreSQL · Prisma" />
        <HealthCard name="Redis" status={resource.data.services.redis.status} latencyMs={resource.data.services.redis.latencyMs} error={resource.data.services.redis.error} detail="Throttles, queues, pub/sub" />
        <HealthCard name="Trading engine" status={resource.data.services.engine.status} detail={`${resource.data.services.engine.instrumentsLoaded} instruments loaded`} />
        <HealthCard
          name="Market data"
          status={resource.data.marketData.providerHealth === "SIMULATED" ? "SIMULATED" : resource.data.marketData.providerHealth === "UP" ? "UP" : "DEGRADED"}
          detail={resource.data.marketData.provider === "finnhub"
            ? `${resource.data.marketData.feed.configuredSymbols}/${resource.data.marketData.feed.subscriptionLimit} Finnhub symbols configured · WebSocket ${resource.data.marketData.feed.state.toLowerCase()}`
            : `${marketDataLabel(resource.data.marketData.provider)} · ${resource.data.marketData.feed.state.toLowerCase()}`}
        />
        <HealthCard
          name="Reconciliation"
          status={resource.data.reconciliation.status === "COMPLETED" ? "UP" : resource.data.reconciliation.status === "RUNNING" ? "STARTING" : "DOWN"}
          detail={
            resource.data.reconciliation.status === "NEVER_RUN"
              ? "Never run"
              : `${resource.data.reconciliation.status}${resource.data.reconciliation.completedAt ? ` · ${fmtAgo(resource.data.reconciliation.completedAt)}` : ""}`
          }
          error={resource.data.reconciliation.errorMessage ?? null}
        />
      </div>
    </div>
  )}</ModuleState>;
}

function HealthCard({ name, status, latencyMs, detail, error }: { name: string; status: string; latencyMs?: number; detail?: string; error?: string | null }) {
  const tone = status === "UP" ? "up" : status === "STARTING" || status === "SIMULATED" ? "warn" : "down";
  const dot = status === "UP" ? "bg-up" : status === "STARTING" || status === "SIMULATED" ? "bg-brand" : "bg-down";
  return (
    <StatCard
      label={name}
      value={<span className="inline-flex items-center gap-1.5"><span className={`size-2 rounded-full ${dot}`} aria-hidden />{status}</span>}
      tone={tone}
      icon={<HeartPulse size={15} strokeWidth={1.8} aria-hidden />}
      hint={
        <div className="grid gap-1">
          {latencyMs != null && <p className="font-medium tabular-nums text-foreground">{latencyMs}<span className="ml-0.5 text-[10px] font-normal text-muted-foreground">ms</span></p>}
          {detail && <p>{detail}</p>}
          {error && <p className="text-down">{error}</p>}
        </div>
      }
    />
  );
}

interface ChangeRow extends Record<string, unknown> {
  id: string;
  domain: string;
  action: string;
  entityType: string;
  entityId: string | null;
  status: string;
  requestedById: string;
  reviewedById: string | null;
  payload: unknown;
  createdAt: string;
  canReview: boolean;
  isMaker: boolean;
}

function changeRequestTone(status: string): "warn" | "up" | "down" {
  if (status === "PENDING") return "warn";
  if (status === "APPROVED" || status === "EXECUTED") return "up";
  return "down";
}

type ChangeAction = "ASSIGN_ROLE" | "REVOKE_ROLE" | "UPDATE_RISK_RULE" | "UPDATE_INSTRUMENT";

function ChangesPanel({
  prefill,
  onPrefillHandled,
  canProposeAccess,
  canProposeRisk,
  canProposeInstrument,
}: {
  /** Role change preselected from the Users tab (cleared after first submit). */
  prefill?: { userId: string; label: string; action: "ASSIGN_ROLE" | "REVOKE_ROLE" } | null;
  onPrefillHandled?: () => void;
  canProposeAccess: boolean;
  canProposeRisk: boolean;
  canProposeInstrument: boolean;
}) {
  const resource = useResource<{ requests: ChangeRow[] }>("/api/admin/change-requests?limit=150");
  const { openCommand, commandDialog } = useCommandDialog();

  async function review(id: string, decision: "APPROVE" | "REJECT") {
    const values = await openCommand({
      title: `${decision === "APPROVE" ? "Approve" : "Reject"} change request`,
      description: "Your checker decision and note are permanently audit chained.",
      confirmLabel: decision === "APPROVE" ? "Approve request" : "Reject request",
      danger: decision === "REJECT",
      fields: [{ name: "note", label: `${decision === "APPROVE" ? "Approval" : "Rejection"} note`, type: "textarea", required: true, minLength: 3, maxLength: 1000 }],
      validate: (input) => input.note.length >= 3 ? null : "A review note of at least three characters is required.",
    });
    if (!values) return;
    const note = values.note;
    try {
      await requestJson(`/api/admin/change-requests/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, note }),
      });
      toast.success(`Request ${decision.toLowerCase()}d`);
      await resource.refresh();
    } catch (cause) {
      toast.error("Review failed", cause instanceof Error ? cause.message : "Review failed.");
    }
  }

  return (
    <ModuleState loading={resource.loading} error={resource.error} onRetry={() => void resource.refresh()}>
      {resource.data && (
        <div className="space-y-4">
          <SectionHeader
            eyebrow="Risk & compliance"
            icon={<ClipboardCheck size={18} strokeWidth={2} aria-hidden />}
            title="Maker-checker approvals"
            description="Access, risk-rule, and instrument-term changes require a separate reviewer. Spot approvals and Finnhub allowlist changes are applied by one authorized instrument admin."
            onRefresh={() => void resource.refresh()}
          />
          {(canProposeAccess || canProposeRisk || canProposeInstrument) && (
            <ChangeRequestComposer
              prefill={prefill}
              onPrefillHandled={onPrefillHandled}
              canProposeAccess={canProposeAccess}
              canProposeRisk={canProposeRisk}
              canProposeInstrument={canProposeInstrument}
              onCreated={async () => {
                toast.success("Change request created", "Awaiting a separate checker.");
                await resource.refresh();
              }}
            />
          )}
          <RecordList<ChangeRow>
            storageKey="blckforest:admin:list:changes"
            ariaLabel="Request"
            title="Change requests"
            count={`${resource.data.requests.length} requests`}
            rows={resource.data.requests}
            rowKey={(r) => r.id}
            search={{ placeholder: "Search request, domain, action, entity, status, or reviewer…", text: (r) => `${r.id} ${r.domain} ${r.action} ${r.entityType} ${r.entityId ?? ""} ${r.status} ${r.requestedById} ${r.reviewedById ?? ""} ${JSON.stringify(r.payload) ?? ""}` }}
            leading={(r) => ({
              icon: <ClipboardCheck size={15} strokeWidth={2} aria-hidden />,
              tone: changeRequestTone(r.status),
              title: r.action.replaceAll(/([A-Z])/g, " $1").toLowerCase(),
              secondary: `${r.domain} · ${r.entityType}${r.entityId ? ` ${r.entityId.slice(0, 8)}…` : ""}`,
            })}
            columns={[
              { key: "status", label: "Status", render: (r) => (
                <RecordStatusChip tone={changeRequestTone(r.status)}>{r.status}</RecordStatusChip>
              ) },
              { key: "createdAt", label: "Proposed", sortable: true, align: "right", render: (r) => (
                <span className="text-xs text-muted-foreground tabular-nums">{fmtAgo(r.createdAt)}</span>
              ) },
            ]}
            sortValue={(r, key) => key === "createdAt" ? new Date(r.createdAt).getTime() : String((r as unknown as Record<string, unknown>)[key] ?? "")}
            initialSort={{ key: "createdAt", direction: "desc" }}
            detailTitle="Change Request"
            renderDetailHero={(r) => (
              <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
                <IdentityTile size="lg" tone={changeRequestTone(r.status)}><ClipboardCheck size={20} strokeWidth={2} aria-hidden /></IdentityTile>
                <div className="text-sm font-medium">{r.action.replaceAll(/([A-Z])/g, " $1").toLowerCase()}</div>
                <div className="text-xs text-muted-foreground">{r.domain} · {r.entityType}</div>
                <RecordStatusChip tone={r.status === "PENDING" ? "warn" : r.status === "APPROVED" ? "up" : "down"}>{r.status}</RecordStatusChip>
              </div>
            )}
            renderDetailMeta={(r) => [
              { label: "Entity", value: `${r.entityType}${r.entityId ? ` · ${r.entityId}` : ""}` },
              { label: "Maker", value: r.requestedById },
              ...(r.reviewedById ? [{ label: "Reviewer", value: r.reviewedById }] : []),
              { label: "Proposed", value: fmtDateTime(r.createdAt) },
            ]}
            renderDetailExtra={(r) => (
              <div className="space-y-3">
                {r.isMaker && r.status === "PENDING" && (
                  <p className="text-xs text-muted-foreground" role="note">
                    {r.domain === "RISK" && r.action === "UPDATE_RISK_RULE" && r.entityId === "LEVERAGE_POLICY"
                      ? "Class leverage policies are saved directly from Risk controls. Save the policy there to apply it and cancel this legacy request."
                      : "You submitted this request. A different authorized reviewer must review it."}
                  </p>
                )}
                <div className="rounded-xl bg-muted/40 p-4">
                  <div className="text-xs font-medium text-muted-foreground">Payload</div>
                  <pre className="mt-2 overflow-auto rounded-lg bg-card p-3 text-xs">{JSON.stringify(r.payload, null, 2)}</pre>
                </div>
                {r.canReview && r.status === "PENDING" && (
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="outline" className="text-down" onClick={() => void review(r.id, "REJECT")}><Ban size={13} strokeWidth={2} aria-hidden /> Reject</Button>
                    <Button type="button" size="sm" onClick={() => void review(r.id, "APPROVE")}><CheckCircle2 size={13} strokeWidth={2} aria-hidden /> Approve</Button>
                  </div>
                )}
              </div>
            )}
            emptyTitle="No change requests."
          />
          {commandDialog}
        </div>
      )}
    </ModuleState>
  );
}

function ChangeRequestComposer({
  prefill,
  onPrefillHandled,
  canProposeAccess,
  canProposeRisk,
  canProposeInstrument,
  onCreated,
}: {
  prefill?: { userId: string; label: string; action: "ASSIGN_ROLE" | "REVOKE_ROLE" } | null;
  onPrefillHandled?: () => void;
  canProposeAccess: boolean;
  canProposeRisk: boolean;
  canProposeInstrument: boolean;
  onCreated: () => Promise<void>;
}) {
  const allowedActions: ChangeAction[] = [
    ...(canProposeAccess ? (["ASSIGN_ROLE", "REVOKE_ROLE"] as ChangeAction[]) : []),
    ...(canProposeRisk ? (["UPDATE_RISK_RULE"] as ChangeAction[]) : []),
    ...(canProposeInstrument ? (["UPDATE_INSTRUMENT"] as ChangeAction[]) : []),
  ];
  // Prefill from the Users tab: preselect the action and seed the target's
  // user ID so the maker only picks the role and submits.
  const [action, setAction] = useState<ChangeAction>(
    prefill && allowedActions.includes(prefill.action) ? prefill.action : allowedActions[0] ?? "ASSIGN_ROLE",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [riskPolicyReady, setRiskPolicyReady] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      const change = buildChangeRequest(action, form);
      await requestJson("/api/admin/change-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          commandKey: `admin-change-${crypto.randomUUID()}`,
          requestNote: String(form.get("requestNote") ?? "").trim() || undefined,
          change,
        }),
      });
      event.currentTarget.reset();
      onPrefillHandled?.();
      await onCreated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create change request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="bevel-surface rounded-xl bg-card p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <Label htmlFor="change-action" className="text-xs font-medium text-muted-foreground">Change type</Label>
          <Select value={action} onValueChange={(value) => {
            setAction(value as ChangeAction);
            setRiskPolicyReady(false);
          }}>
            <SelectTrigger id="change-action" className="mt-1 h-9 w-full" startIcon={<ClipboardCheck size={13} strokeWidth={2} aria-hidden />}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {allowedActions.map((item) => <SelectItem key={item} value={item}>{item.replaceAll("_", " ").toLowerCase()}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label htmlFor="request-note" className="text-xs font-medium text-muted-foreground">Request note</Label>
          <Input id="request-note" name="requestNote" maxLength={1000} className="mt-1" placeholder="Operational reason and ticket reference" startIcon={<FileText size={13} strokeWidth={2} aria-hidden />} />
        </div>
      </div>
      {(action === "ASSIGN_ROLE" || action === "REVOKE_ROLE") && <RoleChangeFields userId={prefill?.userId} label={prefill?.label} />}
      {action === "UPDATE_RISK_RULE" && <RiskChangeFields onSettingsReady={setRiskPolicyReady} />}
      {action === "UPDATE_INSTRUMENT" && <InstrumentChangeFields />}
      {error && <Alert tone="err" className="mt-3">{error}</Alert>}
      <Button type="submit" loading={busy} disabled={busy || (action === "UPDATE_RISK_RULE" && !riskPolicyReady)} loadingLabel="Creating change request" className="mt-3 bg-primary text-primary-foreground">Submit for approval</Button>
    </form>
  );
}

function RoleChangeFields({ userId, label }: { userId?: string; label?: string }) {
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-3">
      <FieldInput name="userId" label={label ? `Target user (${label})` : "Target user ID"} defaultValue={userId} required startIcon={<UserRound size={13} strokeWidth={2} aria-hidden />} />
      <div>
        <Label htmlFor="change-role" className="text-xs font-medium text-muted-foreground">Role</Label>
        <Select name="role" defaultValue="SUPPORT">
          <SelectTrigger id="change-role" className="mt-1 h-9 w-full" startIcon={<ShieldAlert size={13} strokeWidth={2} aria-hidden />}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {["SUPER_ADMIN", "COMPLIANCE", "FINANCE", "DEALER", "RISK", "SUPPORT", "AUDITOR"].map((role) => <SelectItem key={role} value={role}>{role.toLowerCase()}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <FieldInput name="reason" label="Reason" required startIcon={<FileText size={13} strokeWidth={2} aria-hidden />} />
    </div>
  );
}

function riskConfigValue(
  configuration: unknown,
  section: string,
  category: string,
  fallback: string,
  field?: string,
): string {
  const root = configuration && typeof configuration === "object" && !Array.isArray(configuration)
    ? configuration as Record<string, unknown>
    : null;
  const sectionValue = root?.[section];
  const classValue = category && sectionValue && typeof sectionValue === "object" && !Array.isArray(sectionValue)
    ? (sectionValue as Record<string, unknown>)[category]
    : sectionValue;
  const value = field && classValue && typeof classValue === "object" && !Array.isArray(classValue)
    ? (classValue as Record<string, unknown>)[field]
    : classValue;
  return typeof value === "number" || typeof value === "string" ? String(value) : fallback;
}

function RiskChangeFields({ onSettingsReady }: { onSettingsReady: (ready: boolean) => void }) {
  const [policyType, setPolicyType] = useState<"MAX_ORDER_VOLUME" | "CUSTOM">("MAX_ORDER_VOLUME");
  const riskSettings = useResource<{
    rules: Array<{
      code: string;
      name: string;
      description: string;
      severity: string;
      enabled: boolean;
      configuration: unknown;
    }>;
  }>("/api/admin/risk", 0);
  useEffect(() => {
    onSettingsReady(!riskSettings.loading && !riskSettings.error);
  }, [onSettingsReady, riskSettings.error, riskSettings.loading]);
  const categories = ["FOREX", "CRYPTO", "COMMODITY", "INDEX", "STOCK"] as const;
  const lotRule = riskSettings.data?.rules.find((rule) => rule.code === "MAX_ORDER_VOLUME");
  const selectedRule = policyType === "MAX_ORDER_VOLUME" ? lotRule : undefined;
  const lotLimitValue = (category: (typeof categories)[number], key: string, fallback: string) =>
    riskConfigValue(lotRule?.configuration, "lotLimits", category, fallback, key);

  if (riskSettings.loading) {
    return <p className="mt-3 text-xs text-muted-foreground">Loading current class policies…</p>;
  }
  if (riskSettings.error) {
    return (
      <Alert tone="err" className="mt-3">
        Could not load the current class policies: {riskSettings.error}
        <Button type="button" size="sm" variant="outline" className="ml-2" onClick={() => void riskSettings.refresh()}>
          Retry
        </Button>
      </Alert>
    );
  }

  return (
    <div className="mt-3 grid gap-3 md:grid-cols-3">
      <Label className="text-xs">Policy
        <NativeSelect
          name="policyType"
          className="mt-1"
          value={policyType}
          onChange={(event) => setPolicyType(event.target.value as typeof policyType)}
        >
          <option value="MAX_ORDER_VOLUME">Asset-class lot limits</option>
          <option value="CUSTOM">Custom risk rule</option>
        </NativeSelect>
      </Label>
      {policyType === "CUSTOM" && (
        <FieldInput key={`${policyType}-code`} name="code" label="Rule code" placeholder="CUSTOM_POLICY_CODE" required startIcon={<ShieldAlert size={13} strokeWidth={2} aria-hidden />} />
      )}
      <FieldInput key={`${policyType}-name`} name="name" label="Rule name" defaultValue={selectedRule?.name ?? "Asset-class order-volume policy"} required startIcon={<Tag size={13} strokeWidth={2} aria-hidden />} />
      <Label className="text-xs">Severity
        <NativeSelect key={`${policyType}-severity`} name="severity" className="mt-1" defaultValue={selectedRule?.severity ?? "WARNING"}>
          <option>INFO</option><option>WARNING</option><option>BLOCKING</option>
        </NativeSelect>
      </Label>
      <FieldInput key={`${policyType}-description`} name="description" label="Description" defaultValue={selectedRule?.description ?? "Configured class minimum, maximum, and default order volume"} required startIcon={<FileText size={13} strokeWidth={2} aria-hidden />} />
      {policyType === "MAX_ORDER_VOLUME" && (
        <>
          <FieldInput name="policyMaxLots" label="Platform maximum lots/order" type="number" step="0.01" min="0.01" max="100" defaultValue={riskConfigValue(lotRule?.configuration, "maxLots", "", "100")} required startIcon={<SlidersHorizontal size={13} strokeWidth={2} aria-hidden />} />
          <div className="grid gap-3 md:col-span-3 md:grid-cols-3">
            {categories.map((category) => (
              <div key={category} className="grid grid-cols-3 gap-2 rounded-md border border-border p-3">
                <p className="col-span-3 text-xs font-semibold">{category}</p>
                <FieldInput name={`minimumLots_${category}`} label="Minimum" type="number" step="0.01" min="0.01" max="100" defaultValue={lotLimitValue(category, "minimumLots", "0.01")} required />
                <FieldInput name={`maximumLots_${category}`} label="Maximum" type="number" step="0.01" min="0.01" max="100" defaultValue={lotLimitValue(category, "maximumLots", "100")} required />
                <FieldInput name={`defaultLots_${category}`} label="Default" type="number" step="0.01" min="0.01" max="100" defaultValue={lotLimitValue(category, "defaultLots", "0.1")} required />
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground md:col-span-3">
            The ticket uses each class&apos;s minimum, default, and maximum. Account/group limits and the platform maximum can further reduce the available range; the order API enforces the same bounds.
          </p>
        </>
      )}
      {policyType === "CUSTOM" && (
        <Label className="text-xs md:col-span-3">Configuration JSON
          <Textarea name="configuration" className="mt-1 min-h-24 font-mono text-xs" required defaultValue="{}" />
        </Label>
      )}
      <Label key={`${policyType}-enabled`} className="flex items-center gap-2 self-end pb-2 text-xs"><Checkbox name="enabled" defaultChecked={selectedRule?.enabled ?? true} /> Enabled</Label>
    </div>
  );
}

function InstrumentChangeFields() {
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-3">
      <FieldInput name="symbol" label="Symbol" placeholder="Enter a symbol" required startIcon={<CandlestickChart size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="marginPerLot" label="Margin per lot" type="number" step="0.00000001" required startIcon={<Coins size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="contractSize" label="Contract size (units per lot)" type="number" step="0.0001" min="0" placeholder="Keep current value" startIcon={<Coins size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="pipSize" label="Legacy pip size (optional)" type="number" step="0.00000001" min="0" placeholder="Keep current value" startIcon={<Percent size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="pipValue" label="Legacy pip value (optional)" type="number" step="0.00000001" min="0" placeholder="Keep current value" startIcon={<Coins size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="leverageDefault" label="Asset default leverage (x)" type="number" step="0.0001" min="1" placeholder="Inherit class default" startIcon={<Percent size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="leverageMax" label="Asset maximum leverage (x)" type="number" step="0.0001" min="1" placeholder="Inherit class maximum" startIcon={<Percent size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="commissionPerLot" label="Commission per lot" type="number" step="0.00000001" required startIcon={<Percent size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="swapLongPips" label="Long swap pips" type="number" step="0.00000001" required startIcon={<TrendingUp size={13} strokeWidth={2} aria-hidden />} />
      <FieldInput name="swapShortPips" label="Short swap pips" type="number" step="0.00000001" required startIcon={<TrendingDown size={13} strokeWidth={2} aria-hidden />} />
      <Label className="flex items-center gap-2 self-end pb-2 text-xs"><Checkbox name="active" defaultChecked /> Active</Label>
      <Label className="flex items-center gap-2 self-end pb-2 text-xs"><Checkbox name="inheritLeverageDefault" /> Inherit class default</Label>
      <Label className="flex items-center gap-2 self-end pb-2 text-xs"><Checkbox name="inheritLeverageMax" /> Inherit class maximum</Label>
      <Label className="text-xs">Asset leverage status
        <NativeSelect name="leverageStatus" className="mt-1" defaultValue="keep">
          <option value="keep">Keep current status</option>
          <option value="enable">Enable leverage</option>
          <option value="disable">Disable leverage</option>
        </NativeSelect>
      </Label>
      <p className="text-xs text-muted-foreground md:col-span-3">Contract size is the number of underlying units per 1.0 lot. New CFD P/L and margin use that exposure and live quote-currency-to-USD conversion; approved changes affect new positions only. Spot approvals and fees are managed separately.</p>
    </div>
  );
}

function FieldInput({ name, label, startIcon, ...props }: { name: string; label: string; startIcon?: React.ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Input id={id} name={name} className="mt-1" startIcon={startIcon} {...props} />
    </div>
  );
}

function buildChangeRequest(action: ChangeAction, form: FormData): Record<string, unknown> {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  if (action === "ASSIGN_ROLE" || action === "REVOKE_ROLE") {
    const userId = text("userId");
    return { action, domain: "ACCESS", entityType: "User", entityId: userId, payload: { userId, role: text("role"), reason: text("reason") } };
  }
  if (action === "UPDATE_RISK_RULE") {
    const policyType = text("policyType");
    const code = policyType === "CUSTOM" ? text("code").toUpperCase() : policyType;
    let configuration: unknown;
    if (policyType === "MAX_ORDER_VOLUME") {
      const lotLimits: Record<string, { minimumLots: string; maximumLots: string; defaultLots: string }> = {};
      for (const category of ["FOREX", "CRYPTO", "COMMODITY", "INDEX", "STOCK"]) {
        lotLimits[category] = {
          minimumLots: text(`minimumLots_${category}`),
          maximumLots: text(`maximumLots_${category}`),
          defaultLots: text(`defaultLots_${category}`),
        };
      }
      configuration = { maxLots: text("policyMaxLots"), lotLimits };
    } else {
      try { configuration = JSON.parse(text("configuration")); } catch { throw new Error("Risk configuration must be valid JSON."); }
    }
    return {
      action,
      domain: "RISK",
      entityType: "RiskRule",
      entityId: code,
      payload: { code, name: text("name"), description: text("description"), severity: text("severity"), enabled: form.get("enabled") === "on", configuration },
    };
  }
  const symbol = text("symbol").toUpperCase();
  const leverageStatus = text("leverageStatus");
  const disableLeverage = leverageStatus === "disable";
  return {
    action,
    domain: "INSTRUMENT",
    entityType: "Instrument",
    entityId: symbol,
    payload: {
      symbol,
      active: form.get("active") === "on",
      marginPerLot: text("marginPerLot"),
      ...(leverageStatus === "enable" ? { leverageEnabled: true } : {}),
      ...(disableLeverage ? { leverageEnabled: false } : {}),
      ...(disableLeverage || form.get("inheritLeverageDefault") === "on"
        ? { leverageDefault: null }
        : text("leverageDefault")
          ? { leverageDefault: text("leverageDefault") }
          : {}),
      ...(disableLeverage || form.get("inheritLeverageMax") === "on"
        ? { leverageMax: null }
        : text("leverageMax")
          ? { leverageMax: text("leverageMax") }
          : {}),
      commissionPerLot: text("commissionPerLot"),
      swapLongPips: text("swapLongPips"),
      swapShortPips: text("swapShortPips"),
      ...(text("contractSize") ? { contractSize: text("contractSize") } : {}),
      ...(text("pipSize") ? { pipSize: text("pipSize") } : {}),
      ...(text("pipValue") ? { pipValue: text("pipValue") } : {}),
    },
  };
}

function ChangeHint({ title, text }: { title: string; text: string }) {
  return (
    <Alert tone="info" className="mb-3">
      <strong>{title}.</strong> {text}
    </Alert>
  );
}
