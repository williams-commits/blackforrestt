import Link from "next/link";
import { getLandingInstruments } from "@/lib/landingData";

export const dynamic = "force-dynamic";

export default function NotFound() {
  const firstInstrument = getLandingInstruments()[0];
  return (
    <div className="flex flex-col items-center justify-center h-screen gap-3 text-center px-6">
      <h1 className="text-2xl font-semibold">Instrument not found</h1>
      <p className="text-text-muted text-sm">
        {firstInstrument
          ? `That trading symbol is not in the current market catalog. Try ${firstInstrument.symbol}.`
          : "No markets are currently available."}
      </p>
      {firstInstrument ? (
        <Link href={`/trade/${firstInstrument.symbol}`} className="mt-2 px-4 py-2 rounded bg-brand text-white text-sm font-semibold hover:brightness-110">
          Open {firstInstrument.symbol}
        </Link>
      ) : null}
    </div>
  );
}
