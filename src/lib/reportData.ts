import "server-only";

// Reads the rows the admin Reports page and the club Export page are built from. Not server
// actions: the callers in src/actions/reports.tsx and src/actions/clubExport.tsx check who may
// read them first. With a clubId, every read is narrowed to that one club.
// Deleted clubs are left out everywhere, as on every other page.

import { db } from "@/db";
import type { AppDb } from "@/db/rollCall";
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
import { and, eq, inArray, sql, type AnyColumn } from "drizzle-orm";
import { getAllStudents, getStudentsByIds, type Student } from "@/lib/ssot";
import { schoolToday } from "@/lib/schoolDate";
import type { ReportData, ReportStudent } from "@/actions/reports";

const liveClub = eq(clubData.isDeleted, false);

/** Live clubs, or only `clubId` (still only while it is live). */
const clubFilter = (clubId: number | null, column: AnyColumn) =>
  clubId === null ? liveClub : and(liveClub, eq(column, clubId));

const toReportStudent = (s: Student): ReportStudent => ({
  studentId: s.studentId,
  fName: s.fName,
  lName: s.lName,
  email: s.email,
  gradClass: s.gradClass,
  active: s.active,
});

/**
 * Every student for the whole school, or just the ones a club's rows mention. Students who left
 * are included, so their past hours still have a name and class.
 */
export async function readStudents(ids: number[] | null): Promise<ReportStudent[]> {
  if (ids === null) return (await getAllStudents()).map(toReportStudent);
  const found = await getStudentsByIds([...new Set(ids)]);
  return [...found.values()].map(toReportStudent);
}

/** Everything the hour reports are built from, in one round trip: the whole school, or one club. */
export async function readReportData(clubId: number | null): Promise<ReportData> {
  const [clubs, categories, staff, memberships, groups, roles, logged, added, sheets, regs] = await Promise.all([
    db
      .select({ clubId: clubData.clubId, clubName: clubData.clubName })
      .from(clubData)
      .where(clubFilter(clubId, clubData.clubId))
      .orderBy(clubData.clubName),
    db
      .select({
        categoryId: categoryData.categoryId,
        clubId: categoryData.clubId,
        name: categoryData.categoryName,
        goal: categoryData.goal,
      })
      .from(categoryData)
      .innerJoin(clubData, eq(clubData.clubId, categoryData.clubId))
      .where(clubFilter(clubId, categoryData.clubId)),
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
      .where(clubFilter(clubId, clubStaffAssignment.clubId))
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
      .where(clubFilter(clubId, studentClubMembership.clubId)),
    db
      .select({
        studentId: studentClubGroupAssignment.studentId,
        clubId: clubMemberGroups.clubId,
        groupName: clubMemberGroups.groupName,
      })
      .from(studentClubGroupAssignment)
      .innerJoin(clubMemberGroups, eq(clubMemberGroups.groupId, studentClubGroupAssignment.groupId))
      .where(clubId === null ? undefined : eq(clubMemberGroups.clubId, clubId)),
    db
      .select({
        studentId: studentRoleAssignment.studentId,
        clubId: studentRoleAssignment.clubId,
        roleName: roleData.roleName,
      })
      .from(studentRoleAssignment)
      .innerJoin(roleData, eq(roleData.roleId, studentRoleAssignment.roleId))
      .innerJoin(clubData, eq(clubData.clubId, studentRoleAssignment.clubId))
      .where(clubFilter(clubId, studentRoleAssignment.clubId)),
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
      .where(clubFilter(clubId, loggedHours.clubId)),
    db
      .select({
        studentId: additionalHours.studentId,
        clubId: additionalHours.clubId,
        categoryId: additionalHours.categoryId,
        hours: additionalHours.hours,
      })
      .from(additionalHours)
      .innerJoin(clubData, eq(clubData.clubId, additionalHours.clubId))
      .where(clubFilter(clubId, additionalHours.clubId)),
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
      .where(clubFilter(clubId, categoryData.clubId)),
    clubId === null
      ? db
          .select({
            signUpId: registrations.signUpId,
            studentId: registrations.studentId,
            timeRegistered: registrations.timeRegistered,
            status: registrations.status,
          })
          .from(registrations)
      : db
          .select({
            signUpId: registrations.signUpId,
            studentId: registrations.studentId,
            timeRegistered: registrations.timeRegistered,
            status: registrations.status,
          })
          .from(registrations)
          .innerJoin(signUps, eq(signUps.signUpId, registrations.signUpId))
          .innerJoin(categoryData, eq(categoryData.categoryId, signUps.categoryId))
          .where(eq(categoryData.clubId, clubId)),
  ]);

  // One club needs only the students its rows mention; the whole school reads everyone
  const students = await readStudents(
    clubId === null
      ? null
      : [...memberships, ...roles, ...logged, ...added, ...regs].flatMap((r) => (r.studentId === null ? [] : [r.studentId])),
  );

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
    students,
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
}

