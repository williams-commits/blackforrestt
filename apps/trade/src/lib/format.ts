/**
 * Number formatting helpers shared by the UI.
 *
 * Functions are null-safe; flexible formats trim trailing zeros, while fixed
 * amount formats retain the requested precision.
 *
 * Locale-aware: the active locale is set per-render via `setFormatLocale()`
 * (called from the FormatLocaleBridge client component, which reads the
 * next-intl locale). Until then the default "en" formatting applies. This
 * keeps every existing call site unchanged (no signature changes) while
 * producing locale-correct decimal and grouping separators.
 */

/** The BCP-47 locale used for formatting. Defaults to "en". */
let activeLocale = "en";

/**
 * Set the active formatting locale. Called once per render from
 * FormatLocaleBridge (a client component). Safe to call repeatedly.
 */
export function setFormatLocale(locale: string): void {
  activeLocale = locale || "en";
}

/** Current formatting locale (for diagnostics). */
export function getFormatLocale(): string {
  return activeLocale;
}

/** Format a grouped number with up to `maxDp` decimals, trimming trailing zeros. */
export function fmtNum(v: number | null | undefined, maxDp = 8): string {
  if (v == null || !isFinite(v)) return "—";
  return new Intl.NumberFormat(activeLocale, {
    useGrouping: true,
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDp,
  }).format(v);
}

/** Format a remaining duration as MM:SS or H:MM:SS. */
export function fmtCountdown(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) return "—";
  const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const paddedMinutes = String(minutes).padStart(2, "0");
  const paddedSeconds = String(seconds).padStart(2, "0");
  return hours > 0
    ? `${hours}:${paddedMinutes}:${paddedSeconds}`
    : `${paddedMinutes}:${paddedSeconds}`;
}

/** Format a grouped amount with a fixed number of decimal places. */
export function fmtAmount(v: number | null | undefined, fractionDigits = 2): string {
  if (v == null || !isFinite(v)) return "—";
  return new Intl.NumberFormat(activeLocale, {
    useGrouping: true,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(v);
}

/** Format a price for display using a market's precision. */
export function fmtPrice(v: number | null | undefined, precision: number): string {
  if (v == null || !isFinite(v) || v <= 0) return "—";
  return v.toLocaleString(activeLocale, {
    useGrouping: true,
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

/** Format a quantity, trimming zeros. */
export function fmtQty(v: number | null | undefined, precision = 6): string {
  return fmtNum(v, precision);
}

/** Compact USD-style formatting for large volumes (1.2M, 3.4K). */
export function fmtCompact(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return "—";
  if (activeLocale !== "en") {
    // Use Intl compact notation for localized suffixes/separators.
    return new Intl.NumberFormat(activeLocale, {
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(v);
  }
  const abs = Math.abs(v);
  if (abs >= 1e9) return (v / 1e9).toFixed(2) + "B";
  if (abs >= 1e6) return (v / 1e6).toFixed(2) + "M";
  if (abs >= 1e3) return (v / 1e3).toFixed(2) + "K";
  return fmtNum(v, 2);
}

/** Signed percent with + / − prefix. */
export function fmtPct(v: number | null | undefined, dp = 2): string {
  if (v == null || !isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return sign + fmtNum(v, dp) + "%";
}

/** Signed PnL string. */
export function fmtSigned(v: number | null | undefined, dp = 2): string {
  if (v == null || !isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return sign + fmtNum(v, dp);
}
