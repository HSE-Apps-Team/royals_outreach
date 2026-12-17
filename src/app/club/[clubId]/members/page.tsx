// Manage Members page: loads the roster, groups and student list in parallel and renders the
// members UI.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import ManageMembersUI from "./ui";
import { getClubConfigById } from "@/actions/club";
import { getClubGroups, getClubMembers, getStudentListInfo } from "@/actions/members";
import { requireClubPermit } from "@/lib/auth/guards";

export default function ManageMembersPage({ params }: PageProps<"/club/[clubId]/members">) {
  return (
    <Suspense fallback={null}>
      <ManageMembersLoader params={params} />
    </Suspense>
  );
}

async function ManageMembersLoader({ params }: { params: Promise<{ clubId: string }> }) {
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();
  await requireClubPermit(clubId, "members");

  const [club, members, groups, studentList] = await Promise.all([
    getClubConfigById(clubId),
    getClubMembers(clubId),
    getClubGroups(clubId),
    getStudentListInfo(clubId),
  ]);
  if (!club) notFound();

  return (
    <ManageMembersUI
      clubId={clubId}
      clubName={club.clubName}
      initialMembers={members}
      groups={groups}
      studentList={studentList}
    />
  );
}
