// Hours Progress page: loads the club's progress data and renders it.

import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import HoursProgressUI from "./ui";
import { getClubProgress } from "@/actions/clubProgress";
import { requireClubPermit } from "@/lib/auth/guards";

export default function HoursProgressPage({ params }: PageProps<"/club/[clubId]/progress">) {
  return (
    <Suspense fallback={null}>
      <HoursProgressLoader params={params} />
    </Suspense>
  );
}

async function HoursProgressLoader({ params }: { params: Promise<{ clubId: string }> }) {
  await connection();
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();
  const { access } = await requireClubPermit(clubId, "progress");

  const progress = await getClubProgress(clubId);
  if (!progress) notFound();

  return <HoursProgressUI clubId={clubId} progress={progress} isStaff={access !== "Student"} />;
}
