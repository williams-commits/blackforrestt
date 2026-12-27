import type { Metadata } from "next";
import { WalletActionPage } from "@/components/account/WalletActionPage";
import { currentBrandProfile } from "@/lib/branding";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const brand = await currentBrandProfile();
  return {
    title: `Withdrawal — Account — ${brand.name}`,
    description: "Request a withdrawal from your account balance.",
    robots: { index: false, follow: false },
  };
}

export default function WithdrawalPage() {
  return <WalletActionPage mode="withdraw" />;
}
