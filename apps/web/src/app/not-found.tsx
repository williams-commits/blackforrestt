import { getLandingInstruments } from "@/lib/landingData";
import { isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { MarketAssetLink } from "@/components/landing/MarketAssetLink";

export const dynamic = "force-dynamic";

export default function NotFound() {
  const instruments = getLandingInstruments();
  const firstInstrument =
    instruments.find((instrument) => !isMarketDataUnavailable(instrument.marketData.data_status)) ??
    instruments[0];
  return (
    <div className="flex flex-col items-center justify-center h-screen gap-3 text-center px-6">
      <h1 className="text-2xl font-semibold">Instrument not found</h1>
      <p className="text-text-muted text-sm">
        {firstInstrument
          ? `That trading symbol is not in the current market catalog. Try ${firstInstrument.symbol}.`
          : "No markets are currently available."}
      </p>
      {firstInstrument ? (
        <MarketAssetLink
          href={`/trade/${firstInstrument.symbol}`}
          unavailable={isMarketDataUnavailable(firstInstrument.marketData.data_status)}
          className="mt-2 px-4 py-2 rounded bg-brand text-white text-sm font-semibold hover:brightness-110"
        >
          Open {firstInstrument.symbol}
        </MarketAssetLink>
      ) : null}
    </div>
  );
}
