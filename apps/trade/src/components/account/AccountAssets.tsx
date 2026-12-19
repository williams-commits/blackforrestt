"use client";

import { BriefcaseBusiness, CandlestickChart, ChartNoAxesCombined, Coins, LockKeyhole, Wallet } from "lucide-react";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RecordList, RecordStatusChip, type RecordDetailMeta } from "@/components/ui/RecordList";
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from "@/components/ui/Tabs";
import { Separator } from "@/components/ui/separator";
import type { getEtfPortfolio } from "@/server/etfInvestments";
import type { getSpotHoldings } from "@/server/spotTrading";
import type { InstrumentView } from "@/lib/types";
import { fmtAmount, fmtPrice } from "@/lib/format";
import { fmtDateTime } from "@/lib/dates";

type EtfEnrollment = Awaited<ReturnType<typeof getEtfPortfolio>>["enrollments"][number];
type SpotHolding = Awaited<ReturnType<typeof getSpotHoldings>>[number];

interface Position {
  id: string;
  symbol: string;
  type: "CFD" | "STRIKE";
  side: "BUY" | "SELL";
  volume: number;
  openRate: number;
  currentRate: number;
  netProfit: number;
  swap: number;
  commission: number;
  tradingCommission: number;
  status: "OPEN" | "CLOSED";
  openedAt: string;
}

interface Props {
  marginWarningPercent: number;
  metrics: {
    balance: number;
    credit: number;
    spotMarketValueUsd: number;
    equity: number;
    margin: number;
    marginLevel: number | null;
    free: number;
    floatingPl: number;
  };
  wallets: { asset: string; free: number; locked: number }[];
  positions: Position[];
  etfEnrollments: EtfEnrollment[];
  spotHoldings: SpotHolding[];
  instruments: Record<string, InstrumentView>;
}

function formatUsd(value: number | string | null): string {
  if (value === null) return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  return amount < 0 ? `−$${fmtAmount(Math.abs(amount))}` : `$${fmtAmount(amount)}`;
}

function formatPercent(value: number | null): string {
  return value == null || !Number.isFinite(value) ? "—" : `${fmtAmount(value)}%`;
}

