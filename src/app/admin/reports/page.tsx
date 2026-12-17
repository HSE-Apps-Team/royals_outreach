// Admin Reports page: loads report data on the server and hands it to the Reports UI.

import { Suspense } from "react";
import { connection } from "next/server";
import ReportsUI from "./ui";
import { getReportFilters } from "@/actions/reports";

export default function AdminReportsPage() {
  return (
    <Suspense fallback={null}>
      <AdminReportsLoader />
    </Suspense>
  );
}

async function AdminReportsLoader() {
  // TODO: reading the session makes this request-time once auth is added
  await connection();
  const filters = await getReportFilters();

  return <ReportsUI filters={filters} rollCallLinked={!!process.env.ROLL_CALL_DATABASE_URL} />;
}
