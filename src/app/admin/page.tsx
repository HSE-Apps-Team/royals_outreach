// Admin home: this school year's totals, hours by month, the school goal and the leaderboards.

import { Suspense } from "react";
import { connection } from "next/server";
import AdminHomeUI from "./ui";
import { getCurrentAdmin } from "@/actions/admin";
import { getAdminHome } from "@/actions/adminHome";
import { fullName } from "@/lib/personName";
import { requireUser } from "@/lib/auth/guards";

export default function AdminHomePage() {
  return (
    <Suspense fallback={null}>
      <AdminHomeLoader />
    </Suspense>
  );
}

async function AdminHomeLoader() {
  // Reads the signed-in user and today's date (which decides the school year), so this renders
  // at request time
  await connection();
  await requireUser("admin");
  const [admin, home] = await Promise.all([getCurrentAdmin(), getAdminHome()]);

  return <AdminHomeUI adminName={admin ? fullName(admin) : ""} home={home} />;
}
