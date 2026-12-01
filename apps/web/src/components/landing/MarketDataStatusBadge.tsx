import type { MarketDataRecord } from "@/lib/types";

const STATUS_LABELS: Record<MarketDataRecord["data_status"], string> = {
  FRESH: "Current",
  DELAYED: "Delayed",
  STALE: "Stale",
  UNAVAILABLE: "Unavailable",
  MARKET_CLOSED: "Last market close",
  UNKNOWN: "Time unknown",
  SIMULATED: "Simulated",
};

const STATUS_STYLES: Record<MarketDataRecord["data_status"], string> = {
  FRESH: "bg-up/10 text-up",
  DELAYED: "bg-brand/10 text-brand",
  STALE: "bg-down/10 text-down",
  UNAVAILABLE: "bg-panel-2 text-text-faint",
  MARKET_CLOSED: "bg-panel-2 text-text-muted",
  UNKNOWN: "bg-panel-2 text-text-muted",
  SIMULATED: "bg-panel-2 text-text-muted",
};

export function MarketDataStatusBadge({ record }: { record: MarketDataRecord }) {
  const ageSeconds = record.provider_timestamp == null ? null : record.price_age_seconds;
  const ageLabel = ageSeconds == null
    ? "provider timestamp unknown"
    : ageSeconds < 60
      ? `${ageSeconds}s old`
      : `${Math.floor(ageSeconds / 60)}m old`;
  const provider = record.provider ?? "provider unknown";
  const fallback = record.fallback_used ? " · fallback source" : "";

  return (
    <span
      className={`inline-flex max-w-full items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none ${STATUS_STYLES[record.data_status]}`}
      aria-label={`Market data ${STATUS_LABELS[record.data_status]}; ${provider}; ${ageLabel}${fallback}`}
      title={`${provider} · ${ageLabel}${fallback}`}
    >
      {record.fallback_used ? "Fallback · " : ""}
      {STATUS_LABELS[record.data_status]}
    </span>
  );
}
