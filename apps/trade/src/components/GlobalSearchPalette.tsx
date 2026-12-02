"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Search } from "lucide-react";
import { SimpleDialog as Dialog } from "@/components/ui/Dialog";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { useForexStore } from "@/lib/store";
import type { InstrumentCategory, MarketDataStatus } from "@/lib/types";
import { Input } from "@/components/ui/Input";
import { cn } from "@/lib/utils";

interface PaletteInstrument {
  symbol: string;
  name: string;
  category: InstrumentCategory;
  marketDataStatus: MarketDataStatus;
}

const CATEGORY_ORDER: InstrumentCategory[] = ["FOREX", "COMMODITY", "INDEX", "CRYPTO", "STOCK"];
const CATEGORY_LABEL: Record<InstrumentCategory, string> = {
  FOREX: "Forex",
  COMMODITY: "Commodities",
  INDEX: "Indices",
  CRYPTO: "Crypto",
  STOCK: "Stocks",
};

/** Open the global search palette from any surface (same event-bus pattern
 *  as the CRM palette — no provider, no prop drilling). */
export function openTradeSearch() {
  window.dispatchEvent(new CustomEvent("trade:open-search"));
}

function nextSelectableIndex(
  currentIndex: number,
  direction: -1 | 1,
  instruments: PaletteInstrument[],
): number {
  if (instruments.length === 0) return -1;
  const start = currentIndex < 0 ? (direction === 1 ? -1 : 0) : currentIndex;
  for (let step = 1; step <= instruments.length; step += 1) {
    const index = ((start + direction * step) % instruments.length + instruments.length) % instruments.length;
    if (instruments[index].marketDataStatus !== "UNAVAILABLE") return index;
  }
  return -1;
}

/**
 * Global search palette: ⌘K / "/" opens a symbol-search dialog from anywhere
 * in the app (terminal, account portal, admin) and jumps straight to the
 * instrument in the terminal. Data prefers the live store (terminal pages,
 * filled by the WS snapshot); it refreshes the catalog while open so disabled
 * assets become selectable again as soon as the quote recovers.
 */
