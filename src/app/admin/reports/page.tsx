// Admin Reports page: loads report data on the server and hands it to the Reports UI.

import { Suspense } from "react";
import { connection } from "next/server";
import ReportsUI from "./ui";
import { getReportFilters } from "@/actions/reports";
import { requireUser } from "@/lib/auth/guards";

export default function AdminReportsPage() {
  return (
    <Suspense fallback={null}>
      <AdminReportsLoader />
    </Suspense>
  );
}

async function AdminReportsLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("admin");
  const filters = await getReportFilters();

  return <ReportsUI filters={filters} rollCallLinked={!!process.env.ROLL_CALL_DATABASE_URL} />;
}
