// Goal Progress page: loads the student's progress in each club.

import { Suspense } from "react";
import { connection } from "next/server";
import GoalProgressUI from "./ui";
import { getGoalProgress } from "@/actions/hours";
import { requireUser } from "@/lib/auth/guards";

export default function GoalProgressPage() {
  return (
    <Suspense fallback={null}>
      <GoalProgressLoader />
    </Suspense>
  );
}

async function GoalProgressLoader() {
  // Reads the signed-in user, so this renders at request time
  await connection();
  await requireUser("student");
  const clubs = await getGoalProgress();

  return <GoalProgressUI clubs={clubs} />;
}
