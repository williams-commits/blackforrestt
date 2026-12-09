"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { InstrumentView } from "@/lib/types";
import { CsvExportButton } from "@/components/ui/CsvExport";

import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { fmtAmount, fmtPrice } from "@/lib/format";
import { fmtDateTime } from "@/lib/dates";
import { CandlestickChart } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { RecordList, RecordStatusChip, type RecordDetailMeta } from "@/components/ui/RecordList";
import { SymbolLink } from "@/components/trade/SymbolLink";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTranslations } from "next-intl";

type PositionRow = {
  id: string;
  symbol: string;
  type: "CFD" | "STRIKE";
  side: "BUY" | "SELL";
  volume: number;
  openRate: number;
  strikeRate: number | null;
  currentRate: number;
  netProfit: number;
  swap: number;
  commission: number;
  tradingCommission: number;
  status: "OPEN" | "CLOSED";
  openedAt: Date;
  closedAt: Date | null;
};

interface Props {
  open: PositionRow[];
  closed: PositionRow[];
  instruments: Record<string, InstrumentView>;
  /** Server fetch cap disclosure: the page loads at most this many rows. */
  fetchCap?: number;
}

/** Position history on the enterprise RecordList — filter chips, symbol
 *  select, sortable columns, load-more, and a side-slide detail per trade. */
