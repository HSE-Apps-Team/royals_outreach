// Club panel frame: the fixed club name bar, side nav and mobile nav around every /club/[clubId]
// page.

import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import ClubPanelNavUI from "./nav";
import ClubContextBar from "@/app/components/clubContextBar";
import { getClubConfigById } from "@/actions/club";
import { clubLogoSrc } from "@/lib/clubLogo";
import { getClubPendingRequestCount } from "@/actions/clubRequests";
import { getClubEventsTodayCount } from "@/actions/events";
import { getCurrentUser, homeFor } from "@/lib/auth/currentUser";
import { requireClubPermit } from "@/lib/auth/guards";
import { canSee } from "@/lib/canSee";
import "../../css/shell.css";

export default function ClubPanelLayout({ children, params }: LayoutProps<"/club/[clubId]">) {
  return (
    <div className="shell">
      {/* Nav shows the signed-in user and their access to the club, so it streams in at request time */}
      <Suspense fallback={null}>
        <ClubPanelNavLoader params={params} />
      </Suspense>

      <main className="shell-main">
        {/* Which club's panel this is, so execs of several clubs don't mix them up */}
        <Suspense fallback={null}>
          <ClubContextBarLoader params={params} />
        </Suspense>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}

async function ClubPanelNavLoader({ params }: { params: Promise<{ clubId: string }> }) {
  // The Events badge counts today's events, so the nav renders at request time
  await connection();
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();

  // Signed out goes to sign in; no access to this club is a 404
  const { access: role, permissions } = await requireClubPermit(clubId);
  const [user, pendingRequests, eventsToday] = await Promise.all([
    getCurrentUser(),
    // Execs without a section get no badge for it (and can't read the count)
    canSee("requests", role, permissions) ? getClubPendingRequestCount(clubId) : 0,
    canSee("events", role, permissions) ? getClubEventsTodayCount(clubId) : 0,
  ]);
  if (!user) notFound();

  return (
    <ClubPanelNavUI
      role={role}
      permissions={permissions}
      backHref={homeFor(user)}
      userName={{ fName: user.fName, lName: user.lName }}
      pendingRequests={pendingRequests}
      eventsToday={eventsToday}
    />
  );
}

async function ClubContextBarLoader({ params }: { params: Promise<{ clubId: string }> }) {
  await connection();
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();

  // Same access check as the nav, so a user without access to the club 404s instead of erroring
  await requireClubPermit(clubId);
  const club = await getClubConfigById(clubId);
  if (!club) return null;

  return <ClubContextBar clubName={club.clubName} logoSrc={clubLogoSrc(club.clubLogoFileId)} />;
}
