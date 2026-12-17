"use server";

// Server actions for the admin home: this school year's hours (totals, by month, leaderboards),
// the school goal and the Club Leaderboard's Public setting.

import { db } from "@/db";
import { clubData, loggedHours, schoolSettings } from "@/db/schema";
import { count, countDistinct, desc, eq, sql, sum } from "drizzle-orm";
import { refresh, updateTag } from "next/cache";
import { assertUser } from "@/lib/auth/guards";
import { getStudentsByIds } from "@/lib/ssot";
import { schoolToday } from "@/lib/schoolDate";
import { DEFAULT_HOUR_VALUE } from "@/lib/reports";
import { roundHours } from "@/lib/formatHours";
import { fullName } from "@/lib/personName";
import {
  CLUB_LEADERBOARD_TAG,
  LEADERBOARD_SIZE,
  getClubLeaderboard,
  schoolYearHours,
  withRanks,
  type LeaderRow,
} from "@/lib/clubLeaderboard";

export type { LeaderRow };

export type AdminHome = {
  /** e.g. "2026-27". */
  schoolYear: string;
  /** Approved logged hours dated this school year. */
  totalHours: number;
  /** totalHours at the national value of a volunteer hour. */
  dollarImpact: number;
  clubs: number;
  /** Students with approved hours this school year. */
  students: number;
  /** August to this month. */
  months: { month: string; label: string; hours: number }[];
  schoolGoal: number | null;
  leaderboardPublic: boolean;
  clubLeaders: LeaderRow[];
  studentLeaders: LeaderRow[];
};

type ActionResult = { success: true } | { success: false; error: string };

const MAX_GOAL = 1_000_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// The school year runs Aug 1 to Jul 31, like Reports' "This School Year". Added hours have no
// date, so they are left out here (Reports does the same for any date range).
export const getAdminHome = async (): Promise<AdminHome> => {
  await assertUser("admin");
  const today = schoolToday();
  const { from, where: inYear } = schoolYearHours(today);
  const startYear = Number(from.slice(0, 4));
  const hours = sum(loggedHours.hours).mapWith(Number);
  const month = sql<string>`to_char(${loggedHours.date}, 'YYYY-MM')`;

  const [[totals], [clubs], byMonth, clubLeaders, studentRows, [settings]] = await Promise.all([
    db.select({ hours, students: countDistinct(loggedHours.studentId) }).from(loggedHours).where(inYear),
    db.select({ n: count() }).from(clubData).where(eq(clubData.isDeleted, false)),
    db.select({ month, hours }).from(loggedHours).where(inYear).groupBy(month),
    getClubLeaderboard(),
    db
      .select({ id: loggedHours.studentId, hours })
      .from(loggedHours)
      .where(inYear)
      .groupBy(loggedHours.studentId)
      .orderBy(desc(hours), loggedHours.studentId)
      .limit(LEADERBOARD_SIZE),
    db.select().from(schoolSettings).where(eq(schoolSettings.id, 1)),
  ]);

  // Students live in hse-ssot, so their names are a second lookup
  const studentIds = studentRows.flatMap((s) => (s.id === null ? [] : [s.id]));
  const names = await getStudentsByIds(studentIds);

  const monthHours = new Map(byMonth.map((m) => [m.month, roundHours(m.hours)]));
  const [year, monthNow] = today.split("-").map(Number);
  const months: AdminHome["months"] = [];
  for (let y = startYear, m = 8; y < year || (y === year && m <= monthNow); m === 12 ? ((m = 1), y++) : m++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    months.push({ month: key, label: MONTHS[m - 1], hours: monthHours.get(key) ?? 0 });
  }

  // sum() is null when there are no rows
  const totalHours = roundHours(totals?.hours ?? 0);

  return {
    schoolYear: `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
    totalHours,
    dollarImpact: Math.round(totalHours * DEFAULT_HOUR_VALUE),
    clubs: clubs?.n ?? 0,
    students: totals?.students ?? 0,
    months,
    schoolGoal: settings?.schoolGoal ?? null,
    leaderboardPublic: settings?.leaderboardPublic ?? true,
    clubLeaders,
    studentLeaders: withRanks(
      studentRows.flatMap((s) => {
        if (s.id === null) return [];
        const student = names.get(s.id);
        return [{ id: s.id, name: student ? fullName(student) : `Student ${s.id}`, hours: roundHours(s.hours) }];
      }),
    ),
  };
};

//--------------------------------------------------------------------------------------//
//                                        Update                                        //
//--------------------------------------------------------------------------------------//

export const saveSchoolGoal = async (goal: number): Promise<ActionResult> => {
  await assertUser("admin");
  if (!Number.isInteger(goal) || goal < 1 || goal > MAX_GOAL) {
    return { success: false, error: "Enter a whole number of hours from 1 to 1,000,000." };
  }

  await db
    .insert(schoolSettings)
    .values({ id: 1, schoolGoal: goal })
    .onConflictDoUpdate({ target: schoolSettings.id, set: { schoolGoal: goal } });

  refresh();
  return { success: true };
};

export const setLeaderboardPublic = async (isPublic: boolean): Promise<ActionResult> => {
  await assertUser("admin");

  await db
    .insert(schoolSettings)
    .values({ id: 1, leaderboardPublic: isPublic })
    .onConflictDoUpdate({ target: schoolSettings.id, set: { leaderboardPublic: isPublic } });

  // The public homepage caches the leaderboard; expire it so the change shows right away
  updateTag(CLUB_LEADERBOARD_TAG);
  refresh();
  return { success: true };
};
