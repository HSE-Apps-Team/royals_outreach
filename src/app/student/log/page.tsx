// Log Hours page: loads the clubs and categories the student can log in.

import { Suspense } from "react";
import { connection } from "next/server";
import LogHoursUI from "./ui";
import { getLogHoursClubs } from "@/actions/hours";
import { schoolToday } from "@/lib/schoolDate";
import { requireUser } from "@/lib/auth/guards";

export default function LogHoursPage() {
  return (
    <Suspense fallback={null}>
      <LogHoursLoader />
    </Suspense>
  );
}

async function LogHoursLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("student");
  const clubs = await getLogHoursClubs();

  return <LogHoursUI clubs={clubs} today={schoolToday()} />;
}
