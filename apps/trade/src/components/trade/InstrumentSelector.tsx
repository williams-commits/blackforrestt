"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Star } from "lucide-react";
import { useForexStore } from "@/lib/store";
import { fmtPrice, fmtPct } from "@/lib/format";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import type { InstrumentCategory, InstrumentView } from "@/lib/types";
import { Input } from "@/components/ui/Input";
import { formatNextMarketOpen } from "@/lib/marketHours";
import { hasUsableMarketPrice, isMarketDataUnavailable } from "@/lib/marketFreshness";
import { useTranslations } from "next-intl";

interface Props {
  /** In-place selection (terminal): switch instrument without navigation. */
  onSelect?: (symbol: string) => void;
  activeSymbol: string;
  /** Restrict the global market rail to a caller-provided instrument set. */
  allowedSymbols?: readonly string[];
  heading?: string;
  emptyMessage?: React.ReactNode;
  searchInputId?: string;
  idPrefix?: string;
  /** Optional control rendered at the right of the header strip (the rail's
   *  collapse toggle in the desktop workstation). */
  headerAction?: React.ReactNode;
}

const CATEGORY_ORDER: InstrumentCategory[] = ["FOREX", "COMMODITY", "INDEX", "CRYPTO", "STOCK"];
const CATEGORY_TRANSLATION_KEY = {
  FOREX: "isForex",
  COMMODITY: "isCommodity",
  INDEX: "isIndex",
  CRYPTO: "isCrypto",
  STOCK: "isStock",
} as const satisfies Record<InstrumentCategory, string>;
const FAVORITES_KEY = "blckforest:watchlist-favorites";
const FAVORITES_CHANGED_EVENT = "blckforest:watchlist-favorites-changed";

function readFavorites(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(FAVORITES_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((symbol): symbol is string => typeof symbol === "string") : [];
  } catch {
    return [];
  }
}

/** Left rail: searchable, category-grouped watchlist of the live instrument
 *  list (store — hydrated from the server list, refreshed by the socket).
 *  Rows can be starred into a pinned Favorites group (persisted locally). */
