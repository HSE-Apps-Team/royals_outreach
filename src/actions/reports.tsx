"use server";

// Server actions for the admin Reports page: raw rows for every report; the page builds the
// spreadsheets in the browser (src/lib/reports.ts).

import { db } from "@/db";
import { rollCallDb } from "@/db/rollCall";
import * as schema from "@/db/schema";
import { categoryData, clubData } from "@/db/schema";
import { eq, getTableColumns, getTableName, isTable } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { getClubProgress } from "@/actions/clubProgress";
import { getAllStudents, getGradClasses } from "@/lib/ssot";
import { schoolToday } from "@/lib/schoolDate";
import { readHistory, readReportData, type History } from "@/lib/reportData";
import { assertUser } from "@/lib/auth/guards";

// The admin Reports page. The page reads everything it needs here and builds each file in the
// browser (src/lib/reports.ts), the same way the club panel's Excel exports work.
// Deleted clubs are left out everywhere except Export All Tables, as on every other page.

export type ReportStudent = {
  studentId: number;
  fName: string;
  lName: string;
  email: string;
  gradClass: number | null;
  /** False once the student graduated or left. They stay in reports, which cover past years. */
  active: boolean;
};

export type ReportClub = { clubId: number; clubName: string };

export type ReportCategory = { categoryId: number; clubId: number; name: string; goal: number };

export type ReportStaff = { clubId: number; fName: string; lName: string; email: string };

export type ReportMembership = {
  studentId: number;
  clubId: number;
  isActive: boolean;
  isExec: boolean;
  groupName: string | null;
};

export type ReportRole = { studentId: number; clubId: number; roleName: string };

export type ReportLoggedHours = {
  id: number;
  studentId: number;
  clubId: number;
  categoryId: number | null;
  opportunity: string;
  /** ISO date the hours were done. */
  date: string | null;
  hours: number;
  status: string;
  orgName: string;
  coordinatorName: string;
  coordinatorEmail: string;
  denyMessage: string;
  /** ISO date at the school. */
  submitted: string | null;
};

/** Hours a club added by hand. They have no date and always count as approved. */
export type ReportAddedHours = { studentId: number; clubId: number; categoryId: number | null; hours: number };

export type ReportSignUp = {
  signUpId: number;
  clubId: number;
  categoryId: number | null;
  name: string;
  date: string | null;
  startTime: string;
  endTime: string;
  location: string;
  slots: number | null;
  hours: number;
  slotsPerStudent: number | null;
};

export type ReportRegistration = { signUpId: number; studentId: number; timeRegistered: string; status: string };

export type ReportData = {
  /** Today at the school, so date ranges match the school's calendar. */
  today: string;
  students: ReportStudent[];
  clubs: ReportClub[];
  categories: ReportCategory[];
  staff: ReportStaff[];
  memberships: ReportMembership[];
  roles: ReportRole[];
  logged: ReportLoggedHours[];
  added: ReportAddedHours[];
  signUps: ReportSignUp[];
  registrations: ReportRegistration[];
};

/** What the Custom Report filters offer. */
export type ReportFilters = {
  clubs: ReportClub[];
  categories: { clubId: number; name: string }[];
  gradClasses: number[];
};

/** One club's totals on Goal Progress By Club, from the students who need hours. */
export type ClubGoalRow = {
  clubName: string;
  students: number;
  metGoal: number;
  earned: number;
  goal: number;
  approved: number;
  pending: number;
};

/**
 * Clubs, members, groups, events and attendance for the Attendance quick reports
 * (src/lib/attendanceReports.ts). With Royal Roll Call included, its IDs are negative and its
 * club names end in "(Royal Roll Call)", so they never collide with this app's.
 */
export type AttendanceData = {
  today: string;
  /** Royal Roll Call's clubs, members, groups, events and attendance are merged in. */
  rollCallIncluded: boolean;
  /** By club name. */
  clubs: ReportClub[];
  students: ReportStudent[];
  memberships: { clubId: number; studentId: number; active: boolean; isExec: boolean }[];
  groups: { groupId: number; clubId: number; groupName: string }[];
  groupAssignments: { groupId: number; studentId: number }[];
  events: { eventId: number; clubId: number; name: string; date: string }[];
  eventTimes: { timeId: number; eventId: number; label: string | null; startTime: string; endTime: string; location: string | null }[];
  eventGroups: { eventId: number; groupId: number }[];
  attendance: {
    eventId: number;
    studentId: number;
    status: string;
    timeId: number | null;
    method: string;
    isWalkIn: boolean;
    markedAt: string;
  }[];
};

export type Cell = string | number | boolean | null;

/** One database table, with its database column names. */
export type TableDump = { name: string; headers: string[]; rows: Cell[][] };

//--------------------------------------------------------------------------------------//
//                                   Other Functions                                    //
//--------------------------------------------------------------------------------------//

const liveClub = eq(clubData.isDeleted, false);

const toCell = (value: unknown): Cell => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  // jsonb columns (service_portfolios.snapshot) would otherwise print as "[object Object]"
  if (typeof value === "object" && !Array.isArray(value)) return JSON.stringify(value);
  return String(value);
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

export const getReportFilters = async (): Promise<ReportFilters> => {
  await assertUser("admin");
  const [clubs, categories, classes] = await Promise.all([
    db.select({ clubId: clubData.clubId, clubName: clubData.clubName }).from(clubData).where(liveClub).orderBy(clubData.clubName),
    db
      .select({ clubId: categoryData.clubId, name: categoryData.categoryName })
      .from(categoryData)
      .innerJoin(clubData, eq(clubData.clubId, categoryData.clubId))
      .where(liveClub)
      .orderBy(categoryData.categoryName),
    // Every class, graduated ones included, since reports cover past years too
    getGradClasses(),
  ]);

  return {
    clubs: clubs.map((c) => ({ clubId: c.clubId, clubName: c.clubName ?? "" })),
    categories: categories.map((c) => ({ clubId: c.clubId ?? 0, name: c.name ?? "" })),
    gradClasses: classes,
  };
};

