// Public Verify page: enter a Service Portfolio document code to check it.

import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import VerifyShell from "./verifyShell";
import { normalizePortfolioCode } from "@/lib/portfolioCode";

export const metadata: Metadata = {
  title: "Verify A Service Portfolio",
  robots: { index: false, follow: false },
};

export default function VerifyPage({ searchParams }: PageProps<"/verify">) {
  return (
    <Suspense fallback={<VerifyShell />}>
      <VerifyLookup searchParams={searchParams} />
    </Suspense>
  );
}

// The lookup form sends ?code= when JavaScript is off; send it on to the result page
async function VerifyLookup({ searchParams }: { searchParams: PageProps<"/verify">["searchParams"] }) {
  const { code } = await searchParams;
  const typed = (Array.isArray(code) ? code[0] : code)?.trim();
  if (typed) redirect(`/verify/${encodeURIComponent(normalizePortfolioCode(typed) ?? typed)}`);

  return <VerifyShell />;
}
