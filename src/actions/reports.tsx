"use server";

// Server actions for the admin Reports page: raw rows for every report; the page builds the
// spreadsheets in the browser (src/lib/reports.ts).

import { db } from "@/db";
import { rollCallDb, type AppDb } from "@/db/rollCall";
import * as schema from "@/db/schema";
import {
  additionalHours,
  categoryData,
  clubData,
  clubEventAttendance,
  clubEventGroups,
  clubEventTimes,
  clubEvents,
  clubMemberGroups,
  clubStaffAssignment,
  loggedHours,
  registrations,
  roleData,
  signUps,
  staffUserData,
  studentClubGroupAssignment,
  studentClubMembership,
  studentRoleAssignment,
} from "@/db/schema";
import { eq, getTableColumns, getTableName, isTable, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { getClubProgress } from "@/actions/clubProgress";
import { getAllStudents, getGradClasses } from "@/lib/ssot";
import { schoolToday } from "@/lib/schoolDate";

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

// TODO: check the session is an admin once auth is added
export const getReportFilters = async (): Promise<ReportFilters> => {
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
// TODO: check the session is an admin once auth is added
export const getReportData = async (): Promise<ReportData> => {
  const [students, clubs, categories, staff, memberships, groups, roles, logged, added, sheets, regs] = await Promise.all([
    // Students who left are included, so their past hours still have a name and class
    getAllStudents(),
    db.select({ clubId: clubData.clubId, clubName: clubData.clubName }).from(clubData).where(liveClub).orderBy(clubData.clubName),
    db
      .select({
        categoryId: categoryData.categoryId,
        clubId: categoryData.clubId,
        name: categoryData.categoryName,
        goal: categoryData.goal,
      })
      .from(categoryData)
      .innerJoin(clubData, eq(clubData.clubId, categoryData.clubId))
      .where(liveClub),
    db
      .select({
        clubId: clubStaffAssignment.clubId,
        fName: staffUserData.fName,
        lName: staffUserData.lName,
        email: staffUserData.email,
      })
      .from(clubStaffAssignment)
      .innerJoin(staffUserData, eq(staffUserData.staffId, clubStaffAssignment.staffId))
      .innerJoin(clubData, eq(clubData.clubId, clubStaffAssignment.clubId))
      .where(liveClub)
      .orderBy(staffUserData.lName, staffUserData.fName),
    db
      .select({
        studentId: studentClubMembership.studentId,
        clubId: studentClubMembership.clubId,
        isActive: studentClubMembership.membership_status,
        isExec: studentClubMembership.is_exec,
      })
      .from(studentClubMembership)
      .innerJoin(clubData, eq(clubData.clubId, studentClubMembership.clubId))
      .where(liveClub),
    db
      .select({
        studentId: studentClubGroupAssignment.studentId,
        clubId: clubMemberGroups.clubId,
        groupName: clubMemberGroups.groupName,
      })
      .from(studentClubGroupAssignment)
      .innerJoin(clubMemberGroups, eq(clubMemberGroups.groupId, studentClubGroupAssignment.groupId)),
    db
      .select({
        studentId: studentRoleAssignment.studentId,
        clubId: studentRoleAssignment.clubId,
        roleName: roleData.roleName,
      })
      .from(studentRoleAssignment)
      .innerJoin(roleData, eq(roleData.roleId, studentRoleAssignment.roleId))
      .innerJoin(clubData, eq(clubData.clubId, studentRoleAssignment.clubId))
      .where(liveClub),
    db
      .select({
        id: loggedHours.num,
        studentId: loggedHours.studentId,
        clubId: loggedHours.clubId,
        categoryId: loggedHours.categoryId,
        opportunity: loggedHours.opportunityName,
        date: loggedHours.date,
        hours: loggedHours.hours,
        status: loggedHours.status,
        orgName: loggedHours.orgName,
        coordinatorName: loggedHours.coordinatorName,
        coordinatorEmail: loggedHours.coordinatorEmail,
        denyMessage: loggedHours.denyMessage,
        // The school's date, not the server's
        submitted: sql<string | null>`to_char(${loggedHours.submittedAt} at time zone 'America/Indiana/Indianapolis', 'YYYY-MM-DD')`,
      })
      .from(loggedHours)
      .innerJoin(clubData, eq(clubData.clubId, loggedHours.clubId))
      .where(liveClub),
    db
      .select({
        studentId: additionalHours.studentId,
        clubId: additionalHours.clubId,
        categoryId: additionalHours.categoryId,
        hours: additionalHours.hours,
      })
      .from(additionalHours)
      .innerJoin(clubData, eq(clubData.clubId, additionalHours.clubId))
      .where(liveClub),
    // Sign-ups belong to a club through their category
    db
      .select({
        signUpId: signUps.signUpId,
        clubId: categoryData.clubId,
        categoryId: signUps.categoryId,
        name: signUps.name,
        date: signUps.date,
        startTime: signUps.startTime,
        endTime: signUps.endTime,
        location: signUps.location,
        slots: signUps.slots,
        hours: signUps.hours,
        slotsPerStudent: signUps.slotsPerStudent,
      })
      .from(signUps)
      .innerJoin(categoryData, eq(categoryData.categoryId, signUps.categoryId))
      .innerJoin(clubData, eq(clubData.clubId, categoryData.clubId))
      .where(liveClub),
    db
      .select({
        signUpId: registrations.signUpId,
        studentId: registrations.studentId,
        timeRegistered: registrations.timeRegistered,
        status: registrations.status,
      })
      .from(registrations),
  ]);

  // A student can be in several groups in one club: list them all, e.g. "Freshmen, Tutors"
  const groupFor = new Map<string, string[]>();
  for (const g of groups) {
    const key = `${g.studentId}:${g.clubId}`;
    const names = groupFor.get(key) ?? [];
    if (g.groupName && !names.includes(g.groupName)) names.push(g.groupName);
    groupFor.set(key, names);
  }

  return {
    today: schoolToday(),
    students: students.map((s) => ({
      studentId: s.studentId,
      fName: s.fName,
      lName: s.lName,
      email: s.email,
      gradClass: s.gradClass,
      active: s.active,
    })),
    clubs: clubs.map((c) => ({ clubId: c.clubId, clubName: c.clubName ?? "" })),
    categories: categories.map((c) => ({ categoryId: c.categoryId, clubId: c.clubId ?? 0, name: c.name ?? "", goal: c.goal ?? 0 })),
    staff: staff.map((s) => ({ clubId: s.clubId ?? 0, fName: s.fName ?? "", lName: s.lName ?? "", email: s.email ?? "" })),
    memberships: memberships
      .filter((m) => m.studentId !== null && m.clubId !== null)
      .map((m) => ({
        studentId: m.studentId!,
        clubId: m.clubId!,
        // A missing status counts as active
        isActive: m.isActive ?? true,
        isExec: m.isExec ?? false,
        groupName: groupFor.get(`${m.studentId}:${m.clubId}`)?.sort().join(", ") || null,
      })),
    roles: roles
      .filter((r) => r.studentId !== null && r.clubId !== null)
      .map((r) => ({ studentId: r.studentId!, clubId: r.clubId!, roleName: r.roleName ?? "" })),
    logged: logged
      .filter((r) => r.studentId !== null)
      .map((r) => ({
        id: r.id,
        studentId: r.studentId!,
        clubId: r.clubId ?? 0,
        categoryId: r.categoryId,
        opportunity: r.opportunity ?? "",
        date: r.date,
        hours: r.hours ?? 0,
        status: r.status ?? "",
        orgName: r.orgName ?? "",
        coordinatorName: r.coordinatorName ?? "",
        coordinatorEmail: r.coordinatorEmail ?? "",
        denyMessage: r.denyMessage ?? "",
        submitted: r.submitted,
      })),
    added: added
      .filter((r) => r.studentId !== null)
      .map((r) => ({ studentId: r.studentId!, clubId: r.clubId ?? 0, categoryId: r.categoryId, hours: r.hours ?? 0 })),
    signUps: sheets.map((s) => ({
      signUpId: s.signUpId,
      clubId: s.clubId ?? 0,
      categoryId: s.categoryId,
      name: s.name ?? "",
      date: s.date,
      startTime: s.startTime ?? "",
      endTime: s.endTime ?? "",
      location: s.location ?? "",
      slots: s.slots,
      hours: s.hours ?? 0,
      slotsPerStudent: s.slotsPerStudent,
    })),
    registrations: regs
      .filter((r) => r.signUpId !== null && r.studentId !== null)
      .map((r) => ({
        signUpId: r.signUpId!,
        studentId: r.studentId!,
        timeRegistered: r.timeRegistered ?? "",
        status: r.status ?? "",
      })),
  };
};

// Each club's goal totals, worked out the same way as the club's Hours Progress page.
// TODO: check the session is an admin once auth is added
export const getGoalProgressByClub = async (): Promise<ClubGoalRow[]> => {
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
// TODO: check the session is an admin once auth is added
export const getAllTables = async (): Promise<TableDump[]> => {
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

// Clubs and their members, groups, events and attendance: the part of the data both apps have,
// so it can be read from Royal Roll Call's database too. Deleted clubs are left out.
const readHistory = async (from: AppDb) => {
  const [clubs, memberships, groups, groupAssignments, events, eventTimes, eventGroups, attendance] = await Promise.all([
    from.select({ clubId: clubData.clubId, clubName: clubData.clubName }).from(clubData).where(liveClub),
    from
      .select({
        clubId: studentClubMembership.clubId,
        studentId: studentClubMembership.studentId,
        active: studentClubMembership.membership_status,
        isExec: studentClubMembership.is_exec,
      })
      .from(studentClubMembership)
      .innerJoin(clubData, eq(clubData.clubId, studentClubMembership.clubId))
      .where(liveClub),
    from
      .select({ groupId: clubMemberGroups.groupId, clubId: clubMemberGroups.clubId, groupName: clubMemberGroups.groupName })
      .from(clubMemberGroups)
      .innerJoin(clubData, eq(clubData.clubId, clubMemberGroups.clubId))
      .where(liveClub),
    from
      .select({ groupId: studentClubGroupAssignment.groupId, studentId: studentClubGroupAssignment.studentId })
      .from(studentClubGroupAssignment),
    from
      .select({ eventId: clubEvents.eventId, clubId: clubEvents.clubId, name: clubEvents.name, date: clubEvents.date })
      .from(clubEvents)
      .innerJoin(clubData, eq(clubData.clubId, clubEvents.clubId))
      .where(liveClub),
    from
      .select({
        timeId: clubEventTimes.timeId,
        eventId: clubEventTimes.eventId,
        label: clubEventTimes.label,
        startTime: clubEventTimes.startTime,
        endTime: clubEventTimes.endTime,
        location: clubEventTimes.location,
      })
      .from(clubEventTimes),
    from.select({ eventId: clubEventGroups.eventId, groupId: clubEventGroups.groupId }).from(clubEventGroups),
    from
      .select({
        eventId: clubEventAttendance.eventId,
        studentId: clubEventAttendance.studentId,
        status: clubEventAttendance.status,
        timeId: clubEventAttendance.timeId,
        method: clubEventAttendance.method,
        isWalkIn: clubEventAttendance.isWalkIn,
        markedAt: clubEventAttendance.markedAt,
      })
      .from(clubEventAttendance),
  ]);

  return {
    clubs: clubs.map((c) => ({ clubId: c.clubId, clubName: c.clubName ?? "" })),
    memberships: memberships.flatMap((m) =>
      m.clubId === null || m.studentId === null
        ? []
        : [{ clubId: m.clubId, studentId: m.studentId, active: m.active ?? true, isExec: !!m.isExec }],
    ),
    groups: groups.flatMap((g) => (g.clubId === null ? [] : [{ groupId: g.groupId, clubId: g.clubId, groupName: g.groupName ?? "" }])),
    groupAssignments: groupAssignments.flatMap((a) =>
      a.groupId === null || a.studentId === null ? [] : [{ groupId: a.groupId, studentId: a.studentId }],
    ),
    events,
    eventTimes,
    eventGroups,
    attendance: attendance.map((a) => ({ ...a, markedAt: a.markedAt.toISOString() })),
  };
};

type History = Awaited<ReturnType<typeof readHistory>>;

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
// TODO: check the session is an admin once auth is added
export const getAttendanceData = async ({ includeRollCall = false } = {}): Promise<AttendanceData> => {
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