export function GlobalSearchPalette() {
  const router = useRouter();
  const { status } = useSession();
  const storeInstruments = useForexStore((s) => s.instruments);
  const [catalog, setCatalog] = useState<PaletteInstrument[] | null>(null);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const instruments = useMemo(
    () => catalog ?? storeInstruments.map((instrument) => ({
      symbol: instrument.symbol,
      name: instrument.name,
      category: instrument.category,
      marketDataStatus: instrument.marketData.data_status,
    })),
    [catalog, storeInstruments],
  );

  // Refresh while the palette is open so availability changes take effect without reopening it.
  useEffect(() => {
    if (!open) return;
    let active = true;
    let inFlight = false;
    let failureLogged = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch("/api/instruments", { cache: "no-store" });
        if (!response.ok) throw new Error(`/api/instruments returned HTTP ${response.status}`);
        const body = (await response.json()) as { data?: PaletteInstrument[] };
        if (!Array.isArray(body.data)) throw new Error("Market catalog response has no instrument list.");
        if (!active) return;
        setCatalog(body.data);
        setCatalogLoaded(true);
        setCatalogError(false);
        failureLogged = false;
      } catch (error) {
        if (!active) return;
        setCatalogError(true);
        if (!failureLogged) {
          console.error("Could not refresh market availability for trade search.", error);
          failureLogged = true;
        }
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open]);

  useEffect(() => {
    if (status !== "authenticated") return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "") ||
        target?.isContentEditable === true;
      // ⌘K/Ctrl+K works everywhere; "/" only outside text entry (the
      // terminal's order tickets must receive the character untouched).
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      } else if (event.key === "/" && !typing) {
        event.preventDefault();
        setOpen(true);
      }
    }
    function onOpen() {
      setOpen(true);
    }
    document.addEventListener("keydown", onKey);
    window.addEventListener("trade:open-search", onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("trade:open-search", onOpen);
    };
  }, [status]);

  const flat = useMemo(() => {
    const q = query.trim().toUpperCase();
    const filtered = q
      ? instruments.filter((i) => i.symbol.includes(q) || i.name.toUpperCase().includes(q))
      : instruments;
    return filtered.slice(0, 40);
  }, [instruments, query]);

  const grouped = useMemo(() => {
    const map = new Map<InstrumentCategory, PaletteInstrument[]>();
    for (const cat of CATEGORY_ORDER) map.set(cat, []);
    for (const instrument of flat) {
      const arr = map.get(instrument.category);
      if (arr) arr.push(instrument);
    }
    return [...map.entries()].filter(([, list]) => list.length > 0);
  }, [flat]);

  useEffect(() => {
    if (
      activeIndex >= 0 &&
      flat[activeIndex] &&
      flat[activeIndex].marketDataStatus !== "UNAVAILABLE"
    ) return;
    setActiveIndex(flat.findIndex((instrument) => instrument.marketDataStatus !== "UNAVAILABLE"));
  }, [activeIndex, flat]);

  function go(symbol: string) {
    if (instruments.find((instrument) => instrument.symbol === symbol)?.marketDataStatus === "UNAVAILABLE") return;
    setOpen(false);
    setQuery("");
    router.push(`/trade/${symbol}`);
  }

  if (status !== "authenticated") return null;

  return (
    <Dialog
      open={open}
      onClose={() => setOpen(false)}
      icon={<Search size={14} />}
      title="Search"
      description="Jump to an instrument — ⌘K from anywhere"
      className="max-h-[85dvh] gap-0 p-0 sm:max-w-md"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="shrink-0 border-b p-2">
          <div className="relative">
            <Search
              size={13}
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-faint"
            />
            <Input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(-1);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActiveIndex((i) => nextSelectableIndex(i, 1, flat));
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActiveIndex((i) => nextSelectableIndex(i, -1, flat));
                } else if (event.key === "Enter") {
                  const hit = flat[activeIndex];
                  if (hit) {
                    event.preventDefault();
                    go(hit.symbol);
                  }
                }
              }}
              placeholder="Search symbol or name…"
              aria-label="Search instruments"
              // Radix focuses the dialog container; steal focus into the
              // field so typing works immediately.
              autoFocus
              className="pl-8 pr-3 transition placeholder:text-text-faint focus:ring-2 focus:ring-brand/25"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1" role="listbox" aria-label="Instruments">
          {instruments.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-text-muted">
              {catalogError
                ? "Market availability could not be loaded."
                : catalogLoaded
                  ? "No markets are currently available."
                  : "Loading instruments…"}
            </p>
          ) : flat.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-text-muted">No instruments match “{query.trim()}”.</p>
          ) : (
            grouped.map(([category, list]) => (
              <div key={category}>
                <p className="px-3 pb-0.5 pt-2 text-(length:--term-text-2xs) font-semibold uppercase tracking-wider text-text-faint">
                  {CATEGORY_LABEL[category]}
                </p>
                {list.map((instrument) => {
                  const index = flat.indexOf(instrument);
                  const active = index === activeIndex;
                  const unavailable = instrument.marketDataStatus === "UNAVAILABLE";
                  return (
                    <button
                      key={instrument.symbol}
                      type="button"
                      disabled={unavailable}
                      title={unavailable ? "Market data unavailable" : undefined}
                      role="option"
                      aria-selected={active && !unavailable}
                      onMouseEnter={() => {
                        if (!unavailable) setActiveIndex(index);
                      }}
                      onClick={() => go(instrument.symbol)}
                      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                        active ? "bg-panel-2" : "hover:bg-panel-2/60"
                      } ${unavailable ? "cursor-not-allowed opacity-50 hover:bg-transparent" : ""
                      }`}
                    >
                      <InstrumentIcon symbol={instrument.symbol} size={18} className="shrink-0" />
                      <span className="shrink-0 text-xs font-semibold text-text tnum">{instrument.symbol}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-text-muted">{instrument.name}</span>
                      <span className="shrink-0 text-(length:--term-text-2xs) text-text-faint">
                        {unavailable ? "Unavailable" : CATEGORY_LABEL[instrument.category]}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <p className="shrink-0 border-t text-(length:--term-text-2xs) text-text-faint p-1.5">
          {catalogError && instruments.length > 0
            ? "Market availability refresh failed · showing last known data"
            : "↑↓ to navigate · Enter to open · Esc to close"}
        </p>
      </div>
    </Dialog>
  );
}

/** Icon trigger for headers (account portal banner, terminal account bar). */
export function TradeSearchButton({
  className = "",
  size = "sm",
}: {
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      onClick={openTradeSearch}
      aria-label="Search instruments"
      className={cn(
        "flex shrink-0 items-center justify-center text-text-muted transition-colors hover:bg-panel-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40",
        size === "md" ? "size-10 rounded-lg" : "size-8 rounded-md",
        className,
      )}
    >
      <Search size={15} />
    </button>
  );
}
