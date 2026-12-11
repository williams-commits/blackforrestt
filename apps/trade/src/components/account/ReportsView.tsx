"use client";

import { CalendarDays, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { CsvExportButton } from "@/components/ui/CsvExport";
import { SymbolLink } from "@/components/trade/SymbolLink";
import { fmtDate, fmtDateTime } from "@/lib/dates";
import { fmtAmount } from "@/lib/format";
import { DateInput } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/card";
import { RecordList, type RecordDetailMeta } from "@/components/ui/RecordList";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export interface ReportRow {
  id: string;
  symbol: string;
  type: "CFD" | "STRIKE";
  side: "BUY" | "SELL";
  volume: number;
  netProfit: number;
  swap: number;
  commission: number;
  openedAt: string;
  closedAt: string;
}

export interface ReportSummary {
  net: number;
  winRate: number;
  profitFactor: number | null;
  totalSwap: number;
  totalComm: number;
  trades: number;
  best: ReportRow | null;
  worst: ReportRow | null;
}

export interface ReportServerState {
  summary: ReportSummary;
  symbols: string[];
  filters: { symbol: string; side: string; from?: string | null; to?: string | null };
  pagination: { page: number; pageCount: number; total: number; pageSize: number };
}

/** Trade reports on the enterprise RecordList: summary stat cards, best/worst
 *  cards, filters, and a side-slide detail per closed trade. */
export function ReportsView({ rows, server }: { rows: ReportRow[]; server?: ReportServerState }) {
  const [localSymbol, setLocalSymbol] = useState<string>("ALL");
  const [localSide, setLocalSide] = useState<string>("ALL");
  const [fromDate, setFromDate] = useState(server?.filters.from ?? "");
  const [toDate, setToDate] = useState(server?.filters.to ?? "");

  const localSymbols = useMemo(() => Array.from(new Set(rows.map((r) => r.symbol))).sort(), [rows]);
  const symbol = server?.filters.symbol ?? localSymbol;
  const side = server?.filters.side ?? localSide;
  const symbols = server?.symbols ?? localSymbols;

  const filtered = useMemo(() => {
    // Server mode: symbol/side/date filters were already applied server-side
    // (same predicate drives the summary and pagination) — no re-filtering.
    if (server) return rows;
    const from = fromDate ? new Date(fromDate).getTime() : null;
    const to = toDate ? new Date(toDate).getTime() + 86_399_999 : null;
    return rows.filter((r) => {
      if (symbol !== "ALL" && r.symbol !== symbol) return false;
      if (side !== "ALL" && r.side !== side) return false;
      const closed = new Date(r.closedAt).getTime();
      if (from != null && closed < from) return false;
      if (to != null && closed > to) return false;
      return true;
    });
  }, [rows, server, side, symbol, fromDate, toDate]);

  const localStats = useMemo(() => calculateStats(filtered), [filtered]);
  const stats = server?.summary ?? localStats;
  const up = (r: ReportRow) => r.netProfit >= 0;
  const appliedFromDate = server ? server.filters.from ?? "" : fromDate;
  const appliedToDate = server ? server.filters.to ?? "" : toDate;
  const dateScope = appliedFromDate || appliedToDate
    ? [
        appliedFromDate ? `From ${fmtDate(`${appliedFromDate}T00:00:00`)}` : null,
        appliedToDate ? `Through ${fmtDate(`${appliedToDate}T00:00:00`)}` : null,
      ].filter(Boolean).join(" · ")
    : "All dates";
  const resultScope = server
    ? `${stats.trades} matching ${stats.trades === 1 ? "trade" : "trades"}`
    : `${stats.trades} of ${rows.length} recent ${rows.length === 1 ? "closed trade" : "closed trades"}`;
  const filterScope = `${symbol === "ALL" ? "All instruments" : symbol} · ${side === "ALL" ? "All sides" : side}`;
  const profitFactorLabel = stats.profitFactor == null
    ? "No losses"
    : stats.profitFactor > 1
      ? "Profitable"
      : stats.profitFactor < 1
        ? "Below 1.0"
        : "Break-even";

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Trading performance</h2>
          <p className="mt-1 text-xs text-muted-foreground">{resultScope} · {filterScope}</p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarDays size={14} aria-hidden />
          <span>{dateScope}</span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="Net P&L" value={fmtSigned(stats.net)} unit="USD" valueClass={stats.net >= 0 ? "text-up" : "text-down"} />
        <SummaryCard label="Win Rate" value={`${stats.winRate.toFixed(1)}%`} sub={`${stats.trades} trades`} />
        <SummaryCard
          label="Profit Factor"
          value={stats.trades === 0 ? "—" : stats.profitFactor == null ? "∞" : stats.profitFactor.toFixed(2)}
          sub={stats.trades === 0 ? "No closed trades" : profitFactorLabel}
        />
        <TradingCostsCard swap={stats.totalSwap} commission={stats.totalComm} />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ExtremCard title="Best Trade" row={stats.best} positive emptyLabel="No winning trades" />
        <ExtremCard title="Worst Trade" row={stats.worst} positive={false} emptyLabel="No losing trades" />
      </div>

      <RecordList<ReportRow>
        ariaLabel="Trade"
        title="Closed Trades"
        count={`${filtered.length} shown${server ? ` of ${server.pagination.total}` : ""}`}
        rows={filtered}
        rowKey={(r) => r.id}
        search={{
          placeholder: "Search symbol, position ID, side, type, or P/L…",
          text: (r) => `${r.id} ${r.symbol} ${r.type} ${r.side} ${r.volume} ${r.netProfit} ${r.swap} ${r.commission} ${fmtDateTime(r.openedAt)} ${fmtDateTime(r.closedAt)}`,
        }}
        leading={(r) => ({
          tone: r.side === "BUY" ? "up" : "down",
          title: (
            <span className="flex min-w-0 items-center gap-2 whitespace-normal">
              <InstrumentIcon symbol={r.symbol} size={14} />
              <span className="flex min-w-0 flex-col">
                <SymbolLink symbol={r.symbol} showIcon={false} />
                <span className="truncate text-xs font-normal text-muted-foreground">
                  {r.type} · {r.side} · {fmtAmount(r.volume)} lots
                </span>
              </span>
            </span>
          ),
        })}
        columns={[
          { key: "volume", label: "Volume", sortable: true, align: "right", render: (r) => fmtAmount(r.volume) },
          { key: "swap", label: "Swap", align: "right", render: (r) => <span className="text-muted-foreground tabular-nums">{fmtSigned(r.swap)}</span> },
          { key: "commission", label: "Commission", align: "right", render: (r) => <span className="text-muted-foreground tabular-nums">{fmtSigned(-r.commission)}</span> },
          { key: "netProfit", label: "Net P&L", sortable: true, align: "right", render: (r) => (
            <span className={`font-semibold tabular-nums ${up(r) ? "text-up" : "text-down"}`}>{fmtSigned(r.netProfit)}</span>
          ) },
          { key: "closedAt", label: "Closed", sortable: true, align: "right", render: (r) => (
            <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(r.closedAt)}</span>
          ) },
        ]}
        sortValue={(r, key) => {
          switch (key) {
            case "volume": return r.volume;
            case "netProfit": return r.netProfit;
            case "closedAt": return new Date(r.closedAt).getTime();
            default: return String((r as unknown as Record<string, unknown>)[key] ?? "");
          }
        }}
        initialSort={{ key: "closedAt", direction: "desc" }}
        filters={
          <>
            {/* Server mode: dates are submitted with the filter form and applied
                to the list, pagination, and summary alike. Local mode: live filtering. */}
            <div className="grid w-full min-w-0 grid-cols-1 gap-2 md:w-auto md:grid-cols-2 md:items-center">
              <label className="min-w-0 space-y-1 md:min-w-35">
                <span className="text-xs text-muted-foreground md:sr-only">Closed after</span>
                <DateInput value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="Closed after" className="h-8 w-full min-w-0" />
              </label>
              <label className="min-w-0 space-y-1 md:min-w-35">
                <span className="text-xs text-muted-foreground md:sr-only">Closed before</span>
                <DateInput value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="Closed before" className="h-8 w-full min-w-0" />
              </label>
            </div>
            {server ? (
              <form action="/reports" method="get" className="flex w-full min-w-0 flex-col gap-2 md:w-auto md:flex-row md:flex-wrap md:items-center">
                {fromDate && <input type="hidden" name="from" value={fromDate} />}
                {toDate && <input type="hidden" name="to" value={toDate} />}
                <Select name="symbol" defaultValue={symbol}>
                  <SelectTrigger size="sm" className="w-full md:w-32" aria-label="Filter by symbol">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All symbols</SelectItem>
                    {symbols.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select name="side" defaultValue={side}>
                  <SelectTrigger size="sm" className="w-full md:w-28" aria-label="Filter by side">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ALL">All sides</SelectItem>
                      <SelectItem value="BUY">Buy</SelectItem>
                      <SelectItem value="SELL">Sell</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Button type="submit" size="sm" variant="outline" className="w-full md:w-auto">Apply filters</Button>
              </form>
            ) : (
              <>
                <Select value={symbol} onValueChange={setLocalSymbol}>
                  <SelectTrigger size="sm" className="w-full md:w-32" aria-label="Filter by symbol">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ALL">All symbols</SelectItem>
                      {symbols.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Select value={side} onValueChange={setLocalSide}>
                  <SelectTrigger size="sm" className="w-full md:w-28" aria-label="Filter by side">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="ALL">All sides</SelectItem>
                      <SelectItem value="BUY">Buy</SelectItem>
                      <SelectItem value="SELL">Sell</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </>
            )}
          </>
        }
        toolbarEnd={
          <CsvExportButton
            filename="trade-report"
            columns={["Symbol", "Type", "Side", "Volume", "Swap", "Commission", "Net P&L", "Closed"]}
            rows={filtered.map((r) => [r.symbol, r.type, r.side, r.volume.toFixed(2), r.swap.toFixed(2), r.commission.toFixed(2), r.netProfit.toFixed(2), fmtDateTime(r.closedAt)])}
            disabled={filtered.length === 0}
          />
        }
        detailTitle="Trade Detail"
        renderDetailHero={(r) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <InstrumentIcon symbol={r.symbol} size={44} />
            <div className="text-sm font-medium"><SymbolLink symbol={r.symbol} showIcon={false} /> · {r.side}</div>
            <div className={`text-2xl font-semibold tabular-nums ${up(r) ? "text-up" : "text-down"}`}>
              {fmtSigned(r.netProfit)} <span className="text-sm font-normal text-muted-foreground">USD</span>
            </div>
          </div>
        )}
        renderDetailMeta={(r): RecordDetailMeta[] => [
          { label: "Volume", value: `${fmtAmount(r.volume)} lots` },
          { label: "Swap", value: fmtSigned(r.swap) },
          { label: "Commission", value: fmtSigned(-r.commission) },
          { label: "Opened", value: fmtDateTime(r.openedAt) },
          { label: "Closed", value: fmtDateTime(r.closedAt) },
        ]}
        mobilePrimary={(r) => (
          <span className={up(r) ? "text-up" : "text-down"}>{fmtSigned(r.netProfit)}</span>
        )}
        emptyTitle="No closed trades match these filters."
      />

      {server && server.pagination.pageCount > 1 && (
        <nav aria-label="Trade report pages" className="flex items-center justify-between gap-3 text-sm">
          <ReportPageLink server={server} page={server.pagination.page - 1} disabled={server.pagination.page <= 1}>Previous</ReportPageLink>
          <span className="text-muted-foreground">Page {server.pagination.page} of {server.pagination.pageCount}</span>
          <ReportPageLink server={server} page={server.pagination.page + 1} disabled={server.pagination.page >= server.pagination.pageCount}>Next</ReportPageLink>
        </nav>
      )}
    </div>
  );
}

