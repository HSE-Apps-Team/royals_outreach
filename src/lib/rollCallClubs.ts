import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { rollCallDb } from "@/db/rollCall";
import { clubData, clubMemberGroups, studentClubGroupAssignment, studentClubMembership } from "@/db/schema";

// A student's Royal Roll Call clubs, read from its database (read only). Plain server code so
// Student Home and Look Up Students can share it; the server actions are the entry points.

/** One of the student's Royal Roll Call clubs. Its ID only means something in Royal Roll Call. */
export type RollCallClub = {
  clubId: number;
  clubName: string;
  isExec: boolean;
  /** Always true without includeInactive. */
  isActive: boolean;
  /** The student's member groups in this club, e.g. "Freshmen, Tutors", or null when they are in none. */
  groupName: string | null;
};

const IS_ACTIVE = sql<boolean>`coalesce(${studentClubMembership.membership_status}, true)`;

// The student's active Royal Roll Call clubs (inactive ones too with includeInactive), by club
// name. Deleted clubs are left out. Empty when Royal Roll Call is not set up or cannot be reached,
// so the page still loads.
export const getRollCallClubsFor = async (
  studentId: number,
  { includeInactive = false } = {},
): Promise<RollCallClub[]> => {
  if (!rollCallDb) return [];
  try {
    const clubs = await rollCallDb
      .select({
        clubId: clubData.clubId,
        clubName: clubData.clubName,
        isExec: studentClubMembership.is_exec,
        isActive: IS_ACTIVE,
      })
      .from(studentClubMembership)
      .innerJoin(clubData, eq(clubData.clubId, studentClubMembership.clubId))
      .where(
        and(
          eq(studentClubMembership.studentId, studentId),
          includeInactive ? undefined : IS_ACTIVE,
          eq(clubData.isDeleted, false),
        ),
      )
      .orderBy(asc(clubData.clubName));
    if (clubs.length === 0) return [];

    const groups = await rollCallDb
      .select({ clubId: clubMemberGroups.clubId, groupName: clubMemberGroups.groupName })
      .from(studentClubGroupAssignment)
      .innerJoin(clubMemberGroups, eq(clubMemberGroups.groupId, studentClubGroupAssignment.groupId))
      .where(
        and(
          eq(studentClubGroupAssignment.studentId, studentId),
          inArray(clubMemberGroups.clubId, clubs.map((c) => c.clubId)),
        ),
      );

    // A membership row can repeat; show each club once
    const seen = new Set<number>();
    return clubs
      .filter((c) => !seen.has(c.clubId) && seen.add(c.clubId))
      .map((c) => ({
        clubId: c.clubId,
        clubName: c.clubName ?? "",
        isExec: c.isExec ?? false,
        isActive: c.isActive,
        // A student can be in several groups in one club
        groupName:
          [...new Set(groups.filter((g) => g.clubId === c.clubId && g.groupName).map((g) => g.groupName!))]
            .sort((a, b) => a.localeCompare(b))
            .join(", ") || null,
      }));
  } catch (err) {
    console.error("Could not read Royal Roll Call clubs", err);
    return [];
  }
};