function BalanceItem({ label, value, description, valueClass = "" }: {
  label: string;
  value: string;
  description: string;
  valueClass?: string;
}) {
  return (
    <div className="min-w-52 flex-1 rounded-lg bg-muted/30 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <dt className="text-sm font-medium">{label}</dt>
        <dd className={`shrink-0 text-sm font-semibold tabular-nums ${valueClass}`}>{value}</dd>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}

export function AccountAssets({
  marginWarningPercent,
  metrics,
  wallets,
  positions,
  etfEnrollments,
  spotHoldings,
  instruments,
}: Props) {
  const openPositions = positions.filter((position) => position.status === "OPEN");
  const openEtfEnrollments = etfEnrollments.filter((enrollment) => enrollment.status === "OPEN");
  const marginLevel = metrics.marginLevel;
  const etfPrincipalUsd = openEtfEnrollments.reduce((sum, enrollment) => sum + Number(enrollment.principalUsd), 0);

  return (
    <TabsRoot defaultValue="wallet" className="w-full">
      <TabsList aria-label="Asset categories" className="w-full justify-start overflow-x-auto">
        <TabsTrigger value="wallet"><Wallet data-icon="inline-start" />Wallet</TabsTrigger>
        <TabsTrigger value="positions"><CandlestickChart data-icon="inline-start" />Position</TabsTrigger>
        <TabsTrigger value="etfs"><BriefcaseBusiness data-icon="inline-start" />ETF Holding</TabsTrigger>
        <TabsTrigger value="spot"><Coins data-icon="inline-start" />Spot Holding</TabsTrigger>
      </TabsList>

      <TabsContent value="wallet" className="flex flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Wallet size={16} strokeWidth={1.8} aria-hidden className="text-muted-foreground" />
              Wallets
            </CardTitle>
            <CardDescription>
              Available and reserved wallet funds. The account balance total also includes principal invested in open ETFs.
            </CardDescription>
            <CardAction className="text-sm font-semibold tabular-nums">
              {formatUsd(metrics.balance)} <span className="font-normal text-muted-foreground">account balance</span>
            </CardAction>
          </CardHeader>
          <CardContent>
            {wallets.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {wallets.map((wallet) => (
                  <li key={wallet.asset} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/30 px-3 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <InstrumentIcon symbol={wallet.asset} size={24} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium">{wallet.asset}</div>
                        {wallet.locked > 0 && (
                          <div className="text-xs text-muted-foreground">
                            {formatUsd(wallet.locked)} locked
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-semibold tabular-nums">{formatUsd(wallet.free)}</div>
                      <div className="text-xs text-muted-foreground">available</div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg bg-muted/30 px-3 py-6 text-center text-sm text-muted-foreground">No wallets yet.</p>
            )}

            <Separator className="my-4" />

            <div className="flex items-center gap-2">
              <ChartNoAxesCombined size={15} strokeWidth={1.8} aria-hidden className="text-muted-foreground" />
              <div>
                <h3 className="text-sm font-semibold">Balance breakdown</h3>
                <p className="text-xs text-muted-foreground">How your available balance, equity, and margin are calculated.</p>
              </div>
            </div>
            <dl className="mt-3 grid gap-2">
              <BalanceItem
                label="Equity"
                value={formatUsd(metrics.equity)}
                description="Account value after including wallet cash, open ETF principal, spot holdings, and floating CFD P/L."
              />
              <BalanceItem
                label="Balance"
                value={formatUsd(metrics.balance)}
                description="Total USD across available cash, reserved funds, and principal in open ETF enrollments. Spot market value is included separately in equity."
              />
              <BalanceItem
                label="Spot holdings"
                value={formatUsd(metrics.spotMarketValueUsd)}
                description="Current USD market value of spot assets. This contributes to equity but is not available cash or free margin."
              />
              <BalanceItem
                label="ETF principal"
                value={formatUsd(etfPrincipalUsd)}
                description="Principal in open ETF enrollments; already included in Balance and Equity, but separately tracked until returned at close. Credited profit is added to balance."
              />
              <BalanceItem
                label="Free margin"
                value={formatUsd(metrics.free)}
                description="Margin available to open new positions."
              />
              <BalanceItem
                label="Margin"
                value={formatUsd(metrics.margin)}
                description="Collateral currently held against open positions."
              />
              <BalanceItem
                label="Credit"
                value={formatUsd(metrics.credit)}
                description="Outstanding repayable advance. Already included in balance; shown separately for repayment tracking."
              />
              <BalanceItem
                label="Margin level"
                value={formatPercent(marginLevel)}
                description={`Margin level = equity ÷ margin. Below ${marginWarningPercent}% is a warning; below 100% risks a margin call.`}
              />
              <BalanceItem
                label="Floating P/L"
                value={formatUsd(metrics.floatingPl)}
                description="Unrealized profit or loss from open CFD and STRIKE positions; it changes with market prices."
                valueClass={metrics.floatingPl >= 0 ? "text-up" : "text-down"}
              />
            </dl>

            <Separator className="my-4" />
            <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <LockKeyhole size={13} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0" />
              Spot market values are estimates from the latest available market data. Position floating P/L and margin change as live prices move; ETF profit is shown only after it has been credited.
            </p>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="positions" className="min-w-0">
        <RecordList<Position>
          ariaLabel="Open positions"
          title="Open positions"
          count={`${openPositions.length}`}
          description="Current trading exposure and floating profit or loss."
          rows={openPositions}
          rowKey={(position) => position.id}
          leading={(position) => ({
            icon: <InstrumentIcon symbol={position.symbol} size={20} />,
            tone: position.netProfit >= 0 ? "up" : "down",
            title: position.symbol,
            secondary: `${position.type === "CFD" ? "CFD" : "STRIKE"} · ${position.side} · ${fmtAmount(position.volume)} lots`,
          })}
          columns={[
            { key: "currentRate", label: "Current rate", align: "right", render: (position) => fmtPrice(position.currentRate, instruments[position.symbol]?.digits ?? 5) },
            { key: "netProfit", label: "Floating P/L", sortable: true, align: "right", render: (position) => (
              <span className={`font-semibold tabular-nums ${position.netProfit >= 0 ? "text-up" : "text-down"}`}>
                {position.netProfit >= 0 ? "+" : "−"}{formatUsd(Math.abs(position.netProfit))}
              </span>
            ) },
            { key: "openedAt", label: "Opened", sortable: true, align: "right", render: (position) => (
              <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(new Date(position.openedAt))}</span>
            ) },
          ]}
          sortValue={(position, key) => {
            if (key === "currentRate") return position.currentRate;
            if (key === "netProfit") return position.netProfit;
            if (key === "openedAt") return new Date(position.openedAt).getTime();
            return "";
          }}
          initialSort={{ key: "openedAt", direction: "desc" }}
          detailTitle="Position details"
          renderDetailHero={(position) => (
            <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
              <InstrumentIcon symbol={position.symbol} size={32} />
              <div className={`text-2xl font-semibold tabular-nums ${position.netProfit >= 0 ? "text-up" : "text-down"}`}>
                {position.netProfit >= 0 ? "+" : "−"}{formatUsd(Math.abs(position.netProfit))}
              </div>
              <div className="text-sm text-muted-foreground">{position.symbol} · {position.type} · {position.side}</div>
            </div>
          )}
          renderDetailMeta={(position): RecordDetailMeta[] => [
            { label: "Volume", value: `${fmtAmount(position.volume)} lots` },
            { label: "Open rate", value: fmtPrice(position.openRate, instruments[position.symbol]?.digits ?? 5) },
            { label: "Current rate", value: fmtPrice(position.currentRate, instruments[position.symbol]?.digits ?? 5) },
            { label: "Swap", value: formatUsd(position.swap) },
            { label: "Commission", value: formatUsd(position.commission + position.tradingCommission) },
            { label: "Opened", value: fmtDateTime(new Date(position.openedAt)) },
          ]}
          emptyTitle="No open positions"
          emptyHint="Open positions will appear here alongside your other holdings."
          emptyIcon={<CandlestickChart size={18} aria-hidden />}
        />
      </TabsContent>

      <TabsContent value="etfs" className="min-w-0">
        <RecordList<EtfEnrollment>
          ariaLabel="ETF holdings"
          title="ETF holdings"
          count={`${openEtfEnrollments.length}`}
          description="Open ETF units marked to current prices, with unrealized performance and any previously credited profit."
          rows={openEtfEnrollments}
          rowKey={(enrollment) => enrollment.id}
          leading={(enrollment) => ({
            icon: <BriefcaseBusiness size={18} strokeWidth={1.8} aria-hidden />,
            title: enrollment.product.name,
            secondary: `${enrollment.product.code} · ${fmtAmount(Number(enrollment.dailyPriceGrowthPercent), 4)}% daily price growth`,
          })}
          columns={[
            { key: "principalUsd", label: "Principal", sortable: true, align: "right", render: (enrollment) => formatUsd(enrollment.principalUsd) },
            { key: "currentValueUsd", label: "Market value", sortable: true, align: "right", render: (enrollment) => formatUsd(enrollment.currentValueUsd) },
            { key: "unrealizedPnlUsd", label: "Unrealized P/L", sortable: true, align: "right", render: (enrollment) => (
              <span className={`font-semibold tabular-nums ${Number(enrollment.unrealizedPnlUsd) >= 0 ? "text-up" : "text-down"}`}>
                {formatUsd(enrollment.unrealizedPnlUsd)}
              </span>
            ) },
            { key: "profitPaidUsd", label: "Profit paid", sortable: true, align: "right", render: (enrollment) => formatUsd(enrollment.profitPaidUsd) },
            { key: "unlocksAt", label: "Unlock date", sortable: true, align: "right", render: (enrollment) => (
              <span className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(new Date(enrollment.unlocksAt))}</span>
            ) },
            { key: "status", label: "Status", render: () => <RecordStatusChip tone="up">Open</RecordStatusChip> },
          ]}
          sortValue={(enrollment, key) => {
            if (key === "principalUsd") return Number(enrollment.principalUsd);
            if (key === "currentValueUsd") return Number(enrollment.currentValueUsd);
            if (key === "unrealizedPnlUsd") return Number(enrollment.unrealizedPnlUsd);
            if (key === "profitPaidUsd") return Number(enrollment.profitPaidUsd);
            if (key === "unlocksAt") return new Date(enrollment.unlocksAt).getTime();
            return enrollment.status;
          }}
          initialSort={{ key: "unlocksAt", direction: "asc" }}
          detailTitle="ETF investment details"
          renderDetailHero={(enrollment) => (
            <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
              <BriefcaseBusiness size={28} strokeWidth={1.8} aria-hidden className="text-muted-foreground" />
              <div className="text-lg font-semibold">{enrollment.product.name}</div>
              <div className="text-2xl font-semibold tabular-nums">{formatUsd(enrollment.principalUsd)}</div>
              <div className="text-sm text-muted-foreground">Principal invested</div>
            </div>
          )}
          renderDetailMeta={(enrollment): RecordDetailMeta[] => [
            { label: "Product code", value: enrollment.product.code },
            { label: "Invested principal", value: formatUsd(enrollment.principalUsd) },
            { label: "ETF units", value: fmtAmount(Number(enrollment.units), 8) },
            { label: "Entry price", value: formatUsd(enrollment.entryPriceUsd) },
            { label: "Current price", value: formatUsd(enrollment.currentPriceUsd) },
            { label: "Market value", value: formatUsd(enrollment.currentValueUsd) },
            { label: "Unrealized P/L", value: formatUsd(enrollment.unrealizedPnlUsd) },
            { label: "Daily price growth", value: `${fmtAmount(Number(enrollment.dailyPriceGrowthPercent), 4)}%` },
            { label: "Profit credited", value: formatUsd(enrollment.profitPaidUsd) },
            { label: "Opened", value: fmtDateTime(new Date(enrollment.openedAt)) },
            { label: "Unlocks", value: fmtDateTime(new Date(enrollment.unlocksAt)) },
          ]}
          emptyTitle="No ETF holdings"
          emptyHint="Open ETF investments will appear here."
          emptyIcon={<BriefcaseBusiness size={18} aria-hidden />}
        />
      </TabsContent>

      <TabsContent value="spot" className="min-w-0">
        <RecordList<SpotHolding>
          ariaLabel="Spot holdings"
          title="Spot holdings"
          count={`${spotHoldings.length}`}
          description="Assets you own directly on the platform, marked to their current USD value when market data is available."
          rows={spotHoldings}
          rowKey={(holding) => holding.symbol}
          leading={(holding) => ({
            icon: <InstrumentIcon symbol={holding.symbol} size={20} />,
            title: holding.symbol,
            secondary: `${holding.name} · ${holding.category === "CRYPTO" ? "Crypto" : "Stock"}`,
          })}
          columns={[
            { key: "quantity", label: "Quantity", sortable: true, align: "right", render: (holding) => fmtAmount(Number(holding.quantity), 8) },
            { key: "marketValueUsd", label: "Market value", sortable: true, align: "right", render: (holding) => formatUsd(holding.marketValueUsd) },
            { key: "unrealizedPnlUsd", label: "Unrealized P/L", sortable: true, align: "right", render: (holding) => (
              <span className={`font-semibold tabular-nums ${Number(holding.unrealizedPnlUsd ?? 0) >= 0 ? "text-up" : "text-down"}`}>
                {holding.unrealizedPnlUsd == null ? "—" : formatUsd(holding.unrealizedPnlUsd)}
              </span>
            ) },
          ]}
          sortValue={(holding, key) => {
            if (key === "quantity") return Number(holding.quantity);
            if (key === "marketValueUsd") return holding.marketValueUsd == null ? Number.NEGATIVE_INFINITY : Number(holding.marketValueUsd);
            if (key === "unrealizedPnlUsd") return holding.unrealizedPnlUsd == null ? Number.NEGATIVE_INFINITY : Number(holding.unrealizedPnlUsd);
            return "";
          }}
          initialSort={{ key: "marketValueUsd", direction: "desc" }}
          detailTitle="Spot holding details"
          renderDetailHero={(holding) => (
            <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
              <InstrumentIcon symbol={holding.symbol} size={32} />
              <div className="text-lg font-semibold">{holding.name}</div>
              <div className="text-2xl font-semibold tabular-nums">{formatUsd(holding.marketValueUsd)}</div>
              <div className="text-sm text-muted-foreground">Current market value</div>
            </div>
          )}
          renderDetailMeta={(holding): RecordDetailMeta[] => [
            { label: "Symbol", value: holding.symbol },
            { label: "Quantity held", value: fmtAmount(Number(holding.quantity), 8) },
            { label: "Current USD price", value: formatUsd(holding.bidUsd) },
            { label: "Cost basis", value: formatUsd(holding.costBasisUsd) },
            { label: "Average cost", value: formatUsd(holding.averageCostUsd) },
            { label: "Unrealized P/L", value: formatUsd(holding.unrealizedPnlUsd) },
            { label: "Realized P/L", value: formatUsd(holding.realizedPnlUsd) },
            { label: "Market data", value: holding.dataStatus },
          ]}
          emptyTitle="No spot holdings"
          emptyHint="Spot assets you buy will appear here."
          emptyIcon={<Coins size={18} aria-hidden />}
        />
      </TabsContent>
    </TabsRoot>
  );
}
