// Club Look Up Students page: loads this club's members and renders the lookup.

import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import ClubLookupUI from "./ui";
import { getClubLookup } from "@/actions/clubLookup";
import { requireClubPermit } from "@/lib/auth/guards";

export default function ClubLookupPage({ params }: PageProps<"/club/[clubId]/lookup">) {
  return (
    <Suspense fallback={null}>
      <ClubLookupLoader params={params} />
    </Suspense>
  );
}

async function ClubLookupLoader({ params }: { params: Promise<{ clubId: string }> }) {
  await connection();
  const clubId = Number((await params).clubId);
  if (!Number.isInteger(clubId)) notFound();
  await requireClubPermit(clubId, "lookup");

  const lookup = await getClubLookup(clubId);
  if (!lookup) notFound();

  return <ClubLookupUI lookup={lookup} />;
}
