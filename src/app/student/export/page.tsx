// Export Portfolio page: loads the clubs the student can include and renders the export form.

import { Suspense } from "react";
import { connection } from "next/server";
import ExportPortfolioUI from "./ui";
import { getExportOptions } from "@/actions/portfolio";

export default function ExportPortfolioPage() {
  return (
    <Suspense fallback={null}>
      <ExportPortfolioLoader />
    </Suspense>
  );
}

async function ExportPortfolioLoader() {
  // TODO: reading the session makes this request-time once auth is added
  await connection();
  const { clubs, totalHours } = await getExportOptions();

  return <ExportPortfolioUI clubs={clubs} totalHours={totalHours} />;
}
