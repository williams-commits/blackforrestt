"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, LayoutGrid, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { AccountOverview } from "./AccountOverview";
import { PositionHistory } from "./PositionHistory";
import { TransactionsTab } from "./TransactionsTab";
import { VerificationTab } from "./VerificationTab";
import { NotificationsTab } from "./NotificationsTab";
import { MessagesTab } from "./MessagesTab";
import { SettingsTab } from "./SettingsTab";
import { ReportsView } from "./ReportsView";
import { PaymentTimeline } from "./PaymentTimeline";
import { ReferralTab } from "./ReferralTab";
import type { InstrumentView, PositionView } from "@/lib/types";
import { useForexStore } from "@/lib/store";
import type { ServerMessage } from "@/lib/ws/client";
import { Badge } from "@/components/ui/badge";
import { ACCOUNT_TAB_ICONS, TabIcon } from "@/components/ui/tabIcons";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useBrand } from "@/components/providers";
import { AccountReconciliationStatus, type ReconciliationStatus } from "./AccountReconciliationStatus";
import type { WalletAddressEntry } from "@/server/userSettings";
import { IdentityTile } from "@/components/ui/Initial";
import { AccountAssets } from "./AccountAssets";
import type { getEtfPortfolio } from "@/server/etfInvestments";
import type { getSpotHoldings } from "@/server/spotTrading";
import { cn } from "@/lib/utils";
import { AccountBar } from "@/components/trade/AccountBar";
import { Logo } from "@/components/trade/Logo";

type Tab = "overview" | "assets" | "positions" | "transactions" | "payments" | "reports" | "verification" | "notifications" | "messages" | "settings" | "referrals";
const ACCOUNT_TAB_STORAGE_KEY = "blckforest:account-tab";
const ACCOUNT_SIDEBAR_STORAGE_KEY = "blckforest:account-sidebar";

interface Props {
  initialTab?: Tab;
  /** Equity/margin ratio that marks the margin warning (user settings → env default 125). */
  marginWarningPercent?: number;
  /** Unread badge counts (server-computed; refreshed with the 30s fallback poll). */
  unreadNotifications?: number;
  unreadMessages?: number;
  /** True for operator viewers — the Messages badge shows the team inbox. */
  operator?: boolean;
  user: { id: string; name: string; email: string; accountNo: string; createdAt: string; verified: boolean };
  metrics: {
    balance: number;
    credit: number;
    spotMarketValueUsd: number;
    equity: number;
    margin: number;
    marginLevel: number | null;
    free: number;
    floatingPl: number;
  };
  etfPrincipalUsd: number;
  wallets: { asset: string; free: number; locked: number }[];
  etfEnrollments: Awaited<ReturnType<typeof getEtfPortfolio>>["enrollments"];
  spotHoldings: Awaited<ReturnType<typeof getSpotHoldings>>;
  openCount: number;
  positions: {
    id: string;
    symbol: string;
    type: "CFD" | "STRIKE";
    side: "BUY" | "SELL";
    volume: number;
    openRate: number;
    strikeRate: number | null;
    currentRate: number;
    netProfit: number;
    swap: number;
    commission: number;
    tradingCommission: number;
    status: "OPEN" | "CLOSED";
    openedAt: string;
    closedAt: string | null;
  }[];
  transactions: {
    id: string;
    type: "DEPOSIT" | "WITHDRAW" | "BONUS" | "COMMISSION" | "SWAP" | "TRADE_PNL" | "SPOT_TRADE" | "ETF_INVESTMENT" | "ETF_PROFIT" | "ETF_CLOSE" | "FEE" | "REVERSAL" | "NEGATIVE_BALANCE_PROTECTION";
    status: "PENDING" | "COMPLETED" | "REJECTED" | "CANCELLED" | "REVERSED";
    amount: number;
    asset: string;
    description: string | null;
    reference: string | null;
    createdAt: string;
  }[];
  kyc: {
    status: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
    firstName: string | null;
    lastName: string | null;
    docType: string | null;
    note: string | null;
    submittedAt: string | null;
    reviewedAt: string | null;
  } | null;
  instruments: Record<string, InstrumentView>;
  reconciliation: ReconciliationStatus;
  depositUiEnabled: boolean;
  disabledPaymentMethods?: string[];
  walletAddresses?: WalletAddressEntry[];
  kycChecklist: {
    cleanDocuments: number;
    cleanIdentityDocuments: number;
    cleanAddressDocuments: number;
    pendingDocuments: number;
    blockedDocuments: number;
  };
}

