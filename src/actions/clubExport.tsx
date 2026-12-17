"use server";

// Server actions for the club Export page: everything one club's exports are built from. The
// page builds each file in the browser (src/lib/clubExport.ts), the same way admin Reports does.
// Staff and admins only: exports carry every member's email and hours.

import { db } from "@/db";
import {
  categoryClubGroupAssignment,
  categoryData,
  clubMemberGroups,
  permissionsList,
  roleData,
  rolePermissions,
  studentClubMembership,
  studentRoleAssignment,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { getClubConfigById } from "@/actions/club";
import { getClubProgress, type ClubProgress } from "@/actions/clubProgress";
import type { AttendanceData, ReportData } from "@/actions/reports";
import { readHistory, readReportData, readStudents } from "@/lib/reportData";
import { schoolToday } from "@/lib/schoolDate";
import { asCheckedClub, assertClubAccess } from "@/lib/auth/guards";
import { isPermissionKey, normalizePermissions, type PermissionKey } from "@/lib/clubPermissions";

export type ExportCategory = {
  categoryId: number;
  name: string;
  goal: number;
  needsEmailVerification: boolean;
  needsClubConfirmation: boolean;
  /** Member groups the category is open to; none means every member. */
  groups: string[];
};

export type ExportGroup = { groupId: number; groupName: string; categories: string[]; studentIds: number[] };

export type ExportRole = { roleId: number; roleName: string; permissions: PermissionKey[]; studentIds: number[] };

export type ClubExportData = {
  clubName: string;
  /** Hours, members and sign-ups, in the shape the admin reports use. */
  report: ReportData;
  /** Events and attendance, in the shape the admin Attendance reports use. */
  attendance: AttendanceData;
  /** Same numbers as the Hours Progress page. Null if the club could not be read. */
  progress: ClubProgress | null;
  categories: ExportCategory[];
  groups: ExportGroup[];
  roles: ExportRole[];
};

/** What the Custom Report filters offer for this club. */
export type ClubExportFilters = { categories: string[]; gradClasses: number[] };

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

export const getClubExportFilters = async (clubId: number): Promise<ClubExportFilters> => {
  await assertClubAccess(clubId, { section: "export" });
  const [categories, members] = await Promise.all([
    db.select({ name: categoryData.categoryName }).from(categoryData).where(eq(categoryData.clubId, clubId)),
    db.select({ studentId: studentClubMembership.studentId }).from(studentClubMembership).where(eq(studentClubMembership.clubId, clubId)),
  ]);
  // Every member's class, past members included, since exports cover past years too
  const students = await readStudents(members.flatMap((m) => (m.studentId === null ? [] : [m.studentId])));

  return {
    categories: [...new Set(categories.map((c) => c.name ?? "").filter(Boolean))].sort(byText),
    gradClasses: [...new Set(students.map((s) => s.gradClass).filter((g): g is number => g !== null))].sort((a, b) => a - b),
  };
};

// Everything the club's exports are built from, in one round trip.
export const getClubExportData = async (clubId: number): Promise<ClubExportData | null> => {
  await assertClubAccess(clubId, { section: "export" });

  return asCheckedClub(clubId, async () => {
    const [club, report, history, progress, categoryGroups, groups, roles, perms, roleHolders] = await Promise.all([
      getClubConfigById(clubId),
      readReportData(clubId),
      readHistory(db, clubId),
      getClubProgress(clubId),
      db
        .select({ categoryId: categoryClubGroupAssignment.categoryId, groupId: categoryClubGroupAssignment.groupId })
        .from(categoryClubGroupAssignment)
        .innerJoin(clubMemberGroups, eq(clubMemberGroups.groupId, categoryClubGroupAssignment.groupId))
        .where(eq(clubMemberGroups.clubId, clubId)),
      db
        .select({ groupId: clubMemberGroups.groupId, groupName: clubMemberGroups.groupName })
        .from(clubMemberGroups)
        .where(eq(clubMemberGroups.clubId, clubId)),
      db.select({ roleId: roleData.roleId, roleName: roleData.roleName }).from(roleData).where(eq(roleData.clubId, clubId)),
      db
        .select({ roleId: rolePermissions.roleId, key: permissionsList.permissionKey })
        .from(rolePermissions)
        .innerJoin(roleData, eq(roleData.roleId, rolePermissions.roleId))
        .innerJoin(permissionsList, eq(permissionsList.permissionId, rolePermissions.permissionId))
        .where(eq(roleData.clubId, clubId)),
      db
        .select({ roleId: studentRoleAssignment.roleId, studentId: studentRoleAssignment.studentId })
        .from(studentRoleAssignment)
        .where(eq(studentRoleAssignment.clubId, clubId)),
    ]);
    if (!club) return null;

    // Category flags, which the report rows leave out
    const flags = await db
      .select({
        categoryId: categoryData.categoryId,
        needsEmailVerification: categoryData.needsEmailVerification,
        needsClubConfirmation: categoryData.needsClubConfirmation,
      })
      .from(categoryData)
      .where(eq(categoryData.clubId, clubId));
    const flagsOf = new Map(flags.map((f) => [f.categoryId, f]));

    const groupName = new Map(groups.map((g) => [g.groupId, g.groupName ?? ""]));
    const categoryName = new Map(report.categories.map((c) => [c.categoryId, c.name]));

    // Attendance can name members the hour rows do not (a member who only came to meetings)
    const known = new Set(report.students.map((s) => s.studentId));
    const missing = [...history.attendance.map((a) => a.studentId), ...history.memberships.map((m) => m.studentId)].filter(
      (id) => !known.has(id),
    );
    const students = missing.length ? [...report.students, ...(await readStudents(missing))] : report.students;

    return {
      clubName: club.clubName,
      report: { ...report, students },
      attendance: { today: schoolToday(), rollCallIncluded: false, ...history, students },
      progress,
      categories: report.categories
        .map((c) => ({
          categoryId: c.categoryId,
          name: c.name,
          goal: c.goal,
          needsEmailVerification: !!flagsOf.get(c.categoryId)?.needsEmailVerification,
          needsClubConfirmation: !!flagsOf.get(c.categoryId)?.needsClubConfirmation,
          groups: categoryGroups
            .filter((g) => g.categoryId === c.categoryId && g.groupId !== null)
            .map((g) => groupName.get(g.groupId!) ?? "")
            .filter(Boolean)
            .sort(byText),
        }))
        .sort((a, b) => byText(a.name, b.name)),
      groups: groups
        .map((g) => ({
          groupId: g.groupId,
          groupName: g.groupName ?? "",
          categories: categoryGroups
            .filter((c) => c.groupId === g.groupId && c.categoryId !== null)
            .map((c) => categoryName.get(c.categoryId!) ?? "")
            .filter(Boolean)
            .sort(byText),
          studentIds: history.groupAssignments.filter((a) => a.groupId === g.groupId).map((a) => a.studentId),
        }))
        .sort((a, b) => byText(a.groupName, b.groupName)),
      roles: roles
        .map((r) => ({
          roleId: r.roleId,
          roleName: r.roleName ?? "",
          permissions: normalizePermissions(perms.filter((p) => p.roleId === r.roleId && isPermissionKey(p.key)).map((p) => p.key)),
          studentIds: roleHolders.filter((h) => h.roleId === r.roleId && h.studentId !== null).map((h) => h.studentId!),
        }))
        .sort((a, b) => byText(a.roleName, b.roleName)),
    };
  });
};
