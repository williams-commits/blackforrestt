"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CandlestickChart, Clock3, Radio } from "lucide-react";
import { useForexStore } from "@/lib/store";
import { fmtPrice } from "@/lib/format";
import { formatQuoteAge, hasUsableMarketPrice, isExecutableQuote, quoteAgeMs } from "@/lib/marketFreshness";
import type { CandleInterval, InstrumentView } from "@/lib/types";
import { cn } from "@/lib/utils";

const VOLUME_FORMATTER = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const INTERVAL_LABELS: Record<CandleInterval, string> = {
  "1m": "1 min",
  "5m": "5 min",
  "15m": "15 min",
  "1h": "1 hour",
  "4h": "4 hours",
  "1d": "1 day",
};

type SimulatedLevel = { price: number; size: number; cumulative: number };
type SimulatedTrade = { id: number; price: number; size: number; side: "buy" | "sell"; time: Date };

const LEVEL_COUNT = 10;
const TRADE_COUNT = 22;

function hashString(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed: number) {
  let value = seed >>> 0;
  return () => {
    value += 0x6D2B79F5;
    let result = value;
    result = Math.imul(result ^ (result >>> 15), result | 1);
    result ^= result + Math.imul(result ^ (result >>> 7), result | 61);
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
}

function tickFor(digits: number, mid: number) {
  const baseTick = 10 ** -digits;
  if (mid >= 100) return Math.max(baseTick, 0.01);
  if (mid >= 10) return Math.max(baseTick, 0.001);
  return baseTick;
}

function buildSimulatedLevels(symbol: string, mid: number, bid: number, ask: number, digits: number) {
  const random = seededRandom(hashString(`${symbol}:${Math.round(mid * 10 ** digits)}`));
  const tick = tickFor(digits, mid);
  const bestBid = bid > 0 ? bid : mid - tick;
  const bestAsk = ask > 0 ? ask : mid + tick;
  const bids: SimulatedLevel[] = [];
  const asks: SimulatedLevel[] = [];
  let bidCumulative = 0;
  let askCumulative = 0;
  for (let index = 0; index < LEVEL_COUNT; index += 1) {
    const bidSize = 0.25 + random() * 4.75;
    const askSize = 0.25 + random() * 4.75;
    bidCumulative += bidSize;
    askCumulative += askSize;
    bids.push({ price: bestBid - tick * index, size: bidSize, cumulative: bidCumulative });
    asks.push({ price: bestAsk + tick * index, size: askSize, cumulative: askCumulative });
  }
  return { bids, asks, bestBid, bestAsk };
}

function buildSimulatedTrades(symbol: string, mid: number, digits: number, now: number) {
  const random = seededRandom(hashString(`${symbol}:${Math.floor(now / 1000)}:${Math.round(mid * 10 ** digits)}`));
  const tick = tickFor(digits, mid);
  const trades: SimulatedTrade[] = [];
  for (let index = 0; index < TRADE_COUNT; index += 1) {
    trades.push({
      id: index,
      price: mid + (random() - 0.5) * tick * 8,
      size: 0.05 + random() * 8,
      side: random() > 0.47 ? "buy" : "sell",
      time: new Date(now - index * 850 - random() * 800),
    });
  }
  return trades;
}

/**
 * Market context and simulated interface data. The live quote remains the
 * current-price anchor; simulated levels/trades are clearly labeled.
 */
export function MarketMarkers({
  instrument,
  marketDataConnected,
  view,
}: {
  instrument: InstrumentView;
  marketDataConnected: boolean;
  view: "market" | "book" | "recent" | "depth";
}) {
  const [now, setNow] = useState(0);
  const quote = useForexStore((s) => s.quote);
  const candles = useForexStore((s) => s.candles);
  const interval = useForexStore((s) => s.interval);
  const quoteMatches = quote?.symbol === instrument.symbol;
  const currentQuote = quoteMatches ? quote : null;
  const quoteIsFresh = isExecutableQuote(
    quote,
    instrument.symbol,
    now,
    quote?.marketData.fresh_after_ms ?? instrument.marketData.fresh_after_ms,
  );
  const quoteAge = currentQuote ? quoteAgeMs(currentQuote, now) : null;
  const isLive = Boolean(
    currentQuote &&
    quoteIsFresh &&
    currentQuote.marketData.data_status === "FRESH" &&
    hasUsableMarketPrice(currentQuote.marketData),
  );
  const marketDataStatus = currentQuote
    ? {
        FRESH: isLive ? "Live" : "Stale",
        DELAYED: "Delayed",
        STALE: "Stale",
        UNAVAILABLE: "Unavailable",
        MARKET_CLOSED: "Last close",
        UNKNOWN: "Time unknown",
        SIMULATED: "Simulated",
      }[currentQuote.marketData.data_status]
    : marketDataConnected
      ? "Waiting"
      : "Offline";

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const profile = useMemo(() => {
    if (candles.length < 5) return null;
    let high = -Infinity;
    let low = Infinity;
    for (const candle of candles) {
      if (candle.high > high) high = candle.high;
      if (candle.low < low) low = candle.low;
    }

    const bucketCount = 8;
    const bucketSize = (high - low) / bucketCount;
    if (!(bucketSize > 0)) return null;

    const volumes = new Array<number>(bucketCount).fill(0);
    for (const candle of candles) {
      const index = Math.min(bucketCount - 1, Math.max(0, Math.floor((candle.close - low) / bucketSize)));
      volumes[index] += candle.volume;
    }

    return { low, bucketSize, volumes, maxVolume: Math.max(...volumes) };
  }, [candles]);

  const instrumentChange = currentQuote && isLive ? currentQuote.changePct : null;
  const changeIsPositive = instrumentChange != null && instrumentChange >= 0;
  const updatedLabel = !currentQuote
    ? "No quote"
    : quoteAge == null
      ? "Timestamp unknown"
      : `${isLive ? "Updated" : "Last quote"} · ${formatQuoteAge(quoteAge)} ago`;

  const simulationMid = currentQuote?.mid && currentQuote.mid > 0 ? currentQuote.mid : instrument.mid;
  const simulationBid = currentQuote?.bid && currentQuote.bid > 0 ? currentQuote.bid : instrument.bid;
  const simulationAsk = currentQuote?.ask && currentQuote.ask > 0 ? currentQuote.ask : instrument.ask;
  const simulatedLevels = useMemo(
    () => buildSimulatedLevels(instrument.symbol, simulationMid, simulationBid, simulationAsk, instrument.digits),
    [instrument.symbol, simulationMid, simulationBid, simulationAsk, instrument.digits],
  );
  const simulatedTrades = useMemo(
    () => buildSimulatedTrades(instrument.symbol, simulationMid, instrument.digits, now),
    [instrument.symbol, simulationMid, instrument.digits, now],
  );
  const maxCumulative = Math.max(
    simulatedLevels.bids.at(-1)?.cumulative ?? 1,
    simulatedLevels.asks.at(-1)?.cumulative ?? 1,
  );

  if (view === "recent") {
    return (
      <section aria-label="Recent trades" className="flex h-full min-h-0 flex-col bg-canvas">
        <PanelHeading
          icon={<Clock3 size={15} strokeWidth={1.8} aria-hidden />}
          eyebrow="Market"
          title="Recent Trades"
          detail={instrument.symbol}
          status="Live"
          live={true}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="sticky top-0 grid grid-cols-[4.5rem_minmax(0,1fr)_3.25rem] gap-2 border-b border-border-soft bg-panel-2 px-3 py-2 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
            <span>Time</span>
            <span className="text-right">Price</span>
            <span className="text-right">Size</span>
          </div>
          {simulatedTrades.map((trade) => (
            <div key={trade.id} className="grid grid-cols-[4.5rem_minmax(0,1fr)_3.25rem] items-center gap-2 border-b border-border-soft/60 px-3 py-2 text-[10px]">
              <span className="tabular-nums text-text-faint">
                {trade.time.toISOString().slice(11, 19)}
              </span>
              <span className={cn("text-right font-medium tabular-nums", trade.side === "buy" ? "text-up" : "text-down")}>
                {fmtPrice(trade.price, instrument.digits)}
              </span>
              <span className="text-right tabular-nums text-text-muted">{trade.size.toFixed(2)}</span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (view === "depth") {
    return (
      <section aria-label="Market depth" className="flex h-full min-h-0 flex-col bg-canvas">
        <PanelHeading
          icon={<CandlestickChart size={15} strokeWidth={1.8} aria-hidden />}
          eyebrow="Market"
          title="Market Depth"
          detail={instrument.symbol}
          status="Live"
          live={true}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="sticky top-0 grid grid-cols-2 border-b border-border-soft bg-panel-2 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
            <span className="px-3 py-2">Bids</span>
            <span className="px-3 py-2 text-right">Asks</span>
          </div>
          {Array.from({ length: LEVEL_COUNT }, (_, index) => {
            const bid = simulatedLevels.bids[index];
            const ask = simulatedLevels.asks[index];
            return (
              <div key={index} className="grid grid-cols-2 border-b border-border-soft/60 text-[10px]">
                <div className="relative overflow-hidden px-3 py-2">
                  <span className="absolute inset-y-0 right-0 bg-up/10" style={{ width: `${(bid.cumulative / maxCumulative) * 100}%` }} aria-hidden />
                  <span className="relative flex items-center justify-between gap-2 tabular-nums">
                    <span className="font-medium text-up">{fmtPrice(bid.price, instrument.digits)}</span>
                    <span className="text-text-muted">{bid.cumulative.toFixed(2)}</span>
                  </span>
                </div>
                <div className="relative overflow-hidden px-3 py-2">
                  <span className="absolute inset-y-0 left-0 bg-down/10" style={{ width: `${(ask.cumulative / maxCumulative) * 100}%` }} aria-hidden />
                  <span className="relative flex items-center justify-between gap-2 tabular-nums">
                    <span className="text-text-muted">{ask.cumulative.toFixed(2)}</span>
                    <span className="font-medium text-down">{fmtPrice(ask.price, instrument.digits)}</span>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  if (view === "book") {
    return (
      <section aria-label="Order book" className="flex h-full min-h-0 flex-col bg-canvas">
        <PanelHeading
          icon={<Radio size={15} strokeWidth={1.8} aria-hidden />}
          eyebrow="Market"
          title="Order Book"
          detail={instrument.symbol}
          status="Live"
          live={true}
        />
        {simulationMid > 0 ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_3.2rem_minmax(0,1.3fr)] gap-2 border-b border-border-soft px-3 py-2 text-[9px] font-semibold uppercase tracking-wide text-text-faint">
              <span>Side</span>
              <span className="text-right">Size</span>
              <span className="text-right">Price</span>
            </div>
            <div role="list" aria-label={`${instrument.symbol} simulated order book`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {[...simulatedLevels.asks].reverse().map((level, index) => (
                <QuoteLevel key={`ask-${index}`} label="Ask" price={level.price} size={level.size} digits={instrument.digits} direction="up" />
              ))}
              <div className="my-1 flex items-center justify-between bg-panel-2 px-2 py-2 text-[10px]">
                <span className="text-text-muted">Spread</span>
                <span className="font-semibold tabular-nums text-text">
                  {fmtPrice(simulatedLevels.bestAsk - simulatedLevels.bestBid, instrument.digits)}
                </span>
              </div>
              {simulatedLevels.bids.map((level, index) => (
                <QuoteLevel key={`bid-${index}`} label="Bid" price={level.price} size={level.size} digits={instrument.digits} direction="down" />
              ))}
            </div>
          </div>
        ) : (
          <UnavailableState message="No base price is available for simulation." />
        )}
      </section>
    );
  }

  return (
    <section aria-label="Market overview" className="flex h-full min-h-0 flex-col bg-canvas">
      <PanelHeading
        icon={<CandlestickChart size={15} strokeWidth={1.8} aria-hidden />}
        eyebrow={instrument.category}
        title={instrument.symbol}
        detail={instrument.name}
        status={marketDataStatus}
        live={isLive}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <section aria-label="24 hour market summary" className="rounded-lg bg-panel-2 p-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-text-faint">24h change</p>
              <p className={cn(
                "mt-1 flex items-center gap-1 text-lg font-semibold tabular-nums",
                instrumentChange == null
                  ? "text-text-faint"
                  : changeIsPositive
                    ? "text-up"
                    : "text-down",
              )}>
                {instrumentChange == null ? "—" : (
                  <>
                    {changeIsPositive
                      ? <ArrowUp size={14} strokeWidth={2} aria-hidden />
                      : <ArrowDown size={14} strokeWidth={2} aria-hidden />}
                    {changeIsPositive ? "+" : ""}{instrumentChange.toFixed(2)}%
                  </>
                )}
              </p>
            </div>
            <span className="max-w-28 truncate text-right text-[10px] text-text-faint">
              {updatedLabel}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            <MarketMetric
              label="Day high"
              value={currentQuote && quoteIsFresh ? fmtPrice(currentQuote.high24h, instrument.digits) : "—"}
            />
            <MarketMetric
              label="Day low"
              value={currentQuote && quoteIsFresh ? fmtPrice(currentQuote.low24h, instrument.digits) : "—"}
            />
            <MarketMetric
              label="Day open"
              value={currentQuote && quoteIsFresh ? fmtPrice(currentQuote.open24h, instrument.digits) : "—"}
            />
            <MarketMetric label="Spread" value={currentQuote && quoteIsFresh
              ? fmtPrice(currentQuote.ask - currentQuote.bid, instrument.digits)
              : "—"} />
          </div>
        </section>

        <section aria-label="Historical volume profile" className="rounded-lg bg-panel-2 p-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-text">Volume by Price</h3>
              <p className="mt-0.5 text-[10px] text-text-faint">Estimated from candle closes</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-panel-3 px-1.5 py-1 text-[10px] text-text-muted">
              <Clock3 size={11} strokeWidth={1.8} aria-hidden />
              {candles.length} × {INTERVAL_LABELS[interval]}
            </span>
          </div>

          {profile ? (
            <>
              <div className="mt-3 space-y-2" role="list" aria-label="Historical candle volume by closing-price range">
                {profile.volumes.map((volume, index) => {
                  const bucketLow = profile.low + index * profile.bucketSize;
                  const bucketHigh = bucketLow + profile.bucketSize;
                  const nearMarket = isLive && currentQuote != null &&
                    currentQuote.mid >= bucketLow &&
                    currentQuote.mid < bucketHigh + (index === profile.volumes.length - 1 ? profile.bucketSize / 2 : 0);
                  const pointOfControl = volume === profile.maxVolume && volume > 0;
                  const width = profile.maxVolume > 0 ? (volume / profile.maxVolume) * 100 : 0;
                  return (
                    <div
                      key={index}
                      role="listitem"
                      aria-label={`${fmtPrice(bucketLow, instrument.digits)} to ${fmtPrice(bucketHigh, instrument.digits)}, ${Math.round(volume).toLocaleString("en-US")} candle volume${nearMarket ? ", current price range" : ""}${pointOfControl ? ", highest volume range" : ""}`}
                      className="grid grid-cols-[4.25rem_minmax(0,1fr)_2.75rem] items-center gap-2"
                    >
                      <span className={cn(
                        "truncate text-[10px] tabular-nums",
                        nearMarket ? "font-semibold text-brand" : "text-text-muted",
                      )}>
                        {fmtPrice(bucketLow, instrument.digits)}
                      </span>
                      <span className="relative h-2 overflow-hidden rounded-sm bg-panel-3" aria-hidden="true">
                        <span
                          className={cn(
                            "block h-full rounded-sm transition-[width] duration-300",
                            pointOfControl ? "bg-brand" : nearMarket ? "bg-up/80" : "bg-text-faint/50",
                          )}
                          style={{ width: `${width}%` }}
                        />
                      </span>
                      <span className="text-right text-[10px] tabular-nums text-text-faint">
                        {VOLUME_FORMATTER.format(volume)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-text-faint">
                <span>{fmtPrice(profile.low, instrument.digits)} low</span>
                <span>{fmtPrice(profile.low + profile.bucketSize * profile.volumes.length, instrument.digits)} high</span>
              </div>
            </>
          ) : (
            <p className="mt-3 rounded-md bg-panel px-3 py-4 text-center text-xs text-text-faint" role="status">
              Waiting for enough candle history to build a profile.
            </p>
          )}
        </section>
      </div>
    </section>
  );
}

function PanelHeading({
  icon,
  eyebrow,
  title,
  detail,
  status,
  live,
}: {
  icon: React.ReactNode;
  eyebrow: string;
  title: string;
  detail: string;
  status: string;
  live: boolean;
}) {
  return (
    <header className="shrink-0 border-b border-border-soft bg-panel-2/60 px-4 py-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-text-faint">{eyebrow}</p>
          <h2 className="truncate text-sm font-semibold tracking-tight text-text">{title}</h2>
          <p className="truncate text-[10px] text-text-faint">{detail}</p>
        </div>
        <span className={cn(
          "mt-0.5 shrink-0 rounded px-1.5 py-1 text-[10px] font-medium",
          live ? "bg-(--term-success-bg) text-(--term-success-fg)" : "bg-muted text-muted-foreground",
        )}>
          {status}
        </span>
      </div>
    </header>
  );
}

function QuoteLevel({
  label,
  price,
  size,
  digits,
  direction,
}: {
  label: string;
  price: number;
  size: number;
  digits: number;
  direction: "up" | "down";
}) {
  const isAsk = direction === "up";
  return (
    <div
      role="listitem"
      aria-label={`${label} ${fmtPrice(price, digits)}, simulated size ${size.toFixed(2)}`}
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_3.2rem_minmax(0,1.3fr)] items-center gap-2 px-2 py-1",
        isAsk ? "bg-down/5" : "bg-up/5",
      )}
    >
      <span className={cn(
        "flex items-center gap-2 text-xs font-medium",
        isAsk ? "text-down" : "text-up",
      )}>
        {isAsk
          ? <ArrowUp size={13} strokeWidth={2} aria-hidden />
          : <ArrowDown size={13} strokeWidth={2} aria-hidden />}
        {label}
      </span>
      <span className={cn(
        "text-right text-[10px] tabular-nums text-text-muted",
      )}>
        {size.toFixed(2)}
      </span>
      <span className={cn(
        "text-right text-xs font-semibold tabular-nums",
        isAsk ? "text-down" : "text-up",
      )}>
        {fmtPrice(price, digits)}
      </span>
    </div>
  );
}

function MarketMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] text-text-faint">{label}</p>
      <p className="mt-0.5 truncate text-xs font-medium tabular-nums text-text">{value}</p>
    </div>
  );
}

function UnavailableState({ message }: { message: string }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <p className="max-w-56 rounded-lg bg-panel-2 px-4 py-5 text-center text-xs leading-relaxed text-text-faint" role="status">
        {message}
      </p>
    </div>
  );
}
