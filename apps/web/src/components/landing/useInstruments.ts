"use client";

import { useEffect, useRef, useState } from "react";
import { classifyMarketData, DEFAULT_MARKET_DATA_POLICIES } from "@/lib/marketDataFreshness";
import type { InstrumentView } from "@/lib/types";

type Listener = (instruments: InstrumentView[]) => void;

const listeners = new Map<Listener, number>();
let instrumentsSnapshot: InstrumentView[] = [];
let pollTimer: number | null = null;
let pollIntervalMs: number | null = null;
let pollInProgress = false;
let pollGeneration = 0;
let pollFailed = false;

function compareInstrumentOrder(left: InstrumentView, right: InstrumentView): number {
  const primary = (left.marketData.provider_timestamp ?? left.marketData.fetched_at ?? 0) -
    (right.marketData.provider_timestamp ?? right.marketData.fetched_at ?? 0);
  if (primary !== 0) return primary;
  const fetched = (left.marketData.fetched_at ?? 0) - (right.marketData.fetched_at ?? 0);
  if (fetched !== 0) return fetched;
  return (left.marketData.cache_updated_at ?? 0) - (right.marketData.cache_updated_at ?? 0);
}

function mergeInstruments(
  current: InstrumentView[],
  incoming: InstrumentView[],
): InstrumentView[] {
  const currentBySymbol = new Map(current.map((instrument) => [instrument.symbol, instrument]));
  return incoming.map((instrument) => {
    const previous = currentBySymbol.get(instrument.symbol);
    return previous && compareInstrumentOrder(previous, instrument) > 0 ? previous : instrument;
  });
}

function withCurrentFreshness(items: InstrumentView[], now = Date.now()): InstrumentView[] {
  return items.map((instrument) => {
    const defaults = DEFAULT_MARKET_DATA_POLICIES[instrument.category];
    return {
      ...instrument,
      marketData: classifyMarketData(
        instrument.marketData,
        instrument.marketData.market_status,
        {
          freshAfterMs: instrument.marketData.fresh_after_ms ?? defaults.freshAfterMs,
          staleAfterMs: instrument.marketData.stale_after_ms ?? defaults.staleAfterMs,
          marketClosedMaxAgeMs:
            instrument.marketData.market_closed_max_age_ms ?? defaults.marketClosedMaxAgeMs,
        },
        now,
      ),
    };
  });
}

function notifyListeners(): void {
  const snapshot = withCurrentFreshness(instrumentsSnapshot);
  for (const listener of listeners.keys()) listener(snapshot);
}

function stopPoller(): void {
  if (pollTimer != null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  pollIntervalMs = null;
  pollGeneration += 1;
}

async function loadInstruments(generation: number): Promise<void> {
  if (pollInProgress || listeners.size === 0) return;
  pollInProgress = true;
  try {
    const response = await fetch("/api/instruments", { cache: "no-store" });
    if (!response.ok) throw new Error(`/api/instruments returned HTTP ${response.status}`);
    const payload = (await response.json()) as { instruments?: InstrumentView[] };
    if (generation !== pollGeneration || listeners.size === 0) return;
    if (!Array.isArray(payload.instruments)) throw new Error("Market catalog response has no instrument list.");

    instrumentsSnapshot = mergeInstruments(instrumentsSnapshot, payload.instruments);
    notifyListeners();
    if (pollFailed) console.info("Market-data polling recovered.");
    pollFailed = false;
  } catch (error) {
    if (!pollFailed) console.warn("Market-data polling failed; retaining last-known prices.", error);
    pollFailed = true;
  } finally {
    pollInProgress = false;
  }
}

function refreshPoller(): void {
  if (listeners.size === 0) {
    stopPoller();
    return;
  }

  const requestedInterval = Math.min(...listeners.values());
  if (pollTimer != null && pollIntervalMs === requestedInterval) return;

  stopPoller();
  pollIntervalMs = requestedInterval;
  const generation = pollGeneration;
  void loadInstruments(generation);
  pollTimer = window.setInterval(() => {
    notifyListeners();
    void loadInstruments(generation);
  }, requestedInterval);
}

function subscribe(
  initial: InstrumentView[],
  intervalMs: number,
  listener: Listener,
): () => void {
  instrumentsSnapshot = mergeInstruments(instrumentsSnapshot, initial);
  listeners.set(listener, Math.max(1_000, intervalMs));
  listener(withCurrentFreshness(instrumentsSnapshot));
  refreshPoller();

  return () => {
    listeners.delete(listener);
    refreshPoller();
  };
}

/**
 * Landing price consumers share a single browser poller. Local freshness is
 * recalculated between responses so a stalled API cannot leave a quote labeled
 * fresh indefinitely.
 */
export function useInstruments(initial: InstrumentView[], intervalMs = 3_000): InstrumentView[] {
  const [instruments, setInstruments] = useState(initial);
  const initialRef = useRef(initial);

  useEffect(() => {
    initialRef.current = initial;
  }, [initial]);

  useEffect(() => subscribe(initialRef.current, intervalMs, setInstruments), [intervalMs]);

  return instruments;
}
