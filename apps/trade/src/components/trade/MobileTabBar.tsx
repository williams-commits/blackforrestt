"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftRight, BriefcaseBusiness, CandlestickChart, LayoutDashboard, User } from "lucide-react";
import { useForexStore } from "@/lib/store";
import { cn } from "@/lib/utils";

const LAST_SYMBOL_KEY = "blckforest:last-symbol";
/** Set by the center Trade action off-terminal: the terminal opens the order
 *  sheet on mount so one tap anywhere reaches the ticket. */
const OPEN_ORDER_KEY = "blckforest:open-order";
const OPEN_OVERVIEW_KEY = "blckforest:open-overview";
/** Dashboard listens for this to raise the order sheet while on the chart. */
export const OPEN_ORDER_EVENT = "blckforest:open-order";
export const OPEN_OVERVIEW_EVENT = "blckforest:open-overview";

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

/** Consume the navigate-and-open flag (terminal mount effect). */
export function consumeOpenOrderFlag(): boolean {
  try {
    const flag = sessionStorage.getItem(OPEN_ORDER_KEY) === "1";
    if (flag) sessionStorage.removeItem(OPEN_ORDER_KEY);
    return flag;
  } catch {
    return false;
  }
}

/** Consume the navigate-and-open flag when the terminal mounts from another tab. */
export function consumeOpenOverviewFlag(): boolean {
  try {
    const flag = sessionStorage.getItem(OPEN_OVERVIEW_KEY) === "1";
    if (flag) sessionStorage.removeItem(OPEN_OVERVIEW_KEY);
    return flag;
  } catch {
    return false;
  }
}

function MobileTabBarInner() {
  const pathname = usePathname();
  const router = useRouter();
  const liveSymbol = useForexStore((s) => s.symbol);

  // The remembered symbol lives in sessionStorage — reading it during the
  // first render would diverge from SSR (null) and fail hydration. Load it
  // after mount; the label settles one tick later.
  const [storedSymbol, setStoredSymbol] = useState<string | null>(null);
  useEffect(() => {
    setStoredSymbol(readLastSymbol());
  }, []);
  const symbol = liveSymbol ?? storedSymbol;
  const tradeHref = symbol ? `/trade/${encodeURIComponent(symbol)}` : "/trade";
  const onTrade = pathname.startsWith("/trade/");
  const onAccount = pathname === "/account";
  const onEtfs = pathname.startsWith("/etfs");

  /** Center action — same job as the web FAB: raise the order ticket. On the
   *  chart it opens the sheet in place; anywhere else it routes to the last
   *  instrument and the terminal opens the ticket on arrival. */
  const openTrade = () => {
    if (onTrade) {
      window.dispatchEvent(new CustomEvent(OPEN_ORDER_EVENT));
      return;
    }
    try {
      sessionStorage.setItem(OPEN_ORDER_KEY, "1");
    } catch {
      /* storage unavailable — arrival opens normally */
    }
    router.push(tradeHref);
  };

  const openOverview = () => {
    if (onTrade) {
      window.dispatchEvent(new CustomEvent(OPEN_OVERVIEW_EVENT));
      return;
    }
    try {
      sessionStorage.setItem(OPEN_OVERVIEW_KEY, "1");
    } catch {
      /* storage unavailable — navigation still opens the terminal */
    }
    router.push(tradeHref);
  };

  const navItems = [
    { href: "/markets", label: "Markets", Icon: CandlestickChart, active: pathname === "/markets" },
    { href: "/spot", label: "Spot", Icon: CandlestickChart, active: pathname === "/spot" },
    { href: "/etfs", label: "ETFs", Icon: BriefcaseBusiness, active: onEtfs },
    { href: "/account", label: "Account", Icon: User, active: onAccount },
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
    <nav
      aria-label="Primary"
      className="fixed inset-x-2 bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] z-40 rounded-3xl border border-border bg-canvas shadow-panel md:hidden"
    >
      <ul className="grid grid-cols-6">
        {navLink(navItems[0])}
        {/* Center Trade action — the in-flow middle button. Same job
            and brand styling as the web FAB (brand fill + arrow glyph), sized
            and aligned with the nav items around it. */}
        <li className={onTrade ? "p-0.5" : "px-1"}>
          <button
            type="button"
            onClick={openTrade}
            aria-label={onTrade ? "Open order ticket" : `Trade ${symbol ?? "instruments"}`}
            aria-haspopup="dialog"
            className={cn(
              "flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium transition-all duration-150 active:scale-95 focus-visible:outline-2 focus-visible:outline-brand",
              onTrade ? "bg-brand-soft text-brand" : "text-text-muted hover:text-text",
            )}
          >
            <ArrowLeftRight size={13} strokeWidth={2} aria-hidden />
            Trade
          </button>
        </li>
        <li className="px-1">
          <button
            type="button"
            onClick={openOverview}
            aria-label="Open market and account overview"
            aria-haspopup="dialog"
            className="flex min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-3xl px-1 text-(length:--term-text-2xs) font-medium text-text-muted transition-all duration-150 hover:text-text active:scale-95 focus-visible:outline-2 focus-visible:outline-brand"
          >
            <LayoutDashboard size={13} strokeWidth={2} aria-hidden />
            Overview
          </button>
        </li>
        {navLink(navItems[1])}
        {navLink(navItems[2])}
        {navLink(navItems[3])}
      </ul>
    </nav>
  );
}

/** Phone bottom navigation (<md): Markets, Trade, Overview, Spot, ETFs, Account. Overview
 *  opens in place on the terminal and routes there from other mobile surfaces. */
export function MobileTabBar() {
  return (
    <Suspense fallback={null}>
      <MobileTabBarInner />
    </Suspense>
  );
}
