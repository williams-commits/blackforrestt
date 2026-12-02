import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftRight, ChartNoAxesCombined } from "lucide-react";
import { Button } from "@/components/ui/Button";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-6 py-16">
      <section className="mx-auto flex w-full max-w-md flex-col items-center text-center">
        <div
          aria-hidden="true"
          className="mb-6 flex size-12 items-center justify-center rounded-xl bg-panel-2 text-brand"
        >
          <ChartNoAxesCombined />
        </div>
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-brand">
          Error 404
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-text">
          Page not found
        </h1>
        <p className="mt-2 max-w-sm text-sm leading-6 text-text-muted">
          We couldn&apos;t find that page. It may have moved, or the address may be incorrect.
        </p>
        <Button asChild className="mt-7">
          <Link href="/trade">
            <ArrowLeftRight aria-hidden="true" data-icon="inline-start" />
            Return to Trade
          </Link>
        </Button>
      </section>
    </main>
  );
}