export function InstrumentSelector({
  activeSymbol,
  onSelect,
  allowedSymbols,
  heading,
  emptyMessage,
  searchInputId = "watchlist-search",
  idPrefix = "market",
  headerAction,
}: Props) {
  const router = useRouter();
  const t = useTranslations("trade");
  const instruments = useForexStore((s) => s.instruments);
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [collapsedCategories, setCollapsedCategories] = useState<Set<InstrumentCategory>>(() => new Set());
  const allowedSymbolSet = useMemo(
    () => allowedSymbols ? new Set(allowedSymbols) : null,
    [allowedSymbols],
  );
  const visibleInstruments = useMemo(
    () => allowedSymbolSet
      ? instruments.filter((instrument) => allowedSymbolSet.has(instrument.symbol))
      : instruments,
    [allowedSymbolSet, instruments],
  );

  // The rail and the instrument-switcher each render this selector. Keep them
  // in sync in the same tab as well as across tabs.
  useEffect(() => {
    const syncFavorites = () => setFavorites(readFavorites());
    syncFavorites();
    window.addEventListener(FAVORITES_CHANGED_EVENT, syncFavorites);
    window.addEventListener("storage", syncFavorites);
    return () => {
      window.removeEventListener(FAVORITES_CHANGED_EVENT, syncFavorites);
      window.removeEventListener("storage", syncFavorites);
    };
  }, []);

  const toggleFavorite = (symbol: string) => {
    const next = favorites.includes(symbol)
      ? favorites.filter((item) => item !== symbol)
      : [...favorites, symbol];
    setFavorites(next);
    try {
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    } catch { /* storage unavailable — this session only */ }
    window.dispatchEvent(new Event(FAVORITES_CHANGED_EVENT));
  };

  const toggleCategory = (category: InstrumentCategory) => {
    setCollapsedCategories((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return visibleInstruments.filter((i) =>
      q ? i.symbol.includes(q) || i.name.toUpperCase().includes(q) : true,
    );
  }, [query, visibleInstruments]);

  const grouped = useMemo(() => {
    const map = new Map<InstrumentCategory, InstrumentView[]>();
    for (const cat of CATEGORY_ORDER) map.set(cat, []);
    for (const i of filtered) {
      const arr = map.get(i.category);
      if (arr) arr.push(i);
    }
    return map;
  }, [filtered]);

  const favoriteRows = useMemo(
    () => favorites.map((symbol) => visibleInstruments.find((i) => i.symbol === symbol)).filter((i): i is InstrumentView => Boolean(i)),
    [favorites, visibleInstruments],
  );

  const total = visibleInstruments.length;
  const noSearchMatches =
    query.trim() !== "" && CATEGORY_ORDER.every((cat) => (grouped.get(cat) ?? []).length === 0) && favoriteRows.length === 0;

  const row = (i: InstrumentView) => {
    const hasPrice = hasUsableMarketPrice(i.marketData);
    const unavailable = isMarketDataUnavailable(i.marketData.data_status);
    const changePct = i.changePct ?? i.marketData.change_pct;
    const hasChange = hasPrice && changePct != null;
    const up = hasChange && changePct >= 0;
    const active = i.symbol === activeSymbol;
    const isFavorite = favorites.includes(i.symbol);
    const nextOpenLabel = formatNextMarketOpen(i.marketHours);
    const marketDataLabel = {
      FRESH: null,
      DELAYED: null,
      STALE: null,
      UNAVAILABLE: "Unavailable",
      MARKET_CLOSED: "Market closed",
      UNKNOWN: null,
      SIMULATED: null,
    }[i.marketData.data_status];
    const marketStatusTitle = marketDataLabel == null
      ? undefined
      : i.marketData.data_status === "MARKET_CLOSED"
        ? nextOpenLabel
          ? `Market closed · opens ${nextOpenLabel}`
          : "Market closed · next opening time unavailable"
        : i.marketData.data_status === "UNAVAILABLE"
          ? "Market data unavailable"
          : `${marketDataLabel} market data`;
    return (
      <div key={i.symbol} className="group/row">
        <div
          className={`w-full flex items-center justify-between gap-1.5 pl-1.5 pr-1 py-2 text-left transition-colors ${
            unavailable ? "cursor-not-allowed opacity-60" : "hover:bg-panel-2"
          } ${active ? "bg-brand-soft" : ""
          }`}
        >
          <button
            type="button"
            disabled={unavailable}
            title={unavailable ? "Market data unavailable" : undefined}
            onClick={() => (onSelect ? onSelect(i.symbol) : router.push(`/trade/${i.symbol}`))}
            aria-current={active ? "true" : undefined}
            className="flex min-w-0 flex-1 items-center justify-between gap-1.5 text-left disabled:cursor-not-allowed"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <InstrumentIcon symbol={i.symbol} size={16} />
              <div className="min-w-0">
                <div className={`text-(length:--term-text-xs) truncate leading-tight ${active ? "font-bold text-brand" : "font-semibold"}`}>
                  {i.symbol}
                </div>
                <div className="text-(length:--term-text-2xs) text-text-faint truncate leading-tight">
                  {i.name}
                </div>
                {marketDataLabel != null && (
                  <div
                    title={marketStatusTitle}
                    className="truncate text-(length:--term-text-2xs) font-medium leading-tight text-text-faint"
                  >
                    {marketDataLabel}
                  </div>
                )}
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end leading-tight">
              <span className="text-(length:--term-text-xs) font-medium tnum">
                {fmtPrice(hasPrice ? i.mid : null, i.digits)}
              </span>
              <span className={`text-(length:--term-text-2xs) tnum font-medium ${hasChange ? (up ? "text-up" : "text-down") : "text-text-faint"}`}>
                {hasChange ? fmtPct(changePct) : "—"}
              </span>
            </div>
          </button>
          <button
            type="button"
            onClick={() => toggleFavorite(i.symbol)}
            aria-label={isFavorite ? `Remove ${i.symbol} from favorites` : `Add ${i.symbol} to favorites`}
            aria-pressed={isFavorite}
            className={`shrink-0 rounded p-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-brand ${
              isFavorite ? "text-brand" : "text-text-faint opacity-60 hover:opacity-100 hover:text-text"
            }`}
          >
            <Star size={13} strokeWidth={2} fill={isFavorite ? "currentColor" : "none"} aria-hidden />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel">
      {/* Header strip: list title + count + the rail's collapse control. */}
      <div className="flex h-8 shrink-0 items-center gap-1.5 bg-panel-2 px-2">
        <span className="text-(length:--term-text-2xs) font-semibold uppercase tracking-wide text-text-faint">
          {heading ?? t("amMarkets")}
        </span>
        <span className="text-(length:--term-text-2xs) tnum text-text-faint">{total}</span>
        {headerAction && <span className="ml-auto flex items-center">{headerAction}</span>}
      </div>

      <div className="px-1.5 pt-1.5 pb-1">
        <div className="relative">
          <svg className="absolute left-2 top-1/2 -translate-y-1/2 text-text-faint" width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
            <path d="m21 21-4.3-4.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <label htmlFor={searchInputId} className="sr-only">{t("amSearchSr")}</label>
          <Input
            id={searchInputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("amSearchPh")}
            className="h-7 pl-6 pr-2 text-(length:--term-text-xs) placeholder:text-text-faint"
          />
        </div>
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {favoriteRows.length > 0 && (
          <li>
            <div className="sticky top-0 z-10 bg-panel-2/60 px-1.5 py-0.5 text-(length:--term-text-2xs) font-semibold uppercase tracking-wide text-text-faint">
              {t("amFavorites")}
            </div>
            {favoriteRows.filter((i) => !query.trim() || filtered.includes(i)).map((i) => row(i))}
          </li>
        )}
        {CATEGORY_ORDER.map((cat) => {
          const items = grouped.get(cat) ?? [];
          if (items.length === 0) return null;
          const collapsed = collapsedCategories.has(cat) && query.trim() === "";
          const categoryId = `${idPrefix}-category-${cat.toLowerCase()}`;
          return (
            <li key={cat}>
              <button
                type="button"
                aria-expanded={!collapsed}
                aria-controls={categoryId}
                onClick={() => toggleCategory(cat)}
                className="sticky top-0 z-10 flex w-full items-center gap-1 bg-panel-2/60 px-1.5 py-1 text-left text-(length:--term-text-2xs) font-semibold uppercase tracking-wide text-text-faint transition-colors hover:bg-panel-2 hover:text-text-muted focus-visible:outline-2 focus-visible:outline-brand"
              >
                <ChevronDown
                  size={12}
                  aria-hidden
                  className={`shrink-0 transition-transform ${collapsed ? "-rotate-90" : ""}`}
                />
                <span>                {t(CATEGORY_TRANSLATION_KEY[cat])}</span>
                <span className="ml-auto tabular-nums">{items.length}</span>
              </button>
              <div id={categoryId} className={collapsed ? "hidden" : undefined}>
                {items.map((i) => row(i))}
              </div>
            </li>
          );
        })}
        {visibleInstruments.length === 0 && (
          <li className="px-3 py-6 text-center text-text-faint text-xs" role="status">
            {emptyMessage ?? t("isEmpty")}
          </li>
        )}
        {noSearchMatches && (
          <li className="px-3 py-6 text-center text-text-faint text-xs">{t("amNoMatch")}</li>
        )}
      </ul>
    </div>
  );
}
