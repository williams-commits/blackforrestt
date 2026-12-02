"use client";

/**
 * Forex store — live market + account state, fed by the WebSocket.
 *
 * Market fields (quote/candles/instruments) are global to the symbol; account
 * fields (positions/metrics) are per-user but we only have the dev user, so a
 * single store is simplest.
 */
import { create } from "zustand";
import {
  DEFAULT_MARKET_DATA_INTERVAL,
  type AccountMetricsView,
  type Candle,
  type CandleHistoryStatus,
  type CandleInterval,
  type InstrumentView,
  type PositionView,
  type Quote,
} from "@/lib/types";

const MAX_CANDLES = 500;

function compareMarketDataOrder(
  left: InstrumentView["marketData"],
  right: InstrumentView["marketData"],
): number {
  const primary = (left.provider_timestamp ?? left.fetched_at ?? 0) -
    (right.provider_timestamp ?? right.fetched_at ?? 0);
  if (primary !== 0) return primary;
  const fetched = (left.fetched_at ?? 0) - (right.fetched_at ?? 0);
  if (fetched !== 0) return fetched;
  return (left.cache_updated_at ?? 0) - (right.cache_updated_at ?? 0);
}

function compareQuoteOrder(left: Quote, right: Quote): number {
  const marketDataOrder = compareMarketDataOrder(left.marketData, right.marketData);
  return marketDataOrder !== 0 ? marketDataOrder : left.time - right.time;
}

function newerQuote(next: Quote, current: Quote | null): boolean {
  return !current || next.symbol !== current.symbol || compareQuoteOrder(next, current) >= 0;
}

function mergeInstruments(
  current: InstrumentView[],
  incoming: InstrumentView[],
): InstrumentView[] {
  const currentBySymbol = new Map(current.map((instrument) => [instrument.symbol, instrument]));
  return incoming.map((instrument) => {
    const previous = currentBySymbol.get(instrument.symbol);
    return previous && compareMarketDataOrder(previous.marketData, instrument.marketData) > 0
      ? previous
      : instrument;
  });
}

function mergeCandles(current: Candle[], incoming: Candle[]): Candle[] {
  const byTime = new Map(current.map((candle) => [candle.time, candle]));
  for (const candle of incoming) {
    const existing = byTime.get(candle.time);
    if (!existing || candle.time >= (current[current.length - 1]?.time ?? 0)) {
      byTime.set(candle.time, candle);
    }
  }
  return [...byTime.values()]
    .sort((left, right) => left.time - right.time)
    .slice(-MAX_CANDLES);
}

interface ForexState {
  symbol: string | null;
  interval: CandleInterval;
  snapshotVersion: number;
  quote: Quote | null;
  candles: Candle[];
  candleHistoryStatus: CandleHistoryStatus | null;
  instruments: InstrumentView[];
  instrumentCatalogLoaded: boolean;
  account: AccountMetricsView | null;
  positions: PositionView[];

  setMarket: (symbol: string, interval: CandleInterval) => void;
  applySnapshot: (snapshot: {
    symbol: string;
    interval: CandleInterval;
    candles: Candle[];
    quote: Quote | null;
    instruments: InstrumentView[];
    positions: PositionView[];
    account: AccountMetricsView | null;
  }) => void;
  applyQuote: (quote: Quote) => void;
  applyCandles: (candles: Candle[]) => void;
  applyCandleHistoryStatus: (status: CandleHistoryStatus) => void;
  applyCandle: (candle: Candle) => void;
  applyInstruments: (instruments: InstrumentView[]) => void;
  applyAccount: (account: AccountMetricsView) => void;
  applyPosition: (position: PositionView) => void;
  setPositions: (positions: PositionView[]) => void;
}

