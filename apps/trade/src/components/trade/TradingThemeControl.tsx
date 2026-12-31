"use client";

import { useEffect, useRef, useState } from "react";
import { Check, SlidersHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/lib/toast";

export type TradingTheme = "current" | "modern";

const STORAGE_KEY = "blckforest-trading-theme";
const DEFAULT_THEME: TradingTheme = "modern";

function validTheme(value: unknown): TradingTheme | null {
  return value === "current" || value === "modern" ? value : null;
}

function applyTheme(theme: TradingTheme): void {
  document.documentElement.dataset.tradingTheme = theme;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // The server preference still applies; storage may be blocked.
  }
}

async function readResponse(response: Response): Promise<{ theme?: TradingTheme | null; error?: string }> {
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) return {};
  try {
    return await response.json() as { theme?: TradingTheme | null; error?: string };
  } catch {
    return {};
  }
}

export function TradingThemeControl() {
  const [theme, setTheme] = useState<TradingTheme>(DEFAULT_THEME);
  const preferenceSeqRef = useRef(0);

  useEffect(() => {
    let localTheme = DEFAULT_THEME;
    try {
      localTheme = validTheme(window.localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_THEME;
    } catch {
      localTheme = DEFAULT_THEME;
    }
    setTheme(localTheme);

    void (async () => {
      const seq = preferenceSeqRef.current;
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 3_000);
      try {
        const response = await fetch("/api/preferences/trading-theme", {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await readResponse(response);
        if (!response.ok) throw new Error(data.error ?? "Unable to load the trading theme.");
        if (preferenceSeqRef.current !== seq) return;
        const serverTheme = validTheme(data.theme);
        if (serverTheme) {
          if (preferenceSeqRef.current !== seq) return;
          setTheme(serverTheme);
          applyTheme(serverTheme);
        } else {
          const save = await fetch("/api/preferences/trading-theme", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ theme: localTheme }),
          });
          const saved = await readResponse(save);
          if (!save.ok) throw new Error(saved.error ?? "Unable to save the default trading theme.");
          setTheme(localTheme);
          applyTheme(localTheme);
        }
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") {
          applyTheme(localTheme);
          return;
        }
        applyTheme(localTheme);
        toast.error("Trading theme preference failed", cause instanceof Error ? cause.message : "Unable to load the trading theme.");
      } finally {
        window.clearTimeout(timeout);
      }
    })();
  }, []);

  async function select(next: TradingTheme): Promise<void> {
    preferenceSeqRef.current += 1;
    setTheme(next);
    applyTheme(next);
    try {
      const response = await fetch("/api/preferences/trading-theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: next }),
      });
      const data = await readResponse(response);
      if (!response.ok) throw new Error(data.error ?? "Unable to save the trading theme.");
    } catch (cause) {
      toast.error("Trading theme preference failed", cause instanceof Error ? cause.message : "Unable to save the trading theme.");
    }
  }

  const label = theme === "modern" ? "Modern" : "Classic";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Trading theme: ${label}`}
          className="flex h-9 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-text-muted transition-colors hover:bg-panel-2 hover:text-text disabled:opacity-60"
        >
          <SlidersHorizontal size={14} strokeWidth={2} aria-hidden />
          <span className="hidden sm:inline">{label}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>Trading theme</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => void select("current")} className="gap-2">
          <span className="flex-1">Classic</span>
          {theme === "current" && <Check size={14} strokeWidth={2} aria-hidden />}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void select("modern")} className="gap-2">
          <span className="flex-1">Pro</span>
          {theme === "modern" && <Check size={14} strokeWidth={2} aria-hidden />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
