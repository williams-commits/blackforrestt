"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeftRight, BriefcaseBusiness, CandlestickChart, ChevronRight, Coins, LayoutDashboard, User } from "lucide-react";
import { useForexStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { MobileOverviewSheet } from "./MobileOverviewSheet";

const LAST_SYMBOL_KEY = "blckforest:last-symbol";

/** Remember the last-traded symbol so the Trade tab can return to it from
 *  surfaces where the live store has no symbol yet (fresh /account load). */
export function rememberMobileSymbol(symbol: string): void {
  try {
    sessionStorage.setItem(LAST_SYMBOL_KEY, symbol);
  } catch {
    /* storage unavailable — Trade opens the first allowed instrument */
  }
}

function readLastSymbol(): string | null {
  try {
    return sessionStorage.getItem(LAST_SYMBOL_KEY);
  } catch {
    return null;
  }
}

function MobileTabBarInner({
  marginWarningPercent,
  marketDataMode,
  onOpenInstrumentSwitcher,
  onOpenTrade,
}: {
  marginWarningPercent: number;
  marketDataMode?: string;
  onOpenInstrumentSwitcher?: () => void;
  onOpenTrade?: () => void;
}) {
  const pathname = usePathname();
  const liveSymbol = useForexStore((s) => s.symbol);

  // The remembered symbol lives in sessionStorage — reading it during the
  // first render would diverge from SSR (null) and fail hydration. Load it
  // after mount; the label settles one tick later.
  const [storedSymbol, setStoredSymbol] = useState<string | null>(null);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  useEffect(() => {
    setStoredSymbol(readLastSymbol());
  }, []);
  const symbol = liveSymbol ?? storedSymbol;
  const tradeHref = symbol
    ? `/trade/${encodeURIComponent(symbol)}?panel=trade`
    : "/trade?panel=trade";
  const onTrade = pathname === "/trade" || pathname.startsWith("/trade/");
  const onSpot = pathname.startsWith("/spot");
  const onAccount = pathname === "/account";
  const onEtfs = pathname.startsWith("/etfs");
  const workspaceActive = onTrade || onSpot || onEtfs || onAccount;

  const marketsActive = pathname === "/markets";

  const workspaceDestinations = [
    { href: "/account", label: "Account", description: "Balances, assets, and account settings", Icon: User, active: onAccount },
    { href: tradeHref, label: "Trade", description: "Live markets, charts, and orders", Icon: ArrowLeftRight, active: onTrade },
    { href: "/spot", label: "Spot", description: "Buy and manage spot assets", Icon: Coins, active: onSpot },
    { href: "/etfs", label: "ETFs", description: "Browse managed ETF investments", Icon: BriefcaseBusiness, active: onEtfs },
  ];

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-40 rounded-3xl border border-border bg-canvas shadow-panel md:hidden"
      >
        <ul className="grid grid-cols-3">
          <li className={marketsActive ? "p-0.5" : "px-1"}>
            <Link
              href="/markets"
              aria-current={marketsActive ? "page" : undefined}
              className={cn(
                "mx-1 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-brand",
                marketsActive ? "bg-brand-soft text-brand m-0.5" : "text-text-muted hover:text-text",
              )}
            >
              <CandlestickChart size={13} strokeWidth={2} aria-hidden />
              Markets
            </Link>
          </li>
          <li className={workspaceActive ? "p-0.5" : "px-1"}>
            <button
              type="button"
              onClick={() => setWorkspaceMenuOpen(true)}
              aria-label="Open Trade Hub navigation"
              aria-haspopup="dialog"
              aria-expanded={workspaceMenuOpen}
              className={cn(
                "flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-brand",
                workspaceActive ? "bg-brand-soft text-brand" : "text-text-muted hover:text-text",
              )}
            >
              <BriefcaseBusiness size={13} strokeWidth={2} aria-hidden />
              Trade Hub
            </button>
          </li>
          <li className="px-1">
            <button
              type="button"
              onClick={() => setOverviewOpen(true)}
              aria-label="Open market and account overview"
              aria-haspopup="dialog"
              aria-expanded={overviewOpen}
              className="flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium text-text-muted transition-all duration-150 hover:text-text active:scale-95 focus-visible:outline-2 focus-visible:outline-brand"
            >
              <LayoutDashboard size={13} strokeWidth={2} aria-hidden />
              Overview
            </button>
          </li>
        </ul>
      </nav>

      <Sheet open={workspaceMenuOpen} onOpenChange={setWorkspaceMenuOpen}>
        <SheetContent
          side="bottom"
          className="terminal-ui max-h-[85dvh] gap-0 rounded-t-2xl border-t border-border-soft p-0 md:hidden"
        >
          <SheetHeader className="shrink-0 border-b border-border-soft px-4 py-3">
            <SheetTitle>Trade Hub</SheetTitle>
            <SheetDescription>Choose Account, Trade, Spot, or ETFs.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
            {workspaceDestinations.map(({ href, label, description, Icon, active }) => {
              const className = cn(
                "flex min-h-16 items-center gap-3 rounded-xl px-3 py-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand",
                active ? "bg-brand-soft text-brand" : "bg-panel-2/55 text-text hover:bg-panel-2",
              );
              const content = (
                <>
                  <span className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-full",
                    active ? "bg-brand/10 text-brand" : "bg-canvas text-text-muted",
                  )}>
                    <Icon size={17} strokeWidth={2} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="mt-0.5 block truncate text-xs text-text-muted">{description}</span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-text-faint" aria-hidden />
                </>
              );

              if (label === "Trade" && onTrade && onOpenTrade) {
                return (
                  <button
                    key={label}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => {
                      setWorkspaceMenuOpen(false);
                      window.setTimeout(onOpenTrade, 200);
                    }}
                    className={cn(className, "w-full text-left")}
                  >
                    {content}
                  </button>
                );
              }

              return (
                <Link
                  key={label}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setWorkspaceMenuOpen(false)}
                  className={className}
                >
                  {content}
                </Link>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>
      <MobileOverviewSheet
        open={overviewOpen}
        onOpenChange={setOverviewOpen}
        pathname={pathname}
        marginWarningPercent={marginWarningPercent}
        marketDataMode={marketDataMode}
        onOpenInstrumentSwitcher={onOpenInstrumentSwitcher}
      />
    </>
  );
}

/** Phone bottom navigation (<md): Markets, Trade Hub, and Overview. The
 *  centralized workspace picker contains Account, Trade, Spot, and ETFs. */
export function MobileTabBar({
  marginWarningPercent = 125,
  marketDataMode,
  onOpenInstrumentSwitcher,
  onOpenTrade,
}: {
  marginWarningPercent?: number;
  marketDataMode?: string;
  onOpenInstrumentSwitcher?: () => void;
  onOpenTrade?: () => void;
} = {}) {
  return (
    <Suspense fallback={null}>
      <MobileTabBarInner
        marginWarningPercent={marginWarningPercent}
        marketDataMode={marketDataMode}
        onOpenInstrumentSwitcher={onOpenInstrumentSwitcher}
        onOpenTrade={onOpenTrade}
      />
    </Suspense>
  );
}
