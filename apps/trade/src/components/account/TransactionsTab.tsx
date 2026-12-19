"use client";

import { useMemo, useState } from "react";
import { CsvExportButton } from "@/components/ui/CsvExport";
import { DateInput } from "@/components/ui/Input";
import { StatCard } from "@/components/ui/StatCard";
import { fmtDateTime } from "@/lib/dates";
import { fmtAmount } from "@/lib/format";
import { ArrowDownToLine, ArrowUpFromLine, BriefcaseBusiness, CandlestickChart, Gift, Percent, Receipt, Repeat, ShieldCheck, TrendingUp, Undo2, type LucideIcon } from "lucide-react";
import { IdentityTile } from "@/components/ui/Initial";
import { RecordList, RecordStatusChip, type RecordDetailMeta } from "@/components/ui/RecordList";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface Txn {
  id: string;
  type: "DEPOSIT" | "WITHDRAW" | "BONUS" | "COMMISSION" | "SWAP" | "TRADE_PNL" | "SPOT_TRADE" | "ETF_INVESTMENT" | "ETF_PROFIT" | "ETF_CLOSE" | "FEE" | "REVERSAL" | "NEGATIVE_BALANCE_PROTECTION";
  status: "PENDING" | "COMPLETED" | "REJECTED" | "CANCELLED" | "REVERSED";
  amount: number;
  asset: string;
  description: string | null;
  reference: string | null;
  createdAt: string;
}

const TYPE_LABELS: Record<Txn["type"], string> = {
  DEPOSIT: "Deposit", WITHDRAW: "Withdrawal", BONUS: "Bonus",
  COMMISSION: "Commission", SWAP: "Swap", TRADE_PNL: "Trade P/L", SPOT_TRADE: "Spot trade", FEE: "Fee",
  ETF_INVESTMENT: "ETF investment", ETF_PROFIT: "ETF profit", ETF_CLOSE: "ETF principal returned",
  REVERSAL: "Reversal", NEGATIVE_BALANCE_PROTECTION: "Balance protection",
};

const TYPE_TONES: Record<Txn["type"], "up" | "down" | "warn" | "muted"> = {
  DEPOSIT: "up", BONUS: "warn", NEGATIVE_BALANCE_PROTECTION: "up",
  WITHDRAW: "down", FEE: "down", TRADE_PNL: "warn", SPOT_TRADE: "warn", COMMISSION: "muted",
  SWAP: "muted", REVERSAL: "muted",
  ETF_INVESTMENT: "down", ETF_PROFIT: "up", ETF_CLOSE: "up",
};

/** Per-type Lucide identity — one icon language for rows and the hero. */
const TYPE_ICONS: Record<Txn["type"], LucideIcon> = {
  DEPOSIT: ArrowDownToLine,
  WITHDRAW: ArrowUpFromLine,
  BONUS: Gift,
  TRADE_PNL: CandlestickChart,
  SPOT_TRADE: CandlestickChart,
  ETF_INVESTMENT: BriefcaseBusiness,
  ETF_PROFIT: TrendingUp,
  ETF_CLOSE: ArrowDownToLine,
  COMMISSION: Percent,
  SWAP: Repeat,
  FEE: Receipt,
  REVERSAL: Undo2,
  NEGATIVE_BALANCE_PROTECTION: ShieldCheck,
};

/** Transactions history on the enterprise RecordList — search, status/type
 *  filters, sortable columns, load-more, side-slide detail per entry. */
