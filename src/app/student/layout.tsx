// Student area frame: side nav and mobile nav around every /student page.

import { Suspense } from "react";
import { connection } from "next/server";
import StudentNavUI from "./nav";
import { getCurrentStudent } from "@/actions/student";
import { getMyPendingRequestCount } from "@/actions/hours";
import { getMyEventsTodayCount } from "@/actions/events";
import "../css/shell.css";
import { requireUser } from "@/lib/auth/guards";

export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return (
    <div className="shell">
      {/* Nav shows the signed-in student, so it streams in at request time */}
      <Suspense fallback={null}>
        <StudentNavLoader />
      </Suspense>

      <main className="shell-main">
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}

async function StudentNavLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("student");
  const [student, pendingRequests, eventsToday] = await Promise.all([
    getCurrentStudent(),
    getMyPendingRequestCount(),
    getMyEventsTodayCount(),
  ]);

  return (
    <StudentNavUI
      user={student ? { fName: student.fName, lName: student.lName, role: "Student" } : null}
      pendingRequests={pendingRequests}
      eventsToday={eventsToday}
    />
  );
}
