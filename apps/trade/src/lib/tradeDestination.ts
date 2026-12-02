import type { InstrumentView } from "./types";

export function getDefaultTradeHref(
  instruments: readonly Pick<InstrumentView, "symbol">[],
): string {
  const firstAllowedInstrument = instruments[0];
  return firstAllowedInstrument
    ? `/trade/${encodeURIComponent(firstAllowedInstrument.symbol)}`
    : "/markets";
}
