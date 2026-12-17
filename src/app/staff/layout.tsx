// Staff area frame: side nav and mobile nav around every /staff page.

import { Suspense } from "react";
import { connection } from "next/server";
import StaffNavUI from "./nav";
import { getCurrentStaff } from "@/actions/staff";
import "../css/shell.css";
import { requireUser } from "@/lib/auth/guards";

export default function StaffLayout({ children }: LayoutProps<"/staff">) {
  return (
    <div className="shell">
      {/* Nav shows the signed-in staff member, so it streams in at request time */}
      <Suspense fallback={null}>
        <StaffNavLoader />
      </Suspense>

      <main className="shell-main">
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}

async function StaffNavLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("staff");
  const staff = await getCurrentStaff();

  return <StaffNavUI user={staff ? { fName: staff.fName, lName: staff.lName, role: "Staff" } : null} />;
}
