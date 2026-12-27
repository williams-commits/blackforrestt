import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AccountBar } from "@/components/trade/AccountBar";
import { MobileTabBar } from "@/components/trade/MobileTabBar";
import type { PaymentMethod } from "@/server/paymentMethodDetails";
import { resolveUserId } from "@/server/db";
import { resolveUserSettings } from "@/server/userSettings";
import { WalletRequestForm } from "./WalletRequestForm";

type WalletMode = "deposit" | "withdraw";

export async function WalletActionPage({ mode }: { mode: WalletMode }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const userId = await resolveUserId(session.user.id);
  const settings = await resolveUserSettings(userId);
  if (mode === "deposit" && !settings.deposits.uiEnabled) redirect("/account");

  const disabledMethods = (["CARD", "BANK_TRANSFER", "CRYPTO"] as PaymentMethod[]).filter(
    (method) => !settings.deposits.allowedMethods.includes(method),
  );

  return (
    <div className="terminal-ui flex min-h-dvh flex-col bg-canvas">
      <AccountBar current="account" sticky depositUiEnabled={settings.deposits.uiEnabled} />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-360 flex-1 px-3 py-5 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:px-5 sm:py-7 md:pb-8"
      >
        <WalletRequestForm
          key={mode}
          mode={mode}
          depositEnabled={settings.deposits.uiEnabled}
          disabledMethods={disabledMethods}
          walletAddresses={settings.deposits.walletAddresses}
        />
      </main>
      <MobileTabBar />
    </div>
  );
}
