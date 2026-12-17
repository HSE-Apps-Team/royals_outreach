import "server-only";
import { and, desc, eq, gte, lte, sum } from "drizzle-orm";
import { db } from "@/db";
import { clubData, loggedHours, schoolSettings } from "@/db/schema";
import { roundHours } from "@/lib/formatHours";
import { rangeBounds } from "@/lib/reports";
import { schoolToday } from "@/lib/schoolDate";

// The Club Leaderboard, shared by the admin home and (when an admin makes it Public) the public
// homepage. Both rank this school year's approved logged hours, so they always agree.

export type LeaderRow = { id: number; rank: number; name: string; hours: number };

/** Cache tag for the public homepage's copy; the Public switch expires it. */
export const CLUB_LEADERBOARD_TAG = "club-leaderboard";

export const LEADERBOARD_SIZE = 5;

// Competition ranking (1, 2, 2, 4) on rows already sorted highest first
export const withRanks = <T extends { hours: number }>(rows: T[]): (T & { rank: number })[] => {
  let rank = 0;
  return rows.map((row, i) => {
    if (i === 0 || row.hours !== rows[i - 1].hours) rank = i + 1;
    return { ...row, rank };
  });
};

/** This school year (Aug 1 to Jul 31): approved logged hours dated in it. */
export const schoolYearHours = (today = schoolToday()) => {
  const { from, to } = rangeBounds("This School Year", today);
  return {
    from: from!,
    to: to!,
    where: and(eq(loggedHours.status, "Approved"), gte(loggedHours.date, from!), lte(loggedHours.date, to!)),
  };
};

// Top clubs by approved hours this school year. Deleted clubs keep their students' hours but
// leave the leaderboard.
export async function getClubLeaderboard(limit = LEADERBOARD_SIZE): Promise<LeaderRow[]> {
  const hours = sum(loggedHours.hours).mapWith(Number);
  const rows = await db
    .select({ id: clubData.clubId, name: clubData.clubName, hours })
    .from(loggedHours)
    .innerJoin(clubData, eq(clubData.clubId, loggedHours.clubId))
    .where(and(schoolYearHours().where, eq(clubData.isDeleted, false)))
    .groupBy(clubData.clubId, clubData.clubName)
    .orderBy(desc(hours), clubData.clubName)
    .limit(limit);

  return withRanks(rows.map((c) => ({ id: c.id, name: c.name ?? "", hours: roundHours(c.hours) })));
}

/** The admin's Public switch; on until an admin turns it off. */
export async function isLeaderboardPublic(): Promise<boolean> {
  const [row] = await db
    .select({ leaderboardPublic: schoolSettings.leaderboardPublic })
    .from(schoolSettings)
    .where(eq(schoolSettings.id, 1));
  return row?.leaderboardPublic ?? true;
}
