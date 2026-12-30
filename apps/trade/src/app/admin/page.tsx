import { redirect } from "next/navigation";
import { AdminError, requireAdminContext } from "@/server/admin";
import { AdminWorkspace } from "@/components/admin/AdminWorkspace";
import { simplePaymentApproval } from "@/server/payments";

export const dynamic = "force-dynamic";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admin Console",
  description: "Operations console for platform administrators.",
  robots: { index: false, follow: false },
}


export default async function AdminPage() {
  let context;
  try {
    context = await requireAdminContext("ADMIN_DASHBOARD");
  } catch (error) {
    if (error instanceof AdminError && error.status === 401) redirect("/login?callbackUrl=/admin");
    if (error instanceof AdminError && error.status === 403) redirect("/account?admin=forbidden");
    throw error;
  }
  // Live vs simulation — an ops console should never make you guess.
  const isSimulation = process.env.MARKET_DATA_MODE !== "live";

  return (
    <div className="flat-ui terminal-ui min-h-screen">
      <main id="main-content" tabIndex={-1} className="w-full min-w-0">
        <AdminWorkspace permissions={context.permissions} simpleApproval={simplePaymentApproval()} isSimulation={isSimulation} />
      </main>
    </div>
  );
}
