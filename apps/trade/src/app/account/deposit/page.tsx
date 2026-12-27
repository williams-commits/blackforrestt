import type { Metadata } from "next";
import { WalletActionPage } from "@/components/account/WalletActionPage";
import { currentBrandProfile } from "@/lib/branding";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const brand = await currentBrandProfile();
  return {
    title: `Deposit — Account — ${brand.name}`,
    description: "Create a deposit request for finance review.",
    robots: { index: false, follow: false },
  };
}

export default function DepositPage() {
  return <WalletActionPage mode="deposit" />;
}
