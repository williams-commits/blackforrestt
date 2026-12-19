import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AccountBar } from "@/components/trade/AccountBar";
import { MobileTabBar } from "@/components/trade/MobileTabBar";
import { SpotClient } from "@/components/trade/SpotClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Spot Trading",
  description: "Buy and sell spot assets and manage your holdings.",
  robots: { index: false, follow: false },
};

export default async function SpotPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  return (
    <div className="terminal-ui market-premium-backdrop flex min-h-dvh flex-col bg-canvas">
      <AccountBar current="spot" />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-360 flex-1 px-3 py-4 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:px-5 sm:py-6 md:pb-6"
      >
        <SpotClient />
      </main>
      <MobileTabBar />
    </div>
  );
}
