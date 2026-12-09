"use client";

import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, ChartNoAxesCombined, ChevronDown, LogOut, Menu, Settings, Shield, Sun, User } from "lucide-react";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import { useForexStore } from "@/lib/store";
import { TradeSearchButton } from "@/components/GlobalSearchPalette";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { TerminalNotifications } from "./TerminalNotifications";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme } from "@/components/ThemeProvider";
import { Logo } from "./Logo";
import { WalletModal } from "@/components/account/WalletModal";
import { WorkspaceNavigation } from "@/components/WorkspaceNavigation";
import type { WalletAddressEntry } from "@/server/userSettings";
import { UserAvatar } from "@/components/ui/UserAvatar";

interface Props {
  depositUiEnabled?: boolean;
  disabledPaymentMethods?: string[];
  walletAddresses?: WalletAddressEntry[];
}

/** Compact workspace and account actions; market and account summaries live in the footer. */
export function AccountBar({
  depositUiEnabled = true,
  disabledPaymentMethods = [],
  walletAddresses = [],
}: Props) {
  const account = useForexStore((s) => s.account);
  const { data: session } = useSession();
  const { theme } = useTheme();
  const router = useRouter();
  const [walletOpen, setWalletOpen] = useState(false);
  const [walletMode, setWalletMode] = useState<"deposit" | "withdraw">("deposit");

  const userName = session?.user?.name ?? session?.user?.email ?? "Trader";
  const userIdentity = session?.user?.id ?? session?.user?.email ?? userName;
  const showAdmin = session?.user?.role === "admin";

  return (
    <header className="relative z-40 flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border-soft bg-canvas px-2 py-1 shadow-panel lg:px-3">
      <div className="flex min-w-0 shrink-0 items-center gap-1">
        <WorkspaceMenu showAdmin={showAdmin} />
        <div className="flex items-center gap-2">
          <Logo inverted={theme === "dim"} />
          <WorkspaceNavigation
            current="trade"
            showAdmin={showAdmin}
            className="hidden shrink-0 xl:flex"
          />
        </div>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
        <TradeSearchButton className="bg-panel" size="md" />
        <TerminalNotifications />
        <span className="hidden sm:block">
          <ThemeToggle className="size-10 rounded-lg bg-panel" />
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Open account menu"
              className="flex h-10 items-center gap-2 rounded-lg bg-panel-2 px-1.5 transition-colors duration-150 hover:bg-panel focus-visible:outline-2 focus-visible:outline-brand sm:px-2"
            >
              <UserAvatar
                identity={userIdentity}
                name={userName}
                size="md"
                className="transition-transform duration-150 in-data-[state=open]:scale-105"
              />
              <span className="hidden min-w-0 text-left xl:block">
                <span className="block max-w-28 truncate text-xs font-semibold leading-tight">{userName}</span>
                <span className="block text-(length:--term-text-2xs) tnum leading-tight text-text-faint">{account?.accountNo ?? "—"}</span>
              </span>
              <span className="hidden sm:block"><ChevronMenuIcon /></span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64 rounded-xl p-0 text-xs shadow-xl sm:w-72">
            <div className="bg-panel-2/50 px-3 py-2.5 sm:px-4 sm:py-3.5">
              <div className="flex items-center gap-2.5 sm:gap-3">
                <UserAvatar identity={userIdentity} name={userName} size="lg" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{userName}</div>
                  <div className="truncate text-(length:--term-text-2xs) text-text-faint">{session?.user?.email}</div>
                </div>
                {showAdmin && (
                  <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-(length:--term-text-2xs) font-semibold uppercase text-brand">Admin</span>
                )}
              </div>
              <div className="mt-2 flex items-center gap-2 border-t border-border-soft pt-1.5 sm:mt-2.5 sm:pt-2">
                <span className="text-(length:--term-text-2xs) uppercase tracking-wide text-text-faint">Account</span>
                <span className="text-(length:--term-text-2xs) tnum font-medium">{account?.accountNo ?? "—"}</span>
              </div>
            </div>

            <div className="p-1 sm:p-1.5">
              <MenuGroupLabel>Money</MenuGroupLabel>
              {depositUiEnabled && (
                <MenuAction
                  icon={<DepositIcon />}
                  label="Deposit"
                  hint="Fund your account"
                  onSelect={() => { setWalletMode("deposit"); setWalletOpen(true); }}
                />
              )}
              <MenuAction
                icon={<WithdrawIcon />}
                label="Withdraw"
                hint="Request a payout"
                onSelect={() => { setWalletMode("withdraw"); setWalletOpen(true); }}
              />

              <MenuGroupLabel>Account</MenuGroupLabel>
              <MenuLink href="/account" icon={<AccountIcon />} label="My Account" />
              <MenuLink href="/account?tab=settings" icon={<SettingsIcon />} label="Settings" />
              {showAdmin && (
                <>
                  <MenuGroupLabel>Operations</MenuGroupLabel>
                  <MenuLink href="/admin" icon={<AdminIcon />} label="Admin Console" />
                </>
              )}
            </div>

            <div className="flex items-center gap-2 bg-panel-2/40 px-3 py-1.5 text-xs text-text sm:hidden sm:gap-3 sm:px-4 sm:py-2">
              <span className="text-text-muted"><ThemeIcon /></span>
              <span className="flex-1 font-medium">Dim mode</span>
              <ThemeToggle className="bg-canvas" />
            </div>

            <div className="p-1 sm:p-1.5">
              {session?.user ? (
                <DropdownMenuItem
                  variant="destructive"
                  className="gap-2.5 rounded-md px-2.5 py-1.5 text-xs text-down transition-colors duration-150 hover:bg-down/10 focus:bg-down/10 focus:text-down sm:gap-3 sm:px-3 sm:py-2"
                  onSelect={() => { void signOut({ redirect: false }).then(() => { window.location.assign("/login"); }); }}
                >
                  <SignOutIcon />
                  <span className="font-medium">Sign out</span>
                </DropdownMenuItem>
              ) : (
                <MenuLink href="/login" icon={<SignOutIcon />} label="Sign in" />
              )}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <WalletModal
        open={walletOpen}
        mode={walletMode}
        depositEnabled={depositUiEnabled}
        disabledMethods={disabledPaymentMethods as ("CARD" | "BANK_TRANSFER" | "CRYPTO")[]}
        walletAddresses={walletAddresses}
        onClose={() => setWalletOpen(false)}
        onDone={() => router.refresh()}
      />
    </header>
  );
}

