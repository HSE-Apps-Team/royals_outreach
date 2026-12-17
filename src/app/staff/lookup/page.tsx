// Staff Look Up Students page: loads the student index and renders the shared lookup view.

import { Suspense } from "react";
import { connection } from "next/server";
import StudentLookupView from "@/app/components/studentLookupView";
import { getStudentIndex } from "@/actions/studentLookup";
import { schoolToday } from "@/lib/schoolDate";

export default function StaffLookupPage() {
  return (
    <Suspense fallback={null}>
      <StaffLookupLoader />
    </Suspense>
  );
}

async function StaffLookupLoader() {
  // TODO: reading the session makes this request-time once auth is added
  await connection();
  const students = await getStudentIndex();

  return (
    <StudentLookupView students={students} today={schoolToday()} rollCallLinked={!!process.env.ROLL_CALL_DATABASE_URL} />
  );
}
