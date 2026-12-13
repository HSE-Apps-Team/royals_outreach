// Club panel frame: the fixed club name bar, side nav and mobile nav around every /club/[clubId]
// page.

import { Suspense } from "react";
import { connection } from "next/server";
import ClubPanelNavUI from "./nav";
import ClubContextBar from "@/app/components/clubContextBar";
import { getClubConfigById } from "@/actions/club";
import { clubLogoSrc } from "@/lib/clubLogo";
import { getClubPendingRequestCount } from "@/actions/clubRequests";
import { getClubEventsTodayCount } from "@/actions/events";
import "../../css/shell.css";

export default function ClubPanelLayout({ children, params }: LayoutProps<"/club/[clubId]">) {
  return (
    <div className="shell">
      {/* Nav reads the club id from the URL, so it streams in at request time */}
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
  const [pendingRequests, eventsToday] = Number.isInteger(clubId)
    ? await Promise.all([getClubPendingRequestCount(clubId), getClubEventsTodayCount(clubId)])
    : [0, 0];

  return <ClubPanelNavUI pendingRequests={pendingRequests} eventsToday={eventsToday} />;
}

async function ClubContextBarLoader({ params }: { params: Promise<{ clubId: string }> }) {
  await connection();
  const clubId = Number((await params).clubId);
  // A missing or deleted club has no bar; the page itself 404s
  const club = Number.isInteger(clubId) ? await getClubConfigById(clubId) : null;
  if (!club) return null;

  return <ClubContextBar clubName={club.clubName} logoSrc={clubLogoSrc(club.clubLogoFileId)} />;
}