const TABS: { key: Tab; label: string; description: string }[] = [
  { key: "overview", label: "Overview", description: "Account balance, equity and trading activity at a glance." },
  { key: "assets", label: "Assets", description: "Review your balances, open positions, ETF investments and spot holdings." },
  { key: "positions", label: "Positions", description: "Review your open and closed trades." },
  { key: "transactions", label: "Transactions", description: "Review deposits, withdrawals and account adjustments." },
  { key: "payments", label: "Payments", description: "Track your deposit and withdrawal requests." },
  { key: "reports", label: "Reports", description: "Review your trading performance and closed-trade history." },
  { key: "verification", label: "Verification", description: "Manage identity verification and required documents." },
  { key: "notifications", label: "Notifications", description: "Stay up to date on activity across your account." },
  { key: "messages", label: "Messages", description: "View and reply to your account messages." },
  { key: "referrals", label: "Referrals", description: "Track your referral activity and rewards." },
  { key: "settings", label: "Settings", description: "Manage your profile and account preferences." },
];

/** Grouped account navigation — shared by the desktop sidebar and mobile sheet. */
const NAV_GROUPS: { label: string | null; items: Tab[] }[] = [
  { label: null, items: ["overview"] },
  { label: "Trading", items: ["assets", "positions", "reports"] },
  { label: "Money", items: ["transactions", "payments"] },
  { label: "Profile & Security", items: ["verification", "settings"] },
  { label: "Activity & Messages", items: ["notifications", "messages"] },
  { label: "Rewards", items: ["referrals"] },
];

/** Account portal shell: fixed, collapsible desktop navigation and a grouped
 *  mobile sheet over the tabbed sections. Tab deep links, history, live badges
 *  and realtime refresh behavior remain shared across both navigation modes. */
