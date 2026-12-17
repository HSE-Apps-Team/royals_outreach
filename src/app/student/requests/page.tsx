// My Requests page: loads the student's hour requests.

import { Suspense } from "react";
import { connection } from "next/server";
import MyRequestsUI from "./ui";
import { getMyRequests } from "@/actions/hours";
import { schoolToday } from "@/lib/schoolDate";
import { requireUser } from "@/lib/auth/guards";

export default function MyRequestsPage() {
  return (
    <Suspense fallback={null}>
      <MyRequestsLoader />
    </Suspense>
  );
}

async function MyRequestsLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("student");
  const requests = await getMyRequests();

  return <MyRequestsUI requests={requests} today={schoolToday()} />;
}