function WorkspaceMenu({ showAdmin }: { showAdmin: boolean }) {
  return (
    <div className="hidden md:block xl:hidden">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Open workspace navigation"
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-panel text-text-muted transition-colors hover:bg-panel-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
          >
            <Menu size={16} strokeWidth={2} aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuLabel>Workspace</DropdownMenuLabel>
          <MenuLink href="/markets" icon={<ChartNoAxesCombined size={14} strokeWidth={2} aria-hidden />} label="Markets" />
          <MenuLink href="/trade" icon={<ArrowLeftRight size={14} strokeWidth={2} aria-hidden />} label="Trade" />
          <MenuLink href="/account" icon={<AccountIcon />} label="Account" />
          {showAdmin && <MenuLink href="/admin" icon={<AdminIcon />} label="Admin console" />}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// ── Dropdown menu helpers (Radix items with the terminal look) ───────────────

function MenuGroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-2.5 pb-0.5 pt-1.5 text-(length:--term-text-2xs) font-semibold uppercase tracking-wider text-text-faint first:pt-1 sm:px-3 sm:pb-1 sm:pt-2.5 first:sm:pt-1.5">
      {children}
    </div>
  );
}

function MenuAction({
  icon,
  label,
  hint,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onSelect: () => void;
}) {
  return (
    <DropdownMenuItem
      className="group gap-2.5 rounded-md px-2.5 py-1.5 text-xs text-text transition-colors duration-150 hover:bg-panel-2 focus:bg-panel-2 focus:text-text sm:gap-3 sm:px-3 sm:py-2"
      onSelect={onSelect}
    >
      <span className="text-text-muted transition-colors duration-150 group-hover:text-text">{icon}</span>
      <span className="flex-1">
        <span className="font-medium block">{label}</span>
        {hint && <span className="text-(length:--term-text-2xs) text-text-faint max-sm:hidden">{hint}</span>}
      </span>
    </DropdownMenuItem>
  );
}

function MenuLink({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <DropdownMenuItem asChild className="group gap-2.5 rounded-md px-2.5 py-1.5 text-xs text-text transition-colors duration-150 hover:bg-panel-2 focus:bg-panel-2 focus:text-text sm:gap-3 sm:px-3 sm:py-2">
      <Link href={href}>
        <span className="text-text-muted transition-colors duration-150 group-hover:text-text">{icon}</span>
        <span className="font-medium">{label}</span>
      </Link>
    </DropdownMenuItem>
  );
}

// ── Icons ────────────────────────────────────────────────────────────────────

const ic = "w-3.5 h-3.5";

function DepositIcon() {
  return <ArrowDownToLine size={14} strokeWidth={2} aria-hidden className={ic} />;
}
function WithdrawIcon() {
  return <ArrowUpFromLine size={14} strokeWidth={2} aria-hidden className={ic} />;
}
function AccountIcon() {
  return <User size={14} strokeWidth={2} aria-hidden className={ic} />;
}
function SettingsIcon() {
  return <Settings size={14} strokeWidth={2} aria-hidden className={ic} />;
}
function AdminIcon() {
  return <Shield size={14} strokeWidth={2} aria-hidden className={ic} />;
}
function ThemeIcon() {
  return <Sun size={14} strokeWidth={2} aria-hidden className={ic} />;
}
function ChevronMenuIcon() {
  return <ChevronDown size={12} strokeWidth={2.5} aria-hidden className="shrink-0 text-text-muted" />;
}
function SignOutIcon() {
  return <LogOut size={14} strokeWidth={2} aria-hidden className={ic} />;
}
