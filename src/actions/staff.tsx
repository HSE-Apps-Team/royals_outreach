"use server";

// Server actions for the signed-in staff sponsor: who they are and the clubs assigned to them.

import { db } from "@/db";
import { additionalHours, clubData, clubStaffAssignment, loggedHours } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getCurrentUser } from "@/lib/auth/currentUser";

export type CurrentStaff = {
  /** Their staff_user_data row, or null when they have none yet (not assigned to any club). */
  staffId: number | null;
  fName: string;
  lName: string;
};

/** A club the staff member sponsors, on Staff Home. */
export type StaffClub = {
  clubId: number;
  clubName: string;
  /** Approved hours across every student in the club. */
  totalHours: number;
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// The signed-in staff member, or null when the signed-in person is not HSE staff.
export const getCurrentStaff = async (): Promise<CurrentStaff | null> => {
  const user = await getCurrentUser();
  if (user?.kind !== "staff") return null;

  return { staffId: user.staffId, fName: user.fName, lName: user.lName };
};

// The clubs this staff member is assigned to, with each club's approved hours.
export const getMyStaffClubs = async (): Promise<StaffClub[]> => {
  const staffId = (await getCurrentStaff())?.staffId;
  if (staffId == null) return [];

  const clubs = await db
    .select({ clubId: clubData.clubId, clubName: clubData.clubName })
    .from(clubStaffAssignment)
    .innerJoin(clubData, eq(clubData.clubId, clubStaffAssignment.clubId))
    .where(and(eq(clubStaffAssignment.staffId, staffId), eq(clubData.isDeleted, false)))
    .orderBy(clubData.clubName);
  if (clubs.length === 0) return [];

  const clubIds = clubs.map((c) => c.clubId);
  const [logged, added] = await Promise.all([
    db
      .select({ clubId: loggedHours.clubId, hours: sql<number>`coalesce(sum(${loggedHours.hours}), 0)`.mapWith(Number) })
      .from(loggedHours)
      .where(and(inArray(loggedHours.clubId, clubIds), eq(loggedHours.status, "Approved")))
      .groupBy(loggedHours.clubId),
    db
      .select({ clubId: additionalHours.clubId, hours: sql<number>`coalesce(sum(${additionalHours.hours}), 0)`.mapWith(Number) })
      .from(additionalHours)
      .where(inArray(additionalHours.clubId, clubIds))
      .groupBy(additionalHours.clubId),
  ]);

  const hoursIn = (rows: typeof logged, clubId: number) => rows.find((r) => r.clubId === clubId)?.hours ?? 0;

  return clubs.map((c) => ({
    clubId: c.clubId,
    clubName: c.clubName ?? "",
    // Sums of tenth and quarter hours drift in floating point, so the total keeps two places
    totalHours: Math.round((hoursIn(logged, c.clubId) + hoursIn(added, c.clubId)) * 100) / 100,
  }));
};
