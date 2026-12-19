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
}: {
  marginWarningPercent: number;
  marketDataMode?: string;
  onOpenInstrumentSwitcher?: () => void;
}) {
  const pathname = usePathname();
  const liveSymbol = useForexStore((s) => s.symbol);

  // The remembered symbol lives in sessionStorage — reading it during the
  // first render would diverge from SSR (null) and fail hydration. Load it
  // after mount; the label settles one tick later.
  const [storedSymbol, setStoredSymbol] = useState<string | null>(null);
  const [tradeMenuOpen, setTradeMenuOpen] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(false);
  useEffect(() => {
    setStoredSymbol(readLastSymbol());
  }, []);
  const symbol = liveSymbol ?? storedSymbol;
  const tradeHref = symbol ? `/trade/${encodeURIComponent(symbol)}` : "/trade";
  const onTrade = pathname === "/trade" || pathname.startsWith("/trade/");
  const onSpot = pathname.startsWith("/spot");
  const onAccount = pathname === "/account";
  const onEtfs = pathname.startsWith("/etfs");
  const tradeSectionActive = onTrade || onSpot || onEtfs;

  const navItems = [
    { href: "/markets", label: "Markets", Icon: CandlestickChart, active: pathname === "/markets" },
    { href: "/account", label: "Account", Icon: User, active: onAccount },
  ];

  const tradeDestinations = [
    { href: tradeHref, label: "Trade", description: "Live markets, charts, and orders", Icon: ArrowLeftRight, active: onTrade },
    { href: "/spot", label: "Spot", description: "Buy and manage spot assets", Icon: Coins, active: onSpot },
    { href: "/etfs", label: "ETFs", description: "Browse managed ETF investments", Icon: BriefcaseBusiness, active: onEtfs },
  ];

  const navLink = (item: { href: string; label: string; Icon: typeof User; active: boolean }) => (
    <li key={item.label}>
      <Link
        href={item.href}
        aria-current={item.active ? "page" : undefined}
        className={cn(
          "mx-1 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-brand",
          item.active ? "bg-brand-soft text-brand m-0.5" : "text-text-muted hover:text-text",
        )}
      >
        <item.Icon size={13} strokeWidth={2} aria-hidden />
        {item.label}
      </Link>
    </li>
  );

  return (
    <>
      <nav
        aria-label="Primary"
        className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-40 rounded-3xl border border-border bg-canvas shadow-panel md:hidden"
      >
        <ul className="grid grid-cols-4">
          {navLink(navItems[0])}
          <li className={tradeSectionActive ? "p-0.5" : "px-1"}>
            <button
              type="button"
              onClick={() => setTradeMenuOpen(true)}
              aria-label="Open Trade navigation"
              aria-haspopup="dialog"
              aria-expanded={tradeMenuOpen}
              className={cn(
                "flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-brand",
                tradeSectionActive ? "bg-brand-soft text-brand" : "text-text-muted hover:text-text",
              )}
            >
              <ArrowLeftRight size={13} strokeWidth={2} aria-hidden />
              Trade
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
          {navLink(navItems[1])}
        </ul>
      </nav>

      <Sheet open={tradeMenuOpen} onOpenChange={setTradeMenuOpen}>
        <SheetContent
          side="bottom"
          className="terminal-ui max-h-[85dvh] gap-0 rounded-t-2xl border-t border-border-soft p-0 md:hidden"
        >
          <SheetHeader className="shrink-0 border-b border-border-soft px-4 py-3">
            <SheetTitle>Trade</SheetTitle>
            <SheetDescription>Choose a trading workspace.</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-col gap-2 overflow-y-auto p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
            {tradeDestinations.map(({ href, label, description, Icon, active }) => (
              <Link
                key={label}
                href={href}
                aria-current={active ? "page" : undefined}
                onClick={() => setTradeMenuOpen(false)}
                className={cn(
                  "flex min-h-16 items-center gap-3 rounded-xl px-3 py-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand",
                  active ? "bg-brand-soft text-brand" : "bg-panel-2/55 text-text hover:bg-panel-2",
                )}
              >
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
              </Link>
            ))}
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

/** Phone bottom navigation (<md): Markets, Trade, Overview, Account. Trade opens
 *  a workspace picker for Trade, Spot, and ETFs; Overview opens its sheet in place. */
export function MobileTabBar({
  marginWarningPercent = 125,
  marketDataMode,
  onOpenInstrumentSwitcher,
}: {
  marginWarningPercent?: number;
  marketDataMode?: string;
  onOpenInstrumentSwitcher?: () => void;
} = {}) {
  return (
    <Suspense fallback={null}>
      <MobileTabBarInner
        marginWarningPercent={marginWarningPercent}
        marketDataMode={marketDataMode}
        onOpenInstrumentSwitcher={onOpenInstrumentSwitcher}
      />
    </Suspense>
  );
}