function calculateStats(rows: ReportRow[]): ReportSummary {
  const wins = rows.filter((row) => row.netProfit > 0);
  const losses = rows.filter((row) => row.netProfit < 0);
  const grossWin = wins.reduce((sum, row) => sum + row.netProfit, 0);
  const grossLoss = Math.abs(losses.reduce((sum, row) => sum + row.netProfit, 0));
  // Best features a winning trade, worst a losing one — when no such trade
  // exists the card shows its empty state instead of a misleading extreme.
  const bestRow = rows.reduce((best, row) => row.netProfit > (best?.netProfit ?? -Infinity) ? row : best, null as ReportRow | null);
  const worstRow = rows.reduce((worst, row) => row.netProfit < (worst?.netProfit ?? Infinity) ? row : worst, null as ReportRow | null);
  return {
    net: rows.reduce((sum, row) => sum + row.netProfit, 0),
    winRate: rows.length ? (wins.length / rows.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0,
    totalSwap: rows.reduce((sum, row) => sum + row.swap, 0),
    totalComm: rows.reduce((sum, row) => sum + row.commission, 0),
    trades: rows.length,
    best: bestRow && bestRow.netProfit > 0 ? bestRow : null,
    worst: worstRow && worstRow.netProfit < 0 ? worstRow : null,
  };
}

function ReportPageLink({ server, page, disabled, children }: { server: ReportServerState; page: number; disabled: boolean; children: React.ReactNode }) {
  const params = new URLSearchParams();
  if (server.filters.symbol !== "ALL") params.set("symbol", server.filters.symbol);
  if (server.filters.side !== "ALL") params.set("side", server.filters.side);
  if (server.filters.from) params.set("from", server.filters.from);
  if (server.filters.to) params.set("to", server.filters.to);
  params.set("page", String(page));
  if (disabled) return <Button variant="outline" size="sm" disabled>{children}</Button>;
  return (
    <Button variant="outline" size="sm" asChild>
      <Link href={`/reports?${params.toString()}`}>{children}</Link>
    </Button>
  );
}

function SummaryCard({ label, value, unit, valueClass = "", sub }: { label: string; value: string; unit?: string; valueClass?: string; sub?: string }) {
  return (
    <Card className="glass-stat-surface gap-0 py-4">
      <CardContent className="grid content-start gap-1 px-4">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className={`wrap-break-words text-lg font-semibold leading-tight tracking-tight tabular-nums sm:text-xl ${valueClass}`}>
          {value}
          {unit && <span className="ml-1 text-xs font-medium tracking-normal text-muted-foreground">{unit}</span>}
        </div>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  );
}

function TradingCostsCard({ swap, commission }: { swap: number; commission: number }) {
  return (
    <Card className="glass-stat-surface gap-0 py-4">
      <CardContent className="grid content-start gap-2 px-4">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Trading costs</div>
        <div className="grid gap-1.5">
          <CostRow label="Swap" value={swap} />
          <CostRow label="Commission" value={-commission} />
        </div>
      </CardContent>
    </Card>
  );
}

function CostRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm font-medium tabular-nums text-foreground">
        {fmtSigned(value)} <span className="text-[10px] font-normal text-muted-foreground">USD</span>
      </span>
    </div>
  );
}