export function TransactionsTab({ transactions }: { transactions: Txn[] }) {
  const [statusFilter, setStatusFilter] = useState<"ALL" | Txn["status"]>("ALL");
  const [typeFilter, setTypeFilter] = useState<"ALL" | Txn["type"]>("ALL");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const totals = useMemo(() => {
    let net = 0;
    let monthDeposits = 0;
    let monthWithdrawals = 0;
    const now = new Date();
    for (const t of transactions) {
      if (t.status === "COMPLETED") net += t.amount;
      const d = new Date(t.createdAt);
      if (d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear() && t.status === "COMPLETED") {
        if (t.type === "DEPOSIT") monthDeposits += t.amount;
        if (t.type === "WITHDRAW") monthWithdrawals += Math.abs(t.amount);
      }
    }
    return { net, monthDeposits, monthWithdrawals };
  }, [transactions]);

  const rows = useMemo(() => {
    const from = fromDate ? new Date(fromDate).getTime() : null;
    // End of the selected day (inclusive).
    const to = toDate ? new Date(toDate).getTime() + 86_399_999 : null;
    return transactions.filter((t) => {
      if (statusFilter !== "ALL" && t.status !== statusFilter) return false;
      if (typeFilter !== "ALL" && t.type !== typeFilter) return false;
      const ts = new Date(t.createdAt).getTime();
      if (from != null && ts < from) return false;
      if (to != null && ts > to) return false;
      return true;
    });
  }, [transactions, statusFilter, typeFilter, fromDate, toDate]);

  const suggestions = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return [];

    const candidates = new Map<string, { value: string; label: string; category: string; detail: string }>();
    for (const transaction of rows) {
      const entries = [
        { value: transaction.id, label: transaction.id, category: "Transaction ID", detail: TYPE_LABELS[transaction.type] },
        { value: transaction.reference ?? "", label: transaction.reference ?? "", category: "Reference", detail: TYPE_LABELS[transaction.type] },
        { value: transaction.description ?? "", label: transaction.description ?? "", category: "Description", detail: TYPE_LABELS[transaction.type] },
        { value: transaction.type, label: TYPE_LABELS[transaction.type], category: "Type", detail: transaction.status },
        { value: transaction.status, label: transaction.status, category: "Status", detail: TYPE_LABELS[transaction.type] },
        { value: transaction.asset, label: transaction.asset, category: "Asset", detail: TYPE_LABELS[transaction.type] },
        {
          value: String(transaction.amount),
          label: `${transaction.amount >= 0 ? "+" : ""}${fmtAmount(transaction.amount)} ${transaction.asset}`,
          category: "Amount",
          detail: TYPE_LABELS[transaction.type],
        },
        { value: fmtDateTime(transaction.createdAt), label: fmtDateTime(transaction.createdAt), category: "Date", detail: TYPE_LABELS[transaction.type] },
      ];

      for (const suggestion of entries) {
        const value = suggestion.value.trim();
        if (!value || !`${value} ${suggestion.label}`.toLowerCase().includes(needle)) continue;
        const key = `${suggestion.category}:${value.toLowerCase()}`;
        if (!candidates.has(key)) candidates.set(key, { ...suggestion, value });
      }
    }

    return [...candidates.values()]
      .sort((a, b) => {
        const aPrefix = a.value.toLowerCase().startsWith(needle) || a.label.toLowerCase().startsWith(needle) ? 0 : 1;
        const bPrefix = b.value.toLowerCase().startsWith(needle) || b.label.toLowerCase().startsWith(needle) ? 0 : 1;
        return aPrefix - bPrefix || a.category.localeCompare(b.category) || a.label.localeCompare(b.label);
      })
      .slice(0, 8);
  }, [rows, searchQuery]);

  const credit = (t: Txn) => t.amount >= 0;

  const csvRows = rows.map((t) => [
    fmtDateTime(t.createdAt), t.type, t.description ?? "", t.reference ?? "", t.status,
    `${t.amount >= 0 ? "+" : ""}${t.amount.toFixed(2)} ${t.asset}`,
  ]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Net movement"
          value={<>{totals.net >= 0 ? "+" : ""}{fmtAmount(totals.net)} <span className="text-sm font-medium text-muted-foreground">USD</span></>}
          tone={totals.net > 0 ? "up" : totals.net < 0 ? "down" : "default"}
          hint="Completed transactions"
          icon={<Repeat size={16} strokeWidth={1.75} aria-hidden className="text-brand" />}
        />
        <StatCard
          label="Deposits"
          value={<>{fmtAmount(totals.monthDeposits)} <span className="text-sm font-medium text-muted-foreground">USD</span></>}
          tone={totals.monthDeposits > 0 ? "up" : "default"}
          hint="This month"
          icon={<ArrowDownToLine size={16} strokeWidth={1.75} aria-hidden className="text-brand" />}
        />
        <StatCard
          label="Withdrawals"
          value={<>{fmtAmount(totals.monthWithdrawals)} <span className="text-sm font-medium text-muted-foreground">USD</span></>}
          tone={totals.monthWithdrawals > 0 ? "down" : "default"}
          hint="This month"
          icon={<ArrowUpFromLine size={16} strokeWidth={1.75} aria-hidden className="text-brand" />}
        />
      </div>

      <RecordList<Txn>
        ariaLabel="Transaction"
        title="Transactions"
        count={`${rows.length} shown`}
        rows={rows}
        rowKey={(t) => t.id}
        search={{
          placeholder: "Search description, reference, type, asset, or status…",
          value: searchQuery,
          onChange: setSearchQuery,
          suggestions,
          text: (t) => `${t.id} ${t.description ?? ""} ${t.reference ?? ""} ${t.type} ${TYPE_LABELS[t.type]} ${t.asset} ${t.status} ${t.amount} ${t.createdAt} ${fmtDateTime(t.createdAt)}`,
        }}
        leading={(t) => {
          const Icon = TYPE_ICONS[t.type];
          return {
          icon: <Icon size={15} strokeWidth={2} aria-hidden />,
          tone: TYPE_TONES[t.type],
          title: TYPE_LABELS[t.type],
          secondary: <span className="truncate">{t.description ?? "—"}</span>,
          };
        }}
        columns={[
          { key: "createdAt", label: "Date", sortable: true, align: "right", render: (t) => (
            <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(t.createdAt)}</span>
          ) },
          { key: "reference", label: "Reference", render: (t) => (
            <span className="font-mono text-xs text-muted-foreground">{t.reference ?? "—"}</span>
          ) },
          { key: "status", label: "Status", render: (t) => (
            <RecordStatusChip tone={t.status === "COMPLETED" ? "up" : t.status === "PENDING" ? "warn" : t.status === "REJECTED" ? "down" : "muted"}>
              {t.status}
            </RecordStatusChip>
          ) },
          { key: "amount", label: "Amount", sortable: true, align: "right", render: (t) => (
            <span className={`font-semibold tabular-nums ${credit(t) ? "text-up" : "text-down"}`}>
              {credit(t) ? "+" : ""}{fmtAmount(t.amount)} <span className="text-xs font-normal text-muted-foreground">{t.asset}</span>
            </span>
          ) },
        ]}
        sortValue={(t, key) => {
          switch (key) {
            case "amount": return t.amount;
            case "createdAt": return new Date(t.createdAt).getTime();
            default: return String((t as unknown as Record<string, unknown>)[key] ?? "");
          }
        }}
        initialSort={{ key: "createdAt", direction: "desc" }}
        filters={
          <>
            <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as "ALL" | Txn["status"])}>
              <SelectTrigger size="sm" className="w-full md:w-36" aria-label="Filter transactions by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All statuses</SelectItem>
                  <SelectItem value="COMPLETED">Completed</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="REJECTED">Rejected</SelectItem>
                  <SelectItem value="CANCELLED">Cancelled</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <div className="grid w-full min-w-0 grid-cols-1 gap-2 md:w-auto md:grid-cols-2 md:items-center">
              <label className="min-w-0 space-y-1 md:min-w-35">
                <span className="text-xs text-muted-foreground md:sr-only">From date</span>
                <DateInput value={fromDate} onChange={(e) => setFromDate(e.target.value)} aria-label="From date" className="h-8 w-full min-w-0" />
              </label>
              <label className="min-w-0 space-y-1 md:min-w-35">
                <span className="text-xs text-muted-foreground md:sr-only">To date</span>
                <DateInput value={toDate} onChange={(e) => setToDate(e.target.value)} aria-label="To date" className="h-8 w-full min-w-0" />
              </label>
            </div>
            <Select value={typeFilter} onValueChange={(value) => setTypeFilter(value as "ALL" | Txn["type"])}>
              <SelectTrigger size="sm" className="w-full md:w-40" aria-label="Filter by type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All types</SelectItem>
                  {[...new Set(transactions.map((t) => t.type))].sort().map((type) => (
                    <SelectItem key={type} value={type}>{TYPE_LABELS[type]}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </>
        }
        toolbarEnd={
          <CsvExportButton filename="transactions" columns={["Date", "Type", "Description", "Reference", "Status", "Amount"]} rows={csvRows} disabled={rows.length === 0} />
        }
        detailTitle="Transaction Detail"
        renderDetailHero={(t) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <IdentityTile size="lg" tone={TYPE_TONES[t.type]}>
              {(() => { const Icon = TYPE_ICONS[t.type]; return <Icon size={20} strokeWidth={2} aria-hidden />; })()}
            </IdentityTile>
            <div className="text-sm font-medium">{TYPE_LABELS[t.type]}</div>
            <div className={`text-2xl font-semibold tabular-nums ${credit(t) ? "text-up" : "text-down"}`}>
              {credit(t) ? "+" : ""}{fmtAmount(t.amount)} <span className="text-sm font-normal text-muted-foreground">{t.asset}</span>
            </div>
            <RecordStatusChip tone={t.status === "COMPLETED" ? "up" : t.status === "PENDING" ? "warn" : t.status === "REJECTED" ? "down" : "muted"}>{t.status}</RecordStatusChip>
          </div>
        )}
        renderDetailMeta={(t): RecordDetailMeta[] => [
          { label: "Description", value: t.description ?? "—" },
          { label: "Reference", value: <span className="font-mono text-xs">{t.reference ?? "—"}</span> },
          { label: "Date", value: fmtDateTime(t.createdAt) },
        ]}
        emptyTitle="No transactions match the current filters."
        emptyHint="Deposits and withdrawals will appear here."
      />
    </div>
  );
}