export function PositionHistory({ open, closed, instruments, fetchCap }: Props) {
  const router = useRouter();
  const t = useTranslations("trade");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "OPEN" | "CLOSED">("ALL");
  const [symbolFilter, setSymbolFilter] = useState<string>("ALL");

  const allRows = useMemo(
    () => [...open, ...closed].sort((left, right) => right.openedAt.getTime() - left.openedAt.getTime()),
    [open, closed],
  );
  const symbols = useMemo(() => [...new Set(allRows.map((r) => r.symbol))].sort(), [allRows]);

  const rows = useMemo(
    () => allRows.filter(
      (r) =>
        (statusFilter === "ALL" || r.status === statusFilter) &&
        (symbolFilter === "ALL" || r.symbol === symbolFilter),
    ),
    [allRows, statusFilter, symbolFilter],
  );

  const digits = (symbol: string) => instruments[symbol]?.digits ?? 5;
  const fmt = (v: number, symbol: string) => fmtPrice(v, digits(symbol));
  const profitable = (r: PositionRow) => r.netProfit >= 0;

  const netTotal = rows.reduce((sum, r) => sum + r.netProfit, 0);
  const capped = fetchCap != null && allRows.length >= fetchCap;

  const csvRows = rows.map((r) => [
    r.symbol, r.type === "CFD" ? "CFD" : t("phStrikeType"),
    r.side === "BUY" ? t("tpBuy") : t("tpSell"), r.volume.toFixed(2),
    r.openRate.toFixed(digits(r.symbol)), r.currentRate.toFixed(digits(r.symbol)),
    r.netProfit.toFixed(2), r.status === "OPEN" ? t("phOpen") : t("phClosed"),
    fmtDateTime(r.openedAt), r.closedAt ? fmtDateTime(r.closedAt) : "",
  ]);

  return (
    <RecordList<PositionRow>
      ariaLabel={t("phAria")}
      title={t("phTitle")}
      count={t(rows.length === 1 ? "phCountOne" : "phCountMany", { count: rows.length })}
      description={
        <>
          {t("phNetPL")}{" "}
          <span className={`font-semibold ${netTotal >= 0 ? "text-up" : "text-down"}`}>
            {netTotal >= 0 ? "+" : ""}{fmtAmount(netTotal)}
          </span>
          {capped && <span className="text-muted-foreground"> · {t("phShowingLatest", { count: fetchCap })}</span>}
        </>
      }
      rows={rows}
      rowKey={(r) => r.id}
      search={{
        placeholder: t("phSearch"),
        text: (r) => `${r.id} ${r.symbol} ${r.type} ${r.side} ${r.status} ${r.volume} ${r.openRate} ${r.currentRate} ${r.netProfit} ${r.swap} ${r.commission} ${r.tradingCommission} ${fmtDateTime(r.openedAt)} ${r.closedAt ? fmtDateTime(r.closedAt) : ""}`,
      }}
      leading={(r) => ({
        icon: <InstrumentIcon symbol={r.symbol} size={20} />,
        tone: r.side === "BUY" ? "up" : "down",
        title: <SymbolLink symbol={r.symbol} showIcon={false} />,
        secondary: <span>{r.type === "CFD" ? "CFD" : t("phStrikeType")} · <span className={r.side === "BUY" ? "text-up" : "text-down"}>{r.side === "BUY" ? t("tpBuy") : t("tpSell")}</span> · {fmtAmount(r.volume)} {t("phLots")}</span>,
      })}
      columns={[
        { key: "openRate", label: t("phOpenColumn"), align: "right", render: (r) => fmt(r.openRate, r.symbol) },
        // { key: "currentRate", label: "Current/Close", align: "right", render: (r) => fmt(r.currentRate, r.symbol) },
        { key: "netProfit", label: t("phNetPL"), sortable: true, align: "right", render: (r) => (
          <span className={`font-semibold tabular-nums ${profitable(r) ? "text-up" : "text-down"}`}>
            {profitable(r) ? "+" : ""}{fmtAmount(r.netProfit)}
          </span>
        ) },
        { key: "status", label: t("phStatus"), render: (r) => (
          <RecordStatusChip tone={r.status === "OPEN" ? "warn" : "muted"}>{r.status === "OPEN" ? t("phOpen") : t("phClosed")}</RecordStatusChip>
        ) },
        { key: "openedAt", label: t("phOpened"), sortable: true, align: "right", render: (r) => (
          <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(r.openedAt)}</span>
        ) },
      ]}
      sortValue={(r, key) => {
        switch (key) {
          case "netProfit": return r.netProfit;
          case "openedAt": return r.openedAt.getTime();
          default: return String((r as unknown as Record<string, unknown>)[key] ?? "");
        }
      }}
      initialSort={{ key: "openedAt", direction: "desc" }}
      filters={
        <>
          <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as "ALL" | "OPEN" | "CLOSED")}>
            <SelectTrigger size="sm" className="w-full md:w-32" aria-label={t("phFilterStatus")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">{t("phAllStatuses")}</SelectItem>
                <SelectItem value="OPEN">{t("phOpen")}</SelectItem>
                <SelectItem value="CLOSED">{t("phClosed")}</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <Select value={symbolFilter} onValueChange={setSymbolFilter}>
            <SelectTrigger size="sm" className="w-full md:w-37.5" aria-label={t("phFilterSymbol")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">{t("phAllSymbols")}</SelectItem>
                {symbols.map((symbol) => <SelectItem key={symbol} value={symbol}>{symbol}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </>
      }
      toolbarEnd={
        <CsvExportButton
          filename="positions"
          columns={[
            t("isSymbol"), t("ptColType"), t("phSide"), t("ptColVolume"), t("ptColOpenRate"),
            t("phCurrentClose"), t("ptColProfit"), t("phStatus"), t("phOpened"), t("phClosedAt"),
          ]}
          rows={csvRows}
          disabled={rows.length === 0}
        />
      }
      detailTitle={t("phDetailTitle")}
      renderDetailHero={(r) => (
        <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
          <span className={`flex size-14 items-center justify-center rounded-full ${r.side === "BUY" ? "bg-up/10" : "bg-down/10"}`}>
            <InstrumentIcon symbol={r.symbol} size={32} />
          </span>
          <div className="text-sm font-medium"><SymbolLink symbol={r.symbol} showIcon={false} /> · {r.side === "BUY" ? t("tpBuy") : t("tpSell")}</div>
          <div className={`text-2xl font-semibold tabular-nums ${profitable(r) ? "text-up" : "text-down"}`}>
            {profitable(r) ? "+" : ""}{fmtAmount(r.netProfit)} <span className="text-sm font-normal text-muted-foreground">USD</span>
          </div>
        </div>
      )}
      renderDetailMeta={(r): RecordDetailMeta[] => [
        { label: t("phStatus"), value: <RecordStatusChip tone={r.status === "OPEN" ? "warn" : "muted"}>{r.status === "OPEN" ? t("phOpen") : t("phClosed")}</RecordStatusChip> },
        { label: t("ptColVolume"), value: `${fmtAmount(r.volume)} ${t("phLots")}` },
        { label: t("ptColOpenRate"), value: fmt(r.openRate, r.symbol) },
        // { label: r.status === "OPEN" ? "Current rate" : "Close rate", value: fmt(r.currentRate, r.symbol) },
        { label: t("ptColSwap"), value: fmtAmount(r.swap) },
        { label: t("ptColCommission"), value: fmtAmount(r.commission + r.tradingCommission) },
        { label: t("phOpened"), value: fmtDateTime(r.openedAt) },
        ...(r.closedAt ? [{ label: t("phClosedAt"), value: fmtDateTime(r.closedAt) }] : []),
      ]}
      renderDetailExtra={(r) => (
        <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => router.push(`/trade/${r.symbol}`)}>
          <CandlestickChart size={14} strokeWidth={2} aria-hidden /> {t("phOpenInTerminal")}
        </Button>
      )}
      mobilePrimary={(r) => (
        <span className={profitable(r) ? "text-up" : "text-down"}>
          {profitable(r) ? "+" : ""}{fmtAmount(r.netProfit)}
        </span>
      )}
      emptyTitle={t("phEmptyTitle")}
      emptyHint={t("phEmptyHint")}
    />
  );
}