// Everything the reports are built from, in one round trip.
export const getReportData = async (): Promise<ReportData> => {
  await assertUser("admin");
  return readReportData(null);
};

// Each club's goal totals, worked out the same way as the club's Hours Progress page.
export const getGoalProgressByClub = async (): Promise<ClubGoalRow[]> => {
  await assertUser("admin");
  const clubs = await db.select({ clubId: clubData.clubId }).from(clubData).where(liveClub).orderBy(clubData.clubName);
  const progress = await Promise.all(clubs.map((c) => getClubProgress(c.clubId)));

  return progress
    .filter((p) => p !== null)
    .map((p) => ({
      clubName: p.clubName,
      students: p.total.students,
      metGoal: p.total.metGoal,
      earned: p.total.earned,
      goal: p.total.goal,
      approved: p.total.approved,
      pending: p.total.pending,
    }));
};

// Every row of every table, deleted clubs included, for Export All Tables.
export const getAllTables = async (): Promise<TableDump[]> => {
  await assertUser("admin");
  // The schema module also exports relations, which are not tables
  const tables = Object.values(schema).filter((value) => isTable(value)) as unknown as PgTable[];

  const [dumps, students] = await Promise.all([
    Promise.all(
      tables.map(async (table) => {
        const columns = Object.entries(getTableColumns(table));
        const rows = (await db.select().from(table)) as Record<string, unknown>[];
        return {
          name: getTableName(table),
          headers: columns.map(([, column]) => column.name),
          rows: rows.map((row) => columns.map(([key]) => toCell(row[key]))),
        };
      }),
    ),
    getAllStudents(),
  ]);

  // Students live in hse-ssot now, so they are added as their own sheet with Outreach's IDs
  const studentDump: TableDump = {
    name: "students",
    headers: ["student_id", "f_name", "l_name", "email", "grad_class", "active", "source"],
    rows: students.map((s) => [s.studentId, s.fName, s.lName, s.email, s.gradClass, s.active, s.source]),
  };
  return [studentDump, ...dumps];
};

//--------------------------------------------------------------------------------------//
//                                      Attendance                                      //
//--------------------------------------------------------------------------------------//

// Royal Roll Call's history, made safe to merge: IDs only mean something within one app, so its
// IDs are negated (this app's are all positive), and its club names say where they are from.
// Null when it is not set up or could not be read.
const readRollCallHistory = async (): Promise<History | null> => {
  if (!rollCallDb) return null;
  try {
    const h = await readHistory(rollCallDb);
    const neg = (id: number) => -id;
    return {
      clubs: h.clubs.map((c) => ({ clubId: neg(c.clubId), clubName: `${c.clubName} (Royal Roll Call)` })),
      memberships: h.memberships.map((m) => ({ ...m, clubId: neg(m.clubId) })),
      groups: h.groups.map((g) => ({ ...g, groupId: neg(g.groupId), clubId: neg(g.clubId) })),
      groupAssignments: h.groupAssignments.map((a) => ({ ...a, groupId: neg(a.groupId) })),
      events: h.events.map((e) => ({ ...e, eventId: neg(e.eventId), clubId: neg(e.clubId) })),
      eventTimes: h.eventTimes.map((t) => ({ ...t, timeId: neg(t.timeId), eventId: neg(t.eventId) })),
      eventGroups: h.eventGroups.map((g) => ({ eventId: neg(g.eventId), groupId: neg(g.groupId) })),
      attendance: h.attendance.map((a) => ({ ...a, eventId: neg(a.eventId), timeId: a.timeId === null ? null : neg(a.timeId) })),
    };
  } catch (err) {
    console.error("Could not read Royal Roll Call history", err);
    return null;
  }
};

// Everything the Attendance quick reports are built from. With includeRollCall, Royal Roll
// Call's clubs, members, groups, events and attendance are merged in.
export const getAttendanceData = async ({ includeRollCall = false } = {}): Promise<AttendanceData> => {
  await assertUser("admin");
  const [own, rollCall, students] = await Promise.all([
    readHistory(db),
    includeRollCall ? readRollCallHistory() : Promise.resolve(null),
    // Students who left are included, so their past attendance still has a name and class
    getAllStudents(),
  ]);

  const history: History = rollCall
    ? {
        clubs: [...own.clubs, ...rollCall.clubs],
        memberships: [...own.memberships, ...rollCall.memberships],
        groups: [...own.groups, ...rollCall.groups],
        groupAssignments: [...own.groupAssignments, ...rollCall.groupAssignments],
        events: [...own.events, ...rollCall.events],
        eventTimes: [...own.eventTimes, ...rollCall.eventTimes],
        eventGroups: [...own.eventGroups, ...rollCall.eventGroups],
        attendance: [...own.attendance, ...rollCall.attendance],
      }
    : own;

  return {
    today: schoolToday(),
    rollCallIncluded: rollCall !== null,
    ...history,
    clubs: history.clubs.sort((a, b) => a.clubName.localeCompare(b.clubName)),
    students: students.map((s) => ({
      studentId: s.studentId,
      fName: s.fName,
      lName: s.lName,
      email: s.email,
      gradClass: s.gradClass,
      active: s.active,
    })),
  };
};