export const useForexStore = create<ForexState>((set) => ({
  symbol: null,
  interval: DEFAULT_MARKET_DATA_INTERVAL,
  snapshotVersion: 0,
  quote: null,
  candles: [],
  candleHistoryStatus: null,
  instruments: [],
  instrumentCatalogLoaded: false,
  account: null,
  positions: [],

  setMarket: (symbol, interval) => set({ symbol, interval, candles: [], quote: null, candleHistoryStatus: null }),

  applySnapshot: (snapshot) =>
    set((state) => {
      // A delayed snapshot from a previous subscription must not replace the
      // newly selected chart.
      if (snapshot.symbol !== state.symbol || snapshot.interval !== state.interval) return state;
      return {
        snapshotVersion: state.snapshotVersion + 1,
        candles: mergeCandles(state.candles, snapshot.candles),
        quote: snapshot.quote && newerQuote(snapshot.quote, state.quote) ? snapshot.quote : state.quote,
        instruments: mergeInstruments(state.instruments, snapshot.instruments),
        instrumentCatalogLoaded: true,
        positions: snapshot.positions,
        account: snapshot.account ?? state.account,
      };
    }),

  applyQuote: (quote) =>
    set((state) => {
      const currentQuote = state.symbol === quote.symbol ? state.quote : null;
      const accepted = state.symbol === quote.symbol && newerQuote(quote, currentQuote);
      const currentInstrument = state.instruments.find((instrument) => instrument.symbol === quote.symbol);
      const acceptsInstrument = !currentInstrument ||
        compareMarketDataOrder(quote.marketData, currentInstrument.marketData) >= 0;
      return {
        quote: accepted ? quote : state.quote,
        instruments: state.instruments.map((instrument) =>
          acceptsInstrument && instrument.symbol === quote.symbol
            ? {
                ...instrument,
                bid: quote.bid,
                ask: quote.ask,
                mid: quote.mid,
                changePct: quote.changePct,
                marketData: quote.marketData,
                marketHours: quote.marketHours,
              }
            : instrument,
        ),
      };
    }),

  applyCandles: (candles) =>
    set((state) => ({
      snapshotVersion: state.snapshotVersion + 1,
      candles: mergeCandles(state.candles, candles),
    })),

  applyCandleHistoryStatus: (candleHistoryStatus) =>
    set((state) => {
      if (
        candleHistoryStatus.symbol !== state.symbol ||
        candleHistoryStatus.interval !== state.interval
      ) return state;
      return { candleHistoryStatus };
    }),

  applyCandle: (candle) =>
    set((state) => {
      const candles = state.candles;
      const last = candles[candles.length - 1];
      if (last && last.time === candle.time) {
        const next = candles.slice();
        next[next.length - 1] = candle;
        return { candles: next };
      }
      if (last && candle.time < last.time) return state;
      return {
        candles:
          candles.length >= MAX_CANDLES
            ? [...candles.slice(-(MAX_CANDLES - 1)), candle]
            : [...candles, candle],
      };
    }),

  applyInstruments: (instruments) =>
    set((state) => {
      const merged = mergeInstruments(state.instruments, instruments);
      const current = merged.find((instrument) => instrument.symbol === state.symbol);
      if (!current) return { instruments: merged, instrumentCatalogLoaded: true };
      const derivedQuote: Quote = {
        symbol: current.symbol,
        bid: current.bid,
        ask: current.ask,
        mid: current.mid,
        time: current.marketData.provider_timestamp ??
          (current.marketData.provider === "simulation" ? current.marketData.fetched_at ?? 0 : 0),
        marketData: current.marketData,
        open24h: state.quote?.open24h ?? current.mid,
        high24h: state.quote?.high24h ?? current.mid,
        low24h: state.quote?.low24h ?? current.mid,
        changePct: current.changePct,
        marketHours: current.marketHours,
      };
      return {
        instruments: merged,
        instrumentCatalogLoaded: true,
        quote: newerQuote(derivedQuote, state.quote) ? derivedQuote : state.quote,
      };
    }),

  applyAccount: (account) => set({ account }),

  applyPosition: (position) =>
    set((state) => {
      if (position.status === "CLOSED") {
        return { positions: state.positions.filter((p) => p.id !== position.id) };
      }
      const idx = state.positions.findIndex((p) => p.id === position.id);
      if (idx >= 0) {
        const next = state.positions.slice();
        next[idx] = position;
        return { positions: next };
      }
      return { positions: [position, ...state.positions] };
    }),

  setPositions: (positions) => set({ positions }),
}));