export function AccountShell(props: Props) {
  const marginWarningPercent = props.marginWarningPercent ?? 125;
  // Badge counts start from the server render and stay LIVE: a lightweight
  // counts poll (+ realtime events) updates them without a full page refresh,
  // and pokes the mounted tab to reload its data when something changed.
  const operator = props.operator ?? false;
  const [unreadNotifications, setUnreadNotifications] = useState(props.unreadNotifications ?? 0);
  const [unreadMessages, setUnreadMessages] = useState(props.unreadMessages ?? 0);
  const prevCounts = useRef({ unreadNotifications: props.unreadNotifications ?? 0, unreadMessages: props.unreadMessages ?? 0 });
  const refreshCounts = useCallback(async () => {
    try {
      const response = await fetch("/api/notifications?scope=counts", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json() as { unreadCount?: number; unreadMessages?: number; operatorMessages?: number };
      // One consistent meaning for the message badge per viewer type — the
      // operator inbox for staff, the customer thread otherwise. Mixing the
      // two made the change-detection below fire on phantom deltas.
      const next = {
        unreadNotifications: data.unreadCount ?? 0,
        unreadMessages: operator ? data.operatorMessages ?? data.unreadMessages ?? 0 : data.unreadMessages ?? 0,
      };
      setUnreadNotifications(next.unreadNotifications);
      setUnreadMessages(next.unreadMessages);
      const changed =
        next.unreadNotifications !== prevCounts.current.unreadNotifications ||
        next.unreadMessages !== prevCounts.current.unreadMessages;
      if (changed) {
        prevCounts.current = next;
        window.dispatchEvent(new CustomEvent("blckforest:counts-changed"));
      }
    } catch { /* transient — next poll retries */ }
  }, [operator]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) void refreshCounts(); }, 15_000);
    // Activity pushes CARRY the counts — apply them directly for a
    // spontaneous badge update; other realtime events trigger a re-count.
    const onRealtime = (event: Event) => {
      const message = (event as CustomEvent<ServerMessage>).detail;
      if (message?.type === "activity") {
        // Operators badge the team inbox; customers their own thread. Store
        // the DISPLAYED value so the poll's change detection compares like
        // with like.
        const displayedMessages = operator ? message.counts.operatorMessages : message.counts.messages;
        setUnreadNotifications(message.counts.notifications);
        setUnreadMessages(displayedMessages);
        prevCounts.current = {
          unreadNotifications: message.counts.notifications,
          unreadMessages: displayedMessages,
        };
        window.dispatchEvent(new CustomEvent("blckforest:counts-changed"));
      } else {
        void refreshCounts();
      }
    };
    window.addEventListener("blckforest:realtime", onRealtime);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("blckforest:realtime", onRealtime);
    };
  }, [refreshCounts, operator]);
  const [tab, setTab] = useState<Tab>("overview");
  const [navOpen, setNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const router = useRouter();
  const realtimeAccount = useForexStore((state) => state.account);
  const realtimePositions = useForexStore((state) => state.positions);

  useEffect(() => {
    setSidebarCollapsed(window.localStorage.getItem(ACCOUNT_SIDEBAR_STORAGE_KEY) === "collapsed");
  }, []);

  useEffect(() => {
    // An explicit ?tab= from the URL takes precedence (e.g. the header dropdown's
    // "Settings" link), otherwise fall back to the last-visited tab in localStorage.
    if (props.initialTab && TABS.some((item) => item.key === props.initialTab)) {
      setTab(props.initialTab);
      window.localStorage.setItem(ACCOUNT_TAB_STORAGE_KEY, props.initialTab);
      return;
    }
    const stored = window.localStorage.getItem(ACCOUNT_TAB_STORAGE_KEY);
    if (stored && TABS.some((item) => item.key === stored)) setTab(stored as Tab);
  }, [props.initialTab]);

  // Browser Back/Forward move between tabs (URL is kept in sync below).
  useEffect(() => {
    const onPopState = () => {
      const param = new URLSearchParams(window.location.search).get("tab");
      if (param && TABS.some((item) => item.key === param)) setTab(param as Tab);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  function selectTab(next: Tab): void {
    setTab(next);
    window.localStorage.setItem(ACCOUNT_TAB_STORAGE_KEY, next);
    // Keep ?tab= in the URL so deep links, refresh, and Back/Forward work.
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.pushState(null, "", url);
  }

  function toggleSidebar(): void {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    window.localStorage.setItem(ACCOUNT_SIDEBAR_STORAGE_KEY, next ? "collapsed" : "open");
  }

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const handleRealtime = (event: Event) => {
      const message = (event as CustomEvent<ServerMessage>).detail;
      // Ledger pushes (payment approved/rejected/reversed/cancelled, admin
      // adjustments) change server-rendered data — wallets, transactions,
      // payment status — so re-fetch the page. Tick-loop account pushes only
      // affect metrics, which the realtime store already renders.
      const ledgerChanged = message?.type === "account" && message.reason === "ledger";
      const positionClosed = message?.type === "position" && message.position.status === "CLOSED";
      if (ledgerChanged || positionClosed) {
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => router.refresh(), 250);
      }
    };
    window.addEventListener("blckforest:realtime", handleRealtime);
    return () => {
      window.removeEventListener("blckforest:realtime", handleRealtime);
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [router]);

  // Periodic fallback refresh so the page stays in sync with DB changes that
  // don't arrive over the WebSocket (admin actions, payment/KYC status updates).
  // Skipped while the tab is hidden to avoid pointless background churn.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [router]);

  const metrics = realtimeAccount
    ? {
        ...props.metrics,
        ...realtimeAccount,
        // A running server may send the pre-spot metrics shape until restarted.
        spotMarketValueUsd: realtimeAccount.spotMarketValueUsd ?? props.metrics.spotMarketValueUsd,
      }
    : props.metrics;
  const liveOpenPositions = useMemo(() =>
    realtimePositions.map((position: PositionView) => ({
      id: position.id,
      symbol: position.symbol,
      type: position.type,
      side: position.side,
      volume: position.volume,
      openRate: position.openRate,
      strikeRate: position.strikeRate,
      currentRate: position.currentRate,
      netProfit: position.netProfit,
      swap: position.swap,
      commission: position.commission,
      tradingCommission: position.tradingCommission,
      status: position.status,
      openedAt: new Date(position.openedAt).toISOString(),
      closedAt: null,
    })), [realtimePositions]);
  const positions = realtimeAccount
    ? [...liveOpenPositions, ...props.positions.filter((position) => position.status === "CLOSED")]
    : props.positions;

  const openPositionCount = positions.filter((position) => position.status === "OPEN").length;
  const verificationNeeded = props.kyc && props.kyc.status !== "APPROVED";
  // Keep the shared account header clear unless reconciliation needs attention.
  const reconAttention =
    props.reconciliation.activeBlocks.length > 0 ||
    props.reconciliation.openCaseCount > 0 ||
    props.reconciliation.paymentMismatchCount > 0 ||
    props.reconciliation.lastRun?.status === "FAILED";

  // Live badge per section — icons first, badges after, one map reused by the
  // desktop sidebar and the mobile sheet.
  const badgeFor = (key: Tab, collapsed = false): React.ReactNode => {
    const placement = collapsed ? "absolute -right-1 -top-1 px-1" : "ml-auto px-1.5";
    if (key === "positions" && openPositionCount > 0) {
      return <Badge variant="secondary" className={cn(placement, "font-semibold tabular-nums")}>{openPositionCount}</Badge>;
    }
    if (key === "verification" && verificationNeeded) {
      return <Badge className={cn(placement, "font-bold")}>!</Badge>;
    }
    if (key === "notifications" && unreadNotifications > 0) {
      return <Badge className={cn(placement, "font-bold")}>{unreadNotifications > 99 ? "99+" : unreadNotifications}</Badge>;
    }
    if (key === "messages" && unreadMessages > 0) {
      return <Badge className={cn(placement, "font-bold")}>{unreadMessages > 99 ? "99+" : unreadMessages}</Badge>;
    }
    return null;
  };

  const activeTab = TABS.find((item) => item.key === tab) ?? TABS[0];
  const activeTabLabel = activeTab.label;

  // Keep the browser title in sync with the active tab (clicks, Back/Forward,
  // localStorage restore). Mirrors the server's generateMetadata format:
  // "<Tab> — Account — <brand>", with overview keeping the plain account title.
  const brand = useBrand();
  useEffect(() => {
    const label = tab !== "overview" ? TABS.find((item) => item.key === tab)?.label : null;
    document.title = label ? `${label} — Account — ${brand.name}` : `Account — ${brand.name}`;
  }, [tab, brand.name]);

  const navSection = (onSelect: (key: Tab) => void, collapsed = false, id?: string) => (
    <nav id={id} aria-label="Account sections">
      {NAV_GROUPS.map((group) => (
        <div key={group.label ?? "root"} className={cn("mb-2 last:mb-0", collapsed && "mb-1")}>
          {group.label && !collapsed && (
            <div className="px-3 pt-3 pb-1.5 text-xs font-medium text-muted-foreground first:pt-1">
              {group.label}
            </div>
          )}
          <ul>
            {group.items.map((key) => {
              const item = TABS.find((t) => t.key === key)!;
              const icon = ACCOUNT_TAB_ICONS[key];
              const active = tab === key;
              return (
                <li key={key}>
                  <button
                    type="button"
                    onClick={() => onSelect(key)}
                    aria-current={active ? "true" : undefined}
                    aria-label={collapsed ? item.label : undefined}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      "relative flex w-full items-center rounded-md text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                      collapsed ? "mx-auto size-10 justify-center" : "gap-2.5 px-3 py-2 text-left",
                      active
                        ? "bg-brand-soft font-medium text-brand before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-brand"
                        : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                    )}
                  >
                    {icon ? <TabIcon icon={icon} size={16} /> : null}
                    <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>{item.label}</span>
                    {badgeFor(key, collapsed)}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className={cn(
      "grid min-w-0 grid-cols-1 transition-[grid-template-columns] duration-200 motion-reduce:transition-none lg:gap-0",
      sidebarCollapsed
        ? "lg:grid-cols-[4.5rem_minmax(0,1fr)]"
        : "lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)]",
      "lg:pr-8",
    )}>
      {/* Desktop brand and account navigation share one fixed left rail. */}
      <aside className="hidden lg:block">
        <div
          className={cn(
            "fixed inset-y-0 left-0 z-40 transition-[width] duration-200 ease-in-out motion-reduce:transition-none",
            sidebarCollapsed ? "w-18" : "w-55 xl:w-60",
          )}
        >
          <div className="flex h-full min-h-0 flex-col overflow-hidden border-r border-border-soft bg-card p-2">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-soft px-1">
              {!sidebarCollapsed && (
                <Logo className="min-w-0" />
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={toggleSidebar}
                aria-label={sidebarCollapsed ? "Expand account navigation" : "Collapse account navigation"}
                aria-expanded={!sidebarCollapsed}
                aria-controls="account-desktop-navigation"
                title={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
                className={cn("shrink-0 text-muted-foreground", sidebarCollapsed && "mx-auto")}
              >
                {sidebarCollapsed
                  ? <PanelLeftOpen aria-hidden />
                  : <PanelLeftClose aria-hidden />}
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              {navSection(selectTab, sidebarCollapsed, "account-desktop-navigation")}
            </div>
          </div>
        </div>
      </aside>

      {/* Content column */}
      <div className="min-w-0">
        <AccountBar
          current="account"
          sticky
          accountSidebar
          depositUiEnabled={props.depositUiEnabled}
          disabledPaymentMethods={props.disabledPaymentMethods}
          walletAddresses={props.walletAddresses}
        />
        <div className="mx-auto w-full max-w-360 px-4 py-8 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:px-6 sm:py-8 md:pb-6 lg:px-6">
        {/* Mobile section bar (<lg): current section + grouped sheet selector */}
        <button
          type="button"
          onClick={() => setNavOpen(true)}
          aria-haspopup="dialog"
          className="bevel-surface mb-5 flex w-full items-center justify-between gap-3 rounded-xl bg-card px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:hidden"
        >
          <span className="flex min-w-0 items-center gap-2">
            <LayoutGrid size={16} strokeWidth={2} aria-hidden className="shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium">{activeTabLabel}</span>
            {badgeFor(tab)}
          </span>
          <span className="shrink-0 text-xs font-medium text-muted-foreground">All sections</span>
        </button>

        {/* Page heading + contextual action */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <IdentityTile size="lg" tone="brand">
              <TabIcon icon={ACCOUNT_TAB_ICONS[tab] ?? ACCOUNT_TAB_ICONS.overview} size={20} />
            </IdentityTile>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight">{activeTabLabel}</h1>
              <p className="mt-1 text-sm text-muted-foreground">{activeTab.description}</p>
            </div>
          </div>
          {verificationNeeded && (
            <Button type="button" size="sm" variant="outline" onClick={() => selectTab("verification")}>
              <BadgeCheck size={13} strokeWidth={2} aria-hidden /> Complete verification
            </Button>
          )}
        </div>

        {reconAttention && <AccountReconciliationStatus status={props.reconciliation} />}

        <div role="tabpanel" aria-label={activeTabLabel} className="min-w-0">

        {tab === "overview" && (
          <AccountOverview
            user={{ ...props.user, createdAt: new Date(props.user.createdAt) }}
            metrics={metrics}
            etfPrincipalUsd={props.etfPrincipalUsd}
            wallets={props.wallets}
            depositUiEnabled={props.depositUiEnabled}
            disabledPaymentMethods={props.disabledPaymentMethods}
            walletAddresses={props.walletAddresses}
            kyc={props.kyc ? { status: props.kyc.status, note: props.kyc.note } : null}
            onOpenVerification={() => selectTab("verification")}
            marginWarningPercent={marginWarningPercent}
          />
        )}
        {tab === "assets" && (
          <AccountAssets
            marginWarningPercent={marginWarningPercent}
            metrics={metrics}
            wallets={props.wallets}
            positions={positions}
            etfEnrollments={props.etfEnrollments}
            spotHoldings={props.spotHoldings}
            instruments={props.instruments}
          />
        )}
        {tab === "positions" && (
          <PositionHistory
            open={positions.filter((p) => p.status === "OPEN").map((p) => ({ ...p, openedAt: new Date(p.openedAt), closedAt: p.closedAt ? new Date(p.closedAt) : null }))}
            closed={positions.filter((p) => p.status === "CLOSED").map((p) => ({ ...p, openedAt: new Date(p.openedAt), closedAt: p.closedAt ? new Date(p.closedAt) : null }))}
            instruments={props.instruments}
            fetchCap={100}
          />
        )}
        {tab === "transactions" && <TransactionsTab transactions={props.transactions} />}
        {tab === "payments" && <PaymentTimeline />}
        {tab === "reports" && (
          <ReportsView
            rows={positions
              .filter((p) => p.status === "CLOSED")
              .map((p) => ({
                id: p.id,
                symbol: p.symbol,
                type: p.type,
                side: p.side,
                volume: p.volume,
                netProfit: p.netProfit,
                swap: p.swap,
                commission: p.commission + p.tradingCommission,
                openedAt: p.openedAt,
                closedAt: p.closedAt ?? p.openedAt,
              }))}
          />
        )}
        {tab === "verification" && <VerificationTab kyc={props.kyc} checklist={props.kycChecklist} onSubmitted={() => selectTab("overview")} />}
        {tab === "notifications" && <NotificationsTab onActivity={refreshCounts} onOpenMessages={() => selectTab("messages")} />}
        {tab === "messages" && <MessagesTab />}
        {tab === "referrals" && <ReferralTab />}
        {tab === "settings" && <SettingsTab user={props.user} />}
        </div>
        </div>
      </div>

      {/* Mobile grouped-section sheet */}
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetContent side="left" className="w-80 gap-0 overflow-y-auto p-0 sm:max-w-none">
          <SheetHeader className="border-b pb-3 pt-4">
            <SheetTitle>Account sections</SheetTitle>
            <SheetDescription>Jump to any part of your account.</SheetDescription>
          </SheetHeader>
          <div className="p-2">
            {navSection((key) => {
              setNavOpen(false);
              selectTab(key);
            }, false, "account-mobile-navigation")}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