function ExtremCard({ title, row, positive, emptyLabel = "—" }: { title: string; row: ReportRow | null; positive: boolean; emptyLabel?: string }) {
  return (
    <Card className="gap-0 py-4">
      <CardContent className="grid gap-3 px-4">
        <div className={`flex items-center gap-2 text-sm font-semibold ${positive ? "text-up" : "text-down"}`}>
          {positive ? <TrendingUp size={15} aria-hidden /> : <TrendingDown size={15} aria-hidden />}
          <span>{title}</span>
        </div>
        {row ? (
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium"><SymbolLink symbol={row.symbol} /></div>
              <div className="mt-0.5 text-xs text-muted-foreground">{row.type} · {row.side} · {fmtAmount(row.volume)} lots</div>
              <div className="mt-1 text-xs text-muted-foreground">Closed {fmtDateTime(row.closedAt)}</div>
            </div>
            <div className={`shrink-0 text-right text-lg font-semibold tabular-nums ${positive ? "text-up" : "text-down"}`}>
              {fmtSigned(row.netProfit)}
              <span className="ml-1 text-xs font-medium text-muted-foreground">USD</span>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 py-1 text-sm text-muted-foreground">
            {positive ? <TrendingUp size={16} aria-hidden /> : <TrendingDown size={16} aria-hidden />}
            {emptyLabel}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function fmtSigned(value: number): string { return `${value >= 0 ? "+" : ""}${fmtAmount(value)}`; }
