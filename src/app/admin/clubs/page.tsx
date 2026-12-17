// Admin All Clubs page: loads every club and staff member and renders the shared club directory.

import { Suspense } from "react";
import { connection } from "next/server";
import AllClubsView from "@/app/components/allClubsView";
import { getAllClubs, getAllStaff } from "@/actions/clubDirectory";
import { requireUser } from "@/lib/auth/guards";

export default function AdminAllClubsPage() {
  return (
    <Suspense fallback={null}>
      <AdminAllClubsLoader />
    </Suspense>
  );
}

async function AdminAllClubsLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("admin");
  const [clubs, staff] = await Promise.all([getAllClubs(), getAllStaff()]);

  return <AllClubsView clubs={clubs} staff={staff} admin />;
}
