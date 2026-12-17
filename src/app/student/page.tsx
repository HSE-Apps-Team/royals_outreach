// Student dashboard page: loads the student, clubs, requests, sign-ups and events in parallel.

import { Suspense } from "react";
import { connection } from "next/server";
import StudentHomeUI from "./ui";
import { getCurrentStudent, getMyRollCallClubs } from "@/actions/student";
import { getGoalProgress, getMyRequests } from "@/actions/hours";
import { getMyUpcomingSignUps } from "@/actions/opportunities";
import { getMyEvents } from "@/actions/events";
import { schoolToday } from "@/lib/schoolDate";

export default function StudentHomePage() {
  return (
    <Suspense fallback={null}>
      <StudentHomeLoader />
    </Suspense>
  );
}

async function StudentHomeLoader() {
  // TODO: reading the session makes this request-time once auth is added
  await connection();
  const [student, clubs, rollCallClubs, requests, signUps, events] = await Promise.all([
    getCurrentStudent(),
    getGoalProgress(),
    getMyRollCallClubs(),
    getMyRequests(),
    getMyUpcomingSignUps(),
    getMyEvents(),
  ]);

  return (
    <StudentHomeUI
      student={student}
      clubs={clubs}
      rollCallClubs={rollCallClubs}
      requests={requests}
      signUps={signUps}
      events={events}
      today={schoolToday()}
    />
  );
}
