// Student My Events page: the student's upcoming and past club events.

import { Suspense } from "react";
import { connection } from "next/server";
import MyEventsUI from "./ui";
import { getMyEvents } from "@/actions/events";
import { schoolToday } from "@/lib/schoolDate";
import { requireUser } from "@/lib/auth/guards";

export default function MyEventsPage() {
  return (
    <Suspense fallback={null}>
      <MyEventsLoader />
    </Suspense>
  );
}

async function MyEventsLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("student");
  const events = await getMyEvents({ includeRollCall: true });

  return <MyEventsUI events={events} today={schoolToday()} rollCallLinked={!!process.env.ROLL_CALL_DATABASE_URL} />;
}
