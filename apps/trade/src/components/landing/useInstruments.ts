"use client";

import { useEffect, useState } from "react";
import type { InstrumentView } from "@/lib/types";

/**
 * Shared live-instruments polling hook for landing islands.
 *
 * Renders the server-provided snapshot immediately (no empty flash), then
 * polls the public market catalog on an interval and swaps in the
 * fresh list. A failed payload keeps the last known snapshot; an empty
 * successful payload clears it when the admin removes every market.
 *
 * Every landing surface (both brand trees and the shared content widgets)
 * gets its live data through this one hook so refresh behavior stays uniform.
 */
export function useInstruments(
  initial: InstrumentView[],
  intervalMs = 3000,
): InstrumentView[] {
  const [instruments, setInstruments] = useState<InstrumentView[]>(initial);

  useEffect(() => {
    let active = true;
    let failed = false;
    const load = async () => {
      try {
        const response = await fetch("/api/market/instruments", { cache: "no-store" });
        if (!response.ok) throw new Error(`/api/market/instruments returned HTTP ${response.status}`);
        if (!active) return;
        const payload = (await response.json()) as { instruments?: InstrumentView[] };
        if (!Array.isArray(payload.instruments)) throw new Error("Market catalog response has no instrument list.");
        setInstruments(payload.instruments);
        if (failed) console.info("Market catalog polling recovered.");
        failed = false;
      } catch (error) {
        if (!failed) console.warn("Market catalog polling failed; retaining the last known list.", error);
        failed = true;
      }
    };
    // Fetch immediately (islands without an SSR snapshot start empty), then poll.
    void load();
    const timer = window.setInterval(() => void load(), intervalMs);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [intervalMs]);

  return instruments;
}
