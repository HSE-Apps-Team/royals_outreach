// Club Export page: staff and admins download the club's data. Loads the Custom Report filters;
// each export reads its data when its button is pressed.

import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import ClubExportUI from "./ui";
import { getClubConfigById } from "@/actions/club";
import { getClubExportFilters } from "@/actions/clubExport";
import { requireClubPermit } from "@/lib/auth/guards";

export default function ClubExportPage({ params }: PageProps<"/club/[clubId]/export">) {
  return (
    <Suspense fallback={null}>
      <ClubExportLoader params={params} />
    </Suspense>
  );
}

async function ClubExportLoader({ params }: { params: Promise<{ clubId: string }> }) {
  await connection();
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();
  // Club execs never see Export, so they get a 404
  await requireClubPermit(clubId, "export");

  const [club, filters] = await Promise.all([getClubConfigById(clubId), getClubExportFilters(clubId)]);
  if (!club) notFound();

  return <ClubExportUI clubId={clubId} clubName={club.clubName} filters={filters} />;
}
