import type { ReactNode } from "react";
import { Card, CardContent, CardDescription } from "@/components/ui/card";
import { IdentityTile } from "@/components/ui/Initial";

type StatCardTone = "default" | "up" | "down" | "warn";
type StatCardSize = "default" | "compact";

export function StatCard({
  label,
  value,
  tone = "default",
  hint,
  icon,
  onClick,
  size = "default",
  children,
}: {
  label: string;
  value?: ReactNode;
  tone?: StatCardTone;
  hint?: ReactNode;
  icon?: ReactNode;
  onClick?: () => void;
  size?: StatCardSize;
  children?: ReactNode;
}) {
  const toneClass =
    tone === "up" ? "text-up" : tone === "down" ? "text-down" : tone === "warn" ? "text-primary" : "text-foreground";
  const labelClass = size === "compact"
    ? "text-[10px] font-medium uppercase leading-tight tracking-wide"
    : "text-xs font-medium";
  const valueClass = size === "compact"
    ? "text-sm font-semibold"
    : "text-xl font-semibold";
  const hintClass = size === "compact" ? "text-[10px]" : "text-xs";

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="bevel-surface glass-stat-surface flex w-full items-start gap-3 rounded-xl bg-card p-4 text-left shadow-panel transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {icon && <IdentityTile tone="brand">{icon}</IdentityTile>}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className={`min-w-0 max-w-full wrap-break-words text-muted-foreground ${labelClass}`}>{label}</span>
            {value != null && (
              <span className={`min-w-0 max-w-full wrap-break-words text-right leading-tight tabular-nums ${valueClass} ${toneClass}`}>
                {value}
              </span>
            )}
          </span>
          {hint != null && <span className={`mt-1 block leading-snug text-muted-foreground ${hintClass}`}>{hint}</span>}
          {children != null && <span className="mt-2 block">{children}</span>}
        </span>
      </button>
    );
  }

  return (
    <Card className="bevel-surface glass-stat-surface gap-0 rounded-xl bg-card py-0 shadow-panel">
      <CardContent className={`flex items-start gap-3 ${size === "compact" ? "p-3" : "p-4"}`}>
        {icon && <IdentityTile tone="brand">{icon}</IdentityTile>}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <CardDescription className={`min-w-0 max-w-full wrap-break-words leading-tight ${labelClass}`}>{label}</CardDescription>
            {value != null && (
              <div className={`min-w-0 max-w-full wrap-break-words text-right leading-tight tabular-nums ${valueClass} ${toneClass}`}>
                {value}
              </div>
            )}
          </div>
          {hint != null && <div className={`mt-1 min-w-0 leading-snug text-muted-foreground ${hintClass}`}>{hint}</div>}
          {children != null && <div className="mt-2 grid gap-1.5">{children}</div>}
        </div>
      </CardContent>
    </Card>
  );
}
