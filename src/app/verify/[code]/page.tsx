// Verify result page: looks up a Service Portfolio by document code.

import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import VerifyShell from "../verifyShell";
import VerifyResult, { NotFound } from "./result";
import { applyPortfolioChanges, getPortfolio, getPortfolioChanges } from "@/lib/portfolio";
import { codeFromParam, normalizePortfolioCode } from "@/lib/portfolioCode";

export const metadata: Metadata = {
  title: "Verify A Service Portfolio",
  robots: { index: false, follow: false },
};

export default function VerifyCodePage({ params }: PageProps<"/verify/[code]">) {
  return (
    // No fallback: the nav reads the URL, which a dynamic route only has at request time
    <Suspense fallback={null}>
      <VerifyCodeLoader params={params} />
    </Suspense>
  );
}

// Read only, and public: shows only what the PDF already prints (name, graduation class and the
// log), never the student ID, email, coordinator emails or messages.
async function VerifyCodeLoader({ params }: { params: Promise<{ code: string }> }) {
  await connection();
  const { code: raw } = await params;
  const typed = codeFromParam(raw);
  const code = normalizePortfolioCode(typed);
  const portfolio = code ? await getPortfolio(code) : null;

  // A badly formed number and one that was never issued get the same answer, so the page does
  // not reveal which numbers are real
  if (!code || !portfolio) {
    return (
      <VerifyShell code={typed}>
        <NotFound />
      </VerifyShell>
    );
  }

  const changes = await getPortfolioChanges(portfolio.snapshot);
  return (
    <VerifyShell code={code}>
      <VerifyResult
        issued={portfolio.snapshot}
        current={applyPortfolioChanges(portfolio.snapshot, changes)}
        changes={changes}
        createdAt={portfolio.createdAt}
      />
    </VerifyShell>
  );
}
