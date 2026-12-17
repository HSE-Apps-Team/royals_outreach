// Export Portfolio page: loads the clubs the student can include and renders the export form.

import { Suspense } from "react";
import { connection } from "next/server";
import ExportPortfolioUI from "./ui";
import { getExportOptions } from "@/actions/portfolio";
import { requireUser } from "@/lib/auth/guards";

export default function ExportPortfolioPage() {
  return (
    <Suspense fallback={null}>
      <ExportPortfolioLoader />
    </Suspense>
  );
}

async function ExportPortfolioLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("student");
  const { clubs, totalHours } = await getExportOptions();

  return <ExportPortfolioUI clubs={clubs} totalHours={totalHours} />;
}
