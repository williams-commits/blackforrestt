"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { WalletModal } from "./WalletModal";
import { InstrumentIcon } from "@/components/icons/InstrumentIcon";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ArrowDownRight,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  ArrowUpRight,
  Info,
  Lock,
  TrendingUpDown,
  UserRound,
  Wallet,
} from "lucide-react";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { fmtDate } from "@/lib/dates";
import type { WalletAddressEntry } from "@/server/userSettings";

interface Props {
  /** Equity/margin ratio that marks the margin warning (user settings → env default 125). */
  marginWarningPercent?: number;
  user: { id: string; name: string; email: string; accountNo: string; createdAt: Date | string; verified: boolean };
  /** Live KYC review state — drives the Verification row. null = never submitted. */
  kyc?: { status: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED"; note: string | null } | null;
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
  etfPrincipalUsd: number;
  wallets: { asset: string; free: number; locked: number }[];
  depositUiEnabled?: boolean;
  disabledPaymentMethods?: string[];
  walletAddresses?: WalletAddressEntry[];
  onOpenVerification?: () => void;
}

/** Account overview in native shadcn structure — equity hero Card, identity
 *  Card, wallet Card. All values come from the live account metrics. */
export function AccountOverview({ user, metrics, etfPrincipalUsd, wallets, depositUiEnabled = true, disabledPaymentMethods = [], walletAddresses = [], kyc, onOpenVerification, marginWarningPercent = 125, }: Props) {
  const router = useRouter();
  const [walletOpen, setWalletOpen] = useState(false);
  const [walletMode, setWalletMode] = useState<"deposit" | "withdraw">("deposit");
  const floating = metrics.floatingPl;
  const floatingUp = floating >= 0;
  const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const walletTotal = wallets.reduce((sum, w) => sum + w.free + w.locked, 0);

  // Margin-level risk bands: below 100% the account can be margin-called,
  // below the configured warning threshold it is in the warning band
  // (user settings → env default 125%).
  const ml = metrics.marginLevel;
  const mlTone = ml == null ? "" : ml < 100 ? "text-down" : ml < marginWarningPercent ? "text-brand" : "text-up";
  const kycStatus = kyc?.status ?? "NOT_SUBMITTED";

  return (
    <div className="space-y-4">
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="min-w-0 gap-0 overflow-hidden rounded-lg py-0 shadow-none">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-border-soft px-4 py-3 sm:px-5">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                <TrendingUpDown size={16} strokeWidth={1.8} aria-hidden />
              </span>
              Portfolio
            </CardTitle>
            <div className="flex shrink-0 gap-2">
              {depositUiEnabled && (
                <Button type="button" size="sm" onClick={() => { setWalletMode("deposit"); setWalletOpen(true); }}>
                  <ArrowDownToLine size={14} strokeWidth={2} aria-hidden /> Deposit
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => { setWalletMode("withdraw"); setWalletOpen(true); }}>
                <ArrowUpFromLine size={14} strokeWidth={2} aria-hidden /> Withdraw
              </Button>
            </div>
          </CardHeader>
          <CardContent className="px-4 py-4 sm:px-5">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">Account equity</p>
                <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
                  <span className="mr-1 text-xl font-normal text-muted-foreground">$</span>{money(metrics.equity)}
                </p>
              </div>
              <div className="pb-1">
                <p className="text-xs text-muted-foreground">Floating CFD P/L</p>
                <p className={`mt-1 flex items-center gap-1 text-sm font-semibold tabular-nums ${floatingUp ? "text-up" : "text-down"}`}>
                  {floatingUp
                    ? <ArrowUpRight size={15} strokeWidth={2} aria-hidden />
                    : <ArrowDownRight size={15} strokeWidth={2} aria-hidden />}
                  {floatingUp ? "+" : "−"}${money(Math.abs(floating))}
                </p>
              </div>
            </div>
            <dl className="mt-4 grid min-w-0 grid-cols-2 gap-x-4 gap-y-4 border-t border-border-soft pt-4 sm:grid-cols-3 xl:grid-cols-4">
              <Metric label="Balance" value={money(metrics.balance)} />
              <Metric label="Spot value" value={money(metrics.spotMarketValueUsd)} />
              <Metric label="ETF principal" value={money(etfPrincipalUsd)} />
              <Metric label="Free margin" value={money(metrics.free)} />
              <Metric label="Margin used" value={money(metrics.margin)} icon={<Lock size={12} strokeWidth={1.75} aria-hidden className="shrink-0 text-brand" />} />
              <Metric label="Credit" value={money(metrics.credit)} />
              <Metric
                label="Margin level"
                value={ml != null ? `${ml.toFixed(2)}%` : "—"}
                valueClass={mlTone}
                note={ml == null ? undefined : ml < 100 ? "At risk" : ml < marginWarningPercent ? "Monitor" : "Healthy"}
              />
            </dl>
            {ml != null && ml < marginWarningPercent && (
              <p className={`mt-4 flex items-start gap-1.5 border-t border-border-soft pt-3 text-xs ${ml < 100 ? "text-down" : "text-brand"}`} role="status">
                <Info size={12} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0" />
                {ml < 100 ? "Margin call territory — reduce exposure or deposit funds." : "Approaching margin thresholds — monitor open positions."}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0 gap-0 rounded-lg py-0 shadow-none">
          <CardHeader className="border-b border-border-soft px-4 py-3 sm:px-5">
            <CardTitle className="flex items-center gap-2 text-sm">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                <UserRound size={16} strokeWidth={1.8} aria-hidden/>
              </span>
              Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 px-4 py-4 sm:px-5">
            <div className="flex items-center gap-3">
              <UserAvatar identity={user.id} name={user.name || user.email} size="lg" />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{user.name || "Trader"}</div>
                <div className="truncate text-xs text-muted-foreground">{user.email}</div>
              </div>
            </div>
            <dl className="space-y-3 border-t border-border-soft pt-3 text-sm">
              <Row label="Account Number" value={user.accountNo} />
              <Row label="Member Since" value={fmtDate(user.createdAt)} />
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Verification</dt>
                <dd className="flex items-center gap-2">
                  <KycStatusChip status={kycStatus} />
                  {(kycStatus === "NOT_SUBMITTED" || kycStatus === "REJECTED") && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto p-0 text-xs"
                      onClick={onOpenVerification}
                    >
                      {kycStatus === "REJECTED" ? "Resubmit" : "Start"}<ArrowRight size={11} strokeWidth={2} aria-hidden />
                    </Button>
                  )}
                </dd>
              </div>
              {kycStatus === "REJECTED" && kyc?.note && (
                <p className="text-xs leading-snug text-down" title={kyc.note}>
                  Reason: {kyc.note}
                </p>
              )}
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card className="gap-0 overflow-hidden rounded-lg py-0 shadow-none">
        <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border-soft px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                <Wallet size={16} strokeWidth={1.8} aria-hidden />
              </span>
            <div>
              <CardTitle className="text-sm font-semibold">Wallets</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">Available cash and reserved funds</p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-xs text-muted-foreground">Wallet total</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">{money(walletTotal)} <span className="font-normal text-muted-foreground">total</span></p>
          </div>
        </CardHeader>
        <CardContent className="px-4 py-2 sm:px-5">
          {wallets.length > 0 ? (
            <div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border-soft py-2 text-[10px] font-medium uppercase tracking-wider text-muted-foreground sm:grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_minmax(9rem,1fr)]">
                <span>Asset</span>
                <span className="hidden text-right sm:block">Locked</span>
                <span className="text-right">Available</span>
              </div>
              <ul className="divide-y divide-border-soft">
              {wallets.map((w) => (
                <li key={w.asset} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(7rem,0.7fr)_minmax(9rem,1fr)]">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <InstrumentIcon symbol={w.asset} size={24} />
                    <div className="min-w-0 leading-tight">
                      <div className="text-sm font-medium leading-none">{w.asset}</div>
                      {w.locked > 0 && (
                        <div className="mt-1 text-[11px] text-muted-foreground sm:hidden">Locked {money(w.locked)}</div>
                      )}
                    </div>
                  </div>
                  <div className="hidden text-right text-sm tabular-nums text-muted-foreground sm:block">
                    {w.locked > 0 ? money(w.locked) : "—"}
                  </div>
                  <div className="text-right text-sm font-semibold tabular-nums">
                    {money(w.free)}
                  </div>
                </li>
              ))}
              </ul>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <Wallet size={18} strokeWidth={1.75} className="text-muted-foreground" aria-hidden />
              <p className="text-sm font-medium">No wallets yet</p>
              <p className="text-xs text-muted-foreground">Fund your account to open your first wallet.</p>
            </div>
          )}
        </CardContent>
      </Card>

      <WalletModal
        open={walletOpen}
        mode={walletMode}
        depositEnabled={depositUiEnabled}
        disabledMethods={disabledPaymentMethods as ("CARD" | "BANK_TRANSFER" | "CRYPTO")[]}
        walletAddresses={walletAddresses}
        onClose={() => setWalletOpen(false)}
        onDone={() => router.refresh()}
      />
    </div>
  );
}

/** Honest KYC review state — explicit labels instead of a generic "Verified". */
function KycStatusChip({ status }: { status: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED" }) {
  const tones: Record<typeof status, string> = {
    NOT_SUBMITTED: "bg-secondary text-muted-foreground",
    PENDING: "bg-(--term-warning-bg) text-(--term-warning-fg)",
    APPROVED: "bg-(--term-success-bg) text-(--term-success-fg)",
    REJECTED: "bg-(--term-danger-bg) text-(--term-danger-fg)",
  };
  const labels: Record<typeof status, string> = {
    NOT_SUBMITTED: "Not submitted",
    PENDING: "Under review",
    APPROVED: "Verified",
    REJECTED: "Rejected",
  };
  return <Badge variant="secondary" className={tones[status]}>{labels[status]}</Badge>;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Metric({
  label,
  value,
  valueClass = "",
  icon,
  note,
}: {
  label: string;
  value: string;
  valueClass?: string;
  icon?: React.ReactNode;
  note?: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex min-w-0 items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {icon}{label}
      </dt>
      <dd className={`mt-1 whitespace-nowrap text-[clamp(0.75rem,0.9vw,0.875rem)] font-semibold tabular-nums leading-tight tracking-tight ${valueClass}`}>{value}</dd>
      {note && <dd className={`mt-1 text-[10px] font-medium ${valueClass}`}>{note}</dd>}
    </div>
  );
}
