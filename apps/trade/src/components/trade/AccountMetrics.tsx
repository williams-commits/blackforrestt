"use client";

import { Ellipsis } from "lucide-react";
import { useForexStore } from "@/lib/store";
import { fmtNum, getFormatLocale } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("trade");
  const account = useForexStore((s) => s.account);
  const positions = useForexStore((s) => s.positions);
  const floating = positions.reduce((total, position) => total + position.netProfit, 0);
  const floatingUp = floating >= 0;
  const marginTight = account?.marginLevel != null &&
    account.marginLevel > 0 &&
    account.marginLevel < marginWarningPercent;

  const additionalMetrics = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t("amMoreMetricsAria")}
          title={t("amMoreMetricsTitle")}
          className="flex size-8 shrink-0 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-panel-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
        >
          <Ellipsis size={17} strokeWidth={2} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-72 p-3 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div>
            <DropdownMenuLabel className="px-0 py-0 text-(length:--term-text-2xs) uppercase tracking-wide text-text-faint">
              {t("amAccountDetails")}
            </DropdownMenuLabel>
            <p className="mt-1 text-sm font-semibold text-text">{t("amAdditionalMetrics")}</p>
          </div>
          <span className="rounded-md bg-panel px-2 py-1 text-(length:--term-text-2xs) font-semibold tabular-nums text-text-muted">
            #{account?.accountNo ?? "—"}
          </span>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-4 border-t border-border-soft pt-3">
          <Metric label={t("abFree")} value={fmtUsd(account?.free)} />
          <Metric label={t("abMargin")} value={fmtUsd(account?.margin)} valueClass={marginTight ? "text-down" : ""} />
          <Metric
            label={t("abMarginLevel")}
            value={account?.marginLevel != null ? `${fmtNum(account.marginLevel, 2)}%` : "—"}
            valueClass={account?.marginLevel == null ? "text-text-faint" : marginTight ? "text-down" : ""}
          />
          <Metric label={t("abCredit")} value={fmtUsd(account?.credit)} />
        </dl>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (layout === "footer") {
    return (
      <section aria-label={t("amAccountOverview")} className="flex min-w-0 items-center gap-1">
        <dl className="flex min-w-0 items-center divide-x divide-border-soft">
          <Metric
            layout="inline"
            label={t("abBalance")}
            value={fmtUsd(account?.balance)}
            className="pl-2 pr-3"
          />
          <Metric
            layout="inline"
            label={t("abEquity")}
            value={fmtUsd(account?.equity)}
            className="px-3"
          />
          <Metric
            layout="inline"
            label={t("abMarginLevel")}
            value={account?.marginLevel != null ? `${fmtNum(account.marginLevel, 2)}%` : "—"}
            valueClass={account?.marginLevel == null ? "text-text-faint" : marginTight ? "text-down" : ""}
            className="px-3"
          />
          <Metric
            layout="inline"
            label={t("abPl")}
            value={`${floating >= 0 ? "+" : ""}${fmtNum(floating, 2)}`}
            valueClass={floatingUp ? "text-up" : "text-down"}
            className="px-3"
            title="Open-position net P/L includes commission and swap. Equity uses gross unrealized P/L because opening commission is already debited from balance."
          />
        </dl>
        {additionalMetrics}
      </section>
    );
  }

  return (
    <section aria-label={t("amAccountOverview")} className="min-w-0">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold text-text">{t("amAccount")}</h2>
        {additionalMetrics}
      </div>
      <dl className="mt-2 grid grid-cols-4 gap-3 border-y border-border-soft py-2">
        <Metric label={t("abBalance")} value={fmtUsd(account?.balance)} />
        <Metric label={t("abEquity")} value={fmtUsd(account?.equity)} />
        <Metric
          label={t("abMarginLevel")}
          value={account?.marginLevel != null ? `${fmtNum(account.marginLevel, 2)}%` : "—"}
          valueClass={account?.marginLevel == null ? "text-text-faint" : marginTight ? "text-down" : ""}
        />
        <Metric
          label={t("abPl")}
          value={`${floating >= 0 ? "+" : ""}${fmtNum(floating, 2)}`}
          valueClass={floatingUp ? "text-up" : "text-down"}
          title="Open-position net P/L includes commission and swap. Equity uses gross unrealized P/L because opening commission is already debited from balance."
        />
      </dl>
    </section>
  );
}

function Metric({
  layout = "stacked",
  label,
  value,
  title,
  valueClass = "",
  className = "",
}: {
  layout?: "inline" | "stacked";
  label: string;
  value: string;
  title?: string;
  valueClass?: string;
  className?: string;
}) {
  return (
    <div
      title={title}
      className={cn(
        "flex min-w-0 leading-tight",
        layout === "inline" ? "items-center gap-1.5 whitespace-nowrap" : "flex-col justify-center gap-1",
        className,
      )}
    >
      <dt className="text-[9px] font-medium uppercase leading-none tracking-wide text-text-faint">{label}</dt>
      <dd className={cn("truncate text-xs font-semibold leading-none tabular-nums sm:text-[11px]", valueClass)}>{value}</dd>
    </div>
  );
}

function fmtUsd(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return "—";
  return v.toLocaleString(getFormatLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
