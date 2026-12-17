// Exec And Roles page: loads the club's roles and members, then renders the role editor.

import { Suspense } from "react";
import { notFound } from "next/navigation";
import ExecRolesUI from "./ui";
import { getClubConfigById } from "@/actions/club";
import { getClubMembers } from "@/actions/members";
import { getClubRoles } from "@/actions/roles";
import { requireClubPermit } from "@/lib/auth/guards";

export default function ExecRolesPage({ params }: PageProps<"/club/[clubId]/roles">) {
  return (
    <Suspense fallback={null}>
      <ExecRolesLoader params={params} />
    </Suspense>
  );
}

async function ExecRolesLoader({ params }: { params: Promise<{ clubId: string }> }) {
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();
  const { access, permissions } = await requireClubPermit(clubId, "roles");

  const [club, roles, members] = await Promise.all([getClubConfigById(clubId), getClubRoles(clubId), getClubMembers(clubId)]);
  if (!club) notFound();

  return (
    <ExecRolesUI
      clubId={clubId}
      clubName={club.clubName}
      initialRoles={roles}
      members={members}
      // A club exec editing roles can only give out what their own role has
      grantable={access === "Student" ? permissions : null}
    />
  );
}
