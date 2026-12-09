"use client";

import { Ellipsis } from "lucide-react";
import { useForexStore } from "@/lib/store";
import { fmtNum, getFormatLocale } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function AccountMetrics({
  marginWarningPercent = 125,
  layout = "footer",
}: {
  marginWarningPercent?: number;
  layout?: "footer" | "panel";
}) {
  const account = useForexStore((s) => s.account);
  const positions = useForexStore((s) => s.positions);
  const floating = positions.reduce((total, position) => total + position.netProfit, 0);
  const floatingUp = floating >= 0;
  const marginTight = account?.marginLevel != null &&
    account.marginLevel > 0 &&
    account.marginLevel < marginWarningPercent;

  return (
    <section aria-label="Account overview" className={cn("min-w-0", layout === "footer" && "w-full max-w-2xl")}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h2 className="text-[9px] font-semibold uppercase tracking-[0.14em] text-text-faint">Account</h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Show more account metrics"
              title="More account metrics"
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-panel-2 text-text-muted transition-colors hover:bg-panel-3 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
            >
              <Ellipsis size={17} strokeWidth={2} aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-72 p-3 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <DropdownMenuLabel className="px-0 py-0 text-(length:--term-text-2xs) uppercase tracking-wide text-text-faint">
                  Account details
                </DropdownMenuLabel>
                <p className="mt-1 text-sm font-semibold text-text">Additional metrics</p>
              </div>
              <span className="rounded-md bg-panel px-2 py-1 text-(length:--term-text-2xs) font-semibold tabular-nums text-text-muted">
                #{account?.accountNo ?? "—"}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Metric label="FREE" value={fmtUsd(account?.free)} className="rounded-lg bg-panel px-2.5 py-2" />
              <Metric
                label="MARGIN"
                value={fmtUsd(account?.margin)}
                valueClass={marginTight ? "text-down" : ""}
                className="rounded-lg bg-panel px-2.5 py-2"
              />
              <Metric
                label="MARGIN LEVEL"
                value={account?.marginLevel != null ? `${fmtNum(account.marginLevel, 2)}%` : "—"}
                valueClass={account?.marginLevel == null ? "text-text-faint" : marginTight ? "text-down" : ""}
                className="rounded-lg bg-panel px-2.5 py-2"
              />
              <Metric
                label="CREDIT"
                value={fmtUsd(account?.credit)}
                title="Outstanding repayable advance, already included in balance."
                className="rounded-lg bg-panel px-2.5 py-2"
              />
            </div>
            <p className="mt-3 text-(length:--term-text-2xs) leading-relaxed text-text-muted">
              Balance, equity and P/L remain visible for quick decisions.
            </p>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        <Metric
          label="BALANCE"
          value={fmtUsd(account?.balance)}
          className="glass-stat-surface min-w-0 rounded-lg bg-panel-2 px-2.5 py-2"
        />
        <Metric
          label="EQUITY"
          value={fmtUsd(account?.equity)}
          className="glass-stat-surface min-w-0 rounded-lg bg-panel-2 px-2.5 py-2"
        />
        <Metric
          label="P/L"
          value={`${floating >= 0 ? "+" : ""}${fmtNum(floating, 2)}`}
          valueClass={floatingUp ? "text-up" : "text-down"}
          className="glass-stat-surface min-w-0 rounded-lg bg-panel-2 px-2.5 py-2"
          title="Open-position net P/L includes commission and swap. Equity uses gross unrealized P/L because opening commission is already debited from balance."
        />
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  title,
  valueClass = "",
  className = "",
}: {
  label: string;
  value: string;
  title?: string;
  valueClass?: string;
  className?: string;
}) {
  return (
    <div title={title} className={cn("flex min-w-0 flex-col justify-center gap-0 leading-tight", className)}>
      <span className="mb-0.5 text-[9px] font-medium uppercase leading-none tracking-wide text-text-faint">{label}</span>
      <span className={cn("truncate text-xs font-semibold leading-none tabular-nums sm:text-sm", valueClass)}>{value}</span>
    </div>
  );
}

function fmtUsd(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return "—";
  return v.toLocaleString(getFormatLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