/**
 * Clubs and their members, groups, events and attendance: the part of the data both apps have,
 * so it can be read from Royal Roll Call's database too. The whole school, or one club.
 */
export async function readHistory(from: AppDb, clubId: number | null = null) {
  // Rows that hang off an event or a group belong to the club through it
  const clubEventIds = clubId === null ? null : from.select({ id: clubEvents.eventId }).from(clubEvents).where(eq(clubEvents.clubId, clubId));
  const clubGroupIds =
    clubId === null ? null : from.select({ id: clubMemberGroups.groupId }).from(clubMemberGroups).where(eq(clubMemberGroups.clubId, clubId));

  const [clubs, memberships, groups, groupAssignments, events, eventTimes, eventGroups, attendance] = await Promise.all([
    from.select({ clubId: clubData.clubId, clubName: clubData.clubName }).from(clubData).where(clubFilter(clubId, clubData.clubId)),
    from
      .select({
        clubId: studentClubMembership.clubId,
        studentId: studentClubMembership.studentId,
        active: studentClubMembership.membership_status,
        isExec: studentClubMembership.is_exec,
      })
      .from(studentClubMembership)
      .innerJoin(clubData, eq(clubData.clubId, studentClubMembership.clubId))
      .where(clubFilter(clubId, studentClubMembership.clubId)),
    from
      .select({ groupId: clubMemberGroups.groupId, clubId: clubMemberGroups.clubId, groupName: clubMemberGroups.groupName })
      .from(clubMemberGroups)
      .innerJoin(clubData, eq(clubData.clubId, clubMemberGroups.clubId))
      .where(clubFilter(clubId, clubMemberGroups.clubId)),
    from
      .select({ groupId: studentClubGroupAssignment.groupId, studentId: studentClubGroupAssignment.studentId })
      .from(studentClubGroupAssignment)
      .where(clubGroupIds ? inArray(studentClubGroupAssignment.groupId, clubGroupIds) : undefined),
    from
      .select({ eventId: clubEvents.eventId, clubId: clubEvents.clubId, name: clubEvents.name, date: clubEvents.date })
      .from(clubEvents)
      .innerJoin(clubData, eq(clubData.clubId, clubEvents.clubId))
      .where(clubFilter(clubId, clubEvents.clubId)),
    from
      .select({
        timeId: clubEventTimes.timeId,
        eventId: clubEventTimes.eventId,
        label: clubEventTimes.label,
        startTime: clubEventTimes.startTime,
        endTime: clubEventTimes.endTime,
        location: clubEventTimes.location,
      })
      .from(clubEventTimes)
      .where(clubEventIds ? inArray(clubEventTimes.eventId, clubEventIds) : undefined),
    from
      .select({ eventId: clubEventGroups.eventId, groupId: clubEventGroups.groupId })
      .from(clubEventGroups)
      .where(clubEventIds ? inArray(clubEventGroups.eventId, clubEventIds) : undefined),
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
      .from(clubEventAttendance)
      .where(clubEventIds ? inArray(clubEventAttendance.eventId, clubEventIds) : undefined),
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
}

export type History = Awaited<ReturnType<typeof readHistory>>;
