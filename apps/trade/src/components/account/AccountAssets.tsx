"use client";

import { BriefcaseBusiness, CandlestickChart, ChartNoAxesCombined, ChevronDown, Coins, LockKeyhole, Wallet } from "lucide-react";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RecordList, RecordStatusChip, type RecordDetailMeta } from "@/components/ui/RecordList";
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from "@/components/ui/Tabs";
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
    <div className="min-w-0 border-b border-border-soft py-3 last:border-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <dt className="text-sm font-medium">{label}</dt>
        <dd className={`text-sm font-semibold tabular-nums ${valueClass}`}>{value}</dd>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}

function AssetMetric({ label, value, valueClass = "" }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={`mt-1 whitespace-nowrap text-[clamp(0.75rem,0.9vw,0.875rem)] font-semibold tabular-nums tracking-tight ${valueClass}`}>{value}</dd>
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
  const walletTotal = wallets.reduce((total, wallet) => total + wallet.free + wallet.locked, 0);
  const marginLevelTone = marginLevel == null ? "" : marginLevel < 100 ? "text-down" : marginLevel < marginWarningPercent ? "text-brand" : "text-up";

  return (
    <TabsRoot defaultValue="wallet" className="w-full gap-4">
      <TabsList variant="line" aria-label="Asset categories" className="w-full justify-start overflow-x-auto border-b border-border-soft p-0">
        <TabsTrigger value="wallet" className="h-10 flex-none rounded-none px-3 text-xs sm:text-sm"><Wallet data-icon="inline-start" />Wallet</TabsTrigger>
        <TabsTrigger value="positions" className="h-10 flex-none rounded-none px-3 text-xs sm:text-sm"><CandlestickChart data-icon="inline-start" />Positions</TabsTrigger>
        <TabsTrigger value="etfs" className="h-10 flex-none rounded-none px-3 text-xs sm:text-sm"><BriefcaseBusiness data-icon="inline-start" />ETFs</TabsTrigger>
        <TabsTrigger value="spot" className="h-10 flex-none rounded-none px-3 text-xs sm:text-sm"><Coins data-icon="inline-start" />Spot</TabsTrigger>
      </TabsList>

      <TabsContent value="wallet" className="flex min-w-0 flex-col gap-4">
        <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border-soft px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                  <ChartNoAxesCombined size={16} strokeWidth={1.8} aria-hidden />
                </span>
                <div className="min-w-0">
                  <CardTitle className="text-sm font-semibold">Portfolio value</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">Cash, holdings, and trading collateral</p>
                </div>
              </CardTitle>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Account equity</p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums">{formatUsd(metrics.equity)}</p>
            </div>
          </CardHeader>
          <CardContent className="px-4 py-4 sm:px-5">
            <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-8">
              <AssetMetric label="Balance" value={formatUsd(metrics.balance)} />
              <AssetMetric label="Spot value" value={formatUsd(metrics.spotMarketValueUsd)} />
              <AssetMetric label="ETF principal" value={formatUsd(etfPrincipalUsd)} />
              <AssetMetric label="Free margin" value={formatUsd(metrics.free)} />
              <AssetMetric label="Margin used" value={formatUsd(metrics.margin)} />
              <AssetMetric label="Credit" value={formatUsd(metrics.credit)} />
              <AssetMetric label="Margin level" value={formatPercent(marginLevel)} valueClass={marginLevelTone} />
              <AssetMetric label="Floating P/L" value={formatUsd(metrics.floatingPl)} valueClass={metrics.floatingPl >= 0 ? "text-up" : "text-down"} />
            </dl>
            {marginLevel != null && marginLevel < marginWarningPercent && (
              <p className={`mt-4 flex items-start gap-1.5 border-t border-border-soft pt-3 text-xs ${marginLevel < 100 ? "text-down" : "text-brand"}`} role="status">
                <LockKeyhole size={13} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0" />
                {marginLevel < 100 ? "Margin call territory — reduce exposure or deposit funds." : "Approaching margin thresholds — monitor open positions."}
              </p>
            )}
            <details className="group mt-4 border-t border-border-soft pt-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1 text-sm font-medium">
                <span>Balance calculations</span>
                <ChevronDown size={15} aria-hidden className="text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <dl className="mt-2 grid min-w-0 gap-x-6 sm:grid-cols-2">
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
            </details>
            <p className="mt-3 flex items-start gap-2 border-t border-border-soft pt-3 text-xs leading-relaxed text-muted-foreground">
              <LockKeyhole size={13} strokeWidth={1.8} aria-hidden className="mt-0.5 shrink-0" />
              Spot values use the latest available market data. Position P/L and margin move with live prices; ETF profit is shown after it is credited.
            </p>
          </CardContent>
        </Card>

        <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border-soft px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                <Wallet size={16} strokeWidth={1.8} aria-hidden />
              </span>
              <div className="min-w-0">
                <CardTitle className="text-sm font-semibold">Wallets</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">Available cash and reserved funds</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Wallet total</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">{formatUsd(walletTotal)}</p>
            </div>
          </CardHeader>
          <CardContent className="px-4 py-2 sm:px-5">
            {wallets.length > 0 ? (
              <>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border-soft py-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground sm:grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_minmax(9rem,1fr)]">
                  <span>Asset</span>
                  <span className="hidden text-right sm:block">Locked</span>
                  <span className="text-right">Available</span>
                </div>
                <ul className="divide-y divide-border-soft">
                {wallets.map((wallet) => (
                  <li key={wallet.asset} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_minmax(9rem,1fr)]">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <InstrumentIcon symbol={wallet.asset} size={24} />
                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-sm font-medium">{wallet.asset}</div>
                        {wallet.locked > 0 && (
                          <div className="mt-1 text-[11px] text-muted-foreground sm:hidden">Locked {formatUsd(wallet.locked)}</div>
                        )}
                      </div>
                    </div>
                    <div className="hidden text-right text-sm tabular-nums text-muted-foreground sm:block">
                      {wallet.locked > 0 ? formatUsd(wallet.locked) : "—"}
                    </div>
                    <div className="text-right text-sm font-semibold tabular-nums">
                      {formatUsd(wallet.free)}
                    </div>
                  </li>
                ))}
                </ul>
              </>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">No wallets yet.</p>
            )}
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="positions" className="min-w-0">
        <RecordList<Position>
          className="rounded-lg shadow-none"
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
          className="rounded-lg shadow-none"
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
          className="rounded-lg shadow-none"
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
