export function formatAmount(value: number | string | null | undefined, fractionDigits = 2): string {
  const numeric = value == null ? Number.NaN : Number(value);
  if (!Number.isFinite(numeric)) return "—";

  return new Intl.NumberFormat(undefined, {
    useGrouping: true,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(numeric);
}

export function formatDecimal(value: string | null | undefined): string {
  if (value == null) return "—";
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return "—";

  const [, sign, integer, fraction = ""] = match;
  const groupedInteger = new Intl.NumberFormat(undefined, {
    useGrouping: true,
    maximumFractionDigits: 0,
  }).format(BigInt(integer));
  const localeParts = new Intl.NumberFormat(undefined).formatToParts(1.1);
  const decimalSeparator = localeParts.find((part) => part.type === "decimal")?.value ?? ".";
  const minusSign = new Intl.NumberFormat(undefined)
    .formatToParts(-1)
    .find((part) => part.type === "minusSign")?.value ?? "-";

  return `${sign === "-" ? minusSign : ""}${groupedInteger}${fraction ? `${decimalSeparator}${fraction}` : ""}`;
}
