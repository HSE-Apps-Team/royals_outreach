// Student My Events page: the student's upcoming and past club events.

import { Suspense } from "react";
import { connection } from "next/server";
import MyEventsUI from "./ui";
import { getMyEvents } from "@/actions/events";
import { schoolToday } from "@/lib/schoolDate";

export default function MyEventsPage() {
  return (
    <Suspense fallback={null}>
      <MyEventsLoader />
    </Suspense>
  );
}

async function MyEventsLoader() {
  // TODO: reading the session makes this request-time once auth is added
  await connection();
  const events = await getMyEvents({ includeRollCall: true });

  return <MyEventsUI events={events} today={schoolToday()} rollCallLinked={!!process.env.ROLL_CALL_DATABASE_URL} />;
}
