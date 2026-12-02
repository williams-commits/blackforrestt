"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { ArticleLayout, Section } from "@/platform/composition";
import type { MarketDataRecord } from "@/lib/types";
import { isMarketDataUnavailable } from "@/lib/marketDataFreshness";
import { fmtAmount } from "@/lib/format";

interface Instrument {
  symbol: string;
  name: string;
  digits: number;
  pipSize: number;
  pipValue: number;
  marginPerLot: number;
  contractSize: number;
  marketData: Pick<MarketDataRecord, "data_status">;
}

type Calc = "pip" | "margin" | "profit";

export default function CalculatorsPage() {
  const t = useTranslations("calculators");
  const [calc, setCalc] = useState<Calc>("pip");
  const [symbol, setSymbol] = useState("");
  const [volume, setVolume] = useState("0.10");
  const [entry, setEntry] = useState("");
  const [exit, setExit] = useState("");

  const catalog = useQuery<Instrument[]>({
    queryKey: ["instruments"],
    queryFn: async () => {
      const response = await fetch("/api/instruments", { cache: "no-store" });
      if (!response.ok) throw new Error(`Market catalog returned HTTP ${response.status}`);
      const payload = (await response.json()) as { instruments?: Instrument[] };
      return Array.isArray(payload.instruments) ? payload.instruments : [];
    },
    staleTime: 5_000,
    refetchInterval: 5_000,
  });
  const selectable = (catalog.data ?? []).filter((item) =>
    !isMarketDataUnavailable(item.marketData.data_status),
  );
  const inst = selectable.find((item) => item.symbol === symbol) ?? selectable[0];

  if (!inst) {
    return (
      <ArticleLayout eyebrow={t("eyebrow")} title={t("title")} description={t("description")}>
        <Section>
          {(catalog.data?.length ?? 0) > 0 && (
            <Field label={t("instrument")}>
              <select
                value=""
                disabled
                aria-label={t("instrument")}
                className="w-full h-10 bg-canvas border border-border rounded px-2 text-sm"
              >
                <option value="">
                  {catalog.isLoading ? "Loading available markets…" : "No available markets"}
                </option>
                {(catalog.data ?? []).map((item) => (
                  <option key={item.symbol} value={item.symbol} disabled>
                    {item.symbol} — {item.name} (Unavailable)
                  </option>
                ))}
              </select>
            </Field>
          )}
          <p role={catalog.isError ? "alert" : "status"} className="text-sm text-text-muted">
            {catalog.isError
              ? "The market catalog is temporarily unavailable."
              : catalog.isLoading
                ? "Loading available markets…"
                : "No markets are currently available."}
          </p>
        </Section>
      </ArticleLayout>
    );
  }

  const vol = Number(volume) || 0;

  const pipValue = vol * inst.pipValue;
  const margin = vol * inst.marginPerLot;

  let profit = 0;
  let pips = 0;
  if (entry && exit) {
    const e = Number(entry);
    const x = Number(exit);
    if (e > 0 && x > 0) {
      pips = (x - e) / inst.pipSize;
      profit = pips * inst.pipValue * vol;
    }
  }

  const tabs: [Calc, string][] = [
    ["pip", t("tabPip")],
    ["margin", t("tabMargin")],
    ["profit", t("tabProfit")],
  ];

  return (
    <ArticleLayout
      eyebrow={t("eyebrow")}
      title={t("title")}
      description={t("description")}
    >
      <Section>
        <div className="grid grid-cols-3 gap-1 bg-panel-2 border border-border rounded-lg p-1 text-sm w-full max-w-md">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              onClick={() => setCalc(k)}
              className={`py-2 rounded-md font-medium transition ${calc === k ? "bg-brand text-white" : "text-text-muted hover:text-text"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </Section>

      {/* Calculator card */}
      <div className="bg-canvas border border-border rounded-xl p-6 shadow-card max-w-2xl">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label={t("instrument")}>
            <select
              value={inst.symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full h-10 bg-canvas border border-border rounded px-2 text-sm outline-none focus:border-brand"
            >
              {(catalog.data ?? []).map((i) => {
                const unavailable = isMarketDataUnavailable(i.marketData.data_status);
                return (
                  <option key={i.symbol} value={i.symbol} disabled={unavailable}>
                    {i.symbol} — {i.name}{unavailable ? " (Unavailable)" : ""}
                  </option>
                );
              })}
            </select>
          </Field>
          <Field label={t("volume")}>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={volume}
              onChange={(e) => setVolume(e.target.value)}
              className="w-full h-10 bg-canvas border border-border rounded px-3 text-sm tnum outline-none focus:border-brand"
            />
          </Field>

          {calc === "profit" && (
            <>
              <Field label={t("entryPrice")}>
                <input
                  type="number"
                  step={inst.pipSize}
                  value={entry}
                  onChange={(e) => setEntry(e.target.value)}
                  placeholder={`0${inst.digits > 0 ? `.${"0".repeat(inst.digits)}` : ""}`}
                  className="w-full h-10 bg-canvas border border-border rounded px-3 text-sm tnum outline-none focus:border-brand placeholder:text-text-faint"
                />
              </Field>
              <Field label={t("exitPrice")}>
                <input
                  type="number"
                  step={inst.pipSize}
                  value={exit}
                  onChange={(e) => setExit(e.target.value)}
                  placeholder={`0${inst.digits > 0 ? `.${"0".repeat(inst.digits)}` : ""}`}
                  className="w-full h-10 bg-canvas border border-border rounded px-3 text-sm tnum outline-none focus:border-brand placeholder:text-text-faint"
                />
              </Field>
            </>
          )}
        </div>

        {/* Results */}
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {calc === "pip" && (
            <>
              <Result label={t("rPipValue")} value={`$${fmtAmount(pipValue)}`} highlight />
              <Result label={t("rPipSize")} value={inst.pipSize.toString()} />
              <Result label={t("rContractSize")} value={inst.contractSize.toLocaleString()} />
              <Result label={t("rUnits")} value={(vol * inst.contractSize).toLocaleString()} />
            </>
          )}
          {calc === "margin" && (
            <>
              <Result label={t("rRequiredMargin")} value={`$${fmtAmount(margin)}`} highlight />
              <Result label={t("rMarginPerLot")} value={`$${fmtAmount(inst.marginPerLot)}`} />
              <Result label={t("volume")} value={`${fmtAmount(vol)} lots`} />
              <Result label={t("rNotional")} value={`$${(vol * inst.contractSize * (Number(entry) || 1)).toLocaleString(undefined, { maximumFractionDigits: 0 })}`} />
            </>
          )}
          {calc === "profit" && (
            <>
              <Result label={t("rProfitLoss")} value={`${profit >= 0 ? "+" : ""}$${fmtAmount(profit)}`} highlight valueClass={profit >= 0 ? "text-up" : "text-down"} />
              <Result label={t("rPips")} value={`${pips >= 0 ? "+" : ""}${pips.toFixed(1)}`} valueClass={pips >= 0 ? "text-up" : "text-down"} />
              <Result label={t("rPipValue")} value={`$${fmtAmount(pipValue)}`} />
              <Result label={t("volume")} value={`${fmtAmount(vol)} lots`} />
            </>
          )}
        </div>
      </div>

      <Section title={t("howTitle")}>
        <p>{t("howPip")}</p>
        <p>{t("howMargin")}</p>
        <p>{t("howProfit")}</p>
      </Section>
    </ArticleLayout>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs text-text-muted mb-1.5">{label}</label>
      {children}
    </div>
  );
}

function Result({ label, value, highlight = false, valueClass = "" }: { label: string; value: string; highlight?: boolean; valueClass?: string }) {
  return (
    <div className={`rounded-lg p-3 ${highlight ? "bg-brand-soft border border-brand/30" : "bg-panel border border-border"}`}>
      <div className="text-[11px] text-text-faint uppercase">{label}</div>
      <div className={`text-lg font-bold tnum mt-1 ${valueClass || (highlight ? "text-brand" : "text-text")}`}>{value}</div>
    </div>
  );
}
