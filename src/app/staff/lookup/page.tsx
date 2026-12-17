// Staff Look Up Students page: loads the student index and renders the shared lookup view.

import { Suspense } from "react";
import { connection } from "next/server";
import StudentLookupView from "@/app/components/studentLookupView";
import { getStudentIndex } from "@/actions/studentLookup";
import { schoolToday } from "@/lib/schoolDate";
import { requireUser } from "@/lib/auth/guards";

export default function StaffLookupPage() {
  return (
    <Suspense fallback={null}>
      <StaffLookupLoader />
    </Suspense>
  );
}

async function StaffLookupLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("staff");
  const students = await getStudentIndex();

  return (
    <StudentLookupView students={students} today={schoolToday()} rollCallLinked={!!process.env.ROLL_CALL_DATABASE_URL} />
  );
}
