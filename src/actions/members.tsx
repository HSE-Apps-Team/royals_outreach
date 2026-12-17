"use server";

// Server actions for a club's members: the roster, adding students (one at a time, pasted lists or
// spreadsheets), removing them and adding them to or removing them from groups.

import { db } from "@/db";
import {
  additionalHours,
  categoryData,
  clubEventAttendance,
  clubEvents,
  clubMemberGroups,
  loggedHours,
  registrations,
  signUps,
  studentClubGroupAssignment,
  studentClubMembership,
  studentRoleAssignment,
} from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { after } from "next/server";
import { emailAddedToClub } from "@/lib/studentEmails";
import { assertClubAccess } from "@/lib/auth/guards";
import { STUDENT_EMAIL_DOMAIN, isStudentEmail } from "@/lib/studentEmail";
import {
  addStudentManually,
  checkCurrentStudents,
  findNearMatches,
  findStudentsByEmails,
  findStudentsByNames,
  getLatestRosterUpload,
  getStudentsByIds,
  isValidStudentId,
  reactivateStudent,
  searchStudents,
  toSsotId,
  validateNewStudent,
  type Student,
} from "@/lib/ssot";

export type ClubMember = {
  studentId: number;
  fName: string;
  lName: string;
  email: string;
  gradClass: number | null;
  /** Their member groups in this club, by name. A student can be in several. */
  groups: ClubGroup[];
  isActive: boolean;
  isExec: boolean;
  /** Inactive on the student list: graduated or left the school. */
  leftSchool: boolean;
  /** Not on the student list at all. The name reads "Unknown Student". */
  unknownStudent: boolean;
};

export type ClubGroup = {
  groupId: number;
  groupName: string;
};

/** A student as the school's student list (hse-ssot) has them. */
export type ListedStudent = {
  studentId: number;
  fName: string;
  lName: string;
  email: string;
  gradClass: number;
  active: boolean;
};

/**
 * One student someone typed, pasted or uploaded. A student ID or email is preferred. Without
 * either, the student is matched by full name: `name`, or `fName` plus `lName`. Otherwise the
 * other fields only fill in the new student form when the student is not on the student list.
 */
export type IncomingStudent = {
  studentId?: number | string;
  email?: string;
  /** Full name, "First Last", when first and last name are not split. */
  name?: string;
  fName?: string;
  lName?: string;
  gradClass?: number | string;
};

/** The new student form, as typed. */
export type NewStudentForm = {
  studentId: string;
  fName: string;
  lName: string;
  email: string;
  gradClass: string;
};

/** A new student after checkNewStudent: trimmed, title-cased names and a lowercase email. */
export type CheckedStudent = Omit<ListedStudent, "active">;

/** An incoming student that needs a decision before they can join the club. */
export type StudentReview =
  | {
      kind: "notFound";
      key: string;
      /** Who was typed, e.g. "Aang Smith (304512)" or "Student ID 304512". */
      label: string;
      /** Starts the new student form with what was typed. */
      form: NewStudentForm;
      /** Likely typos: students on the list with a close ID or the same name. */
      nearMatches: ListedStudent[];
    }
  | { kind: "inactive"; key: string; student: ListedStudent }
  | {
      kind: "ambiguous";
      key: string;
      /** The name that was typed, e.g. "Aang Smith". */
      name: string;
      /** Every student on the list with that name. All active, or all inactive when none are. */
      candidates: ListedStudent[];
    };

/** A student from search-as-you-type, and whether they are already an active club member. */
export type StudentSearchResult = {
  student: ListedStudent;
  isMember: boolean;
};

export type AddStudentsResult = {
  added: number;
  reactivated: number;
  alreadyMembers: number;
  /** Incoming names or emails that differed from the student list. The list's record was used. */
  listDetailsUsed: number;
  /** Not added yet. Each needs a decision in the add students dialog. */
  review: StudentReview[];
  errors: string[];
};

export type CheckNewStudentResult =
  | { ok: true; student: CheckedStudent; sameName: ListedStudent[] }
  | { ok: false; errors: string[] };

export type StudentListInfo = {
  /** Staff and admins may add students the list missed and reactivate students who left. */
  canAddStudents: boolean;
  /** When the student list was last uploaded, as MM/DD/YYYY, or null if it never was. */
  uploadedOn: string | null;
};

//--------------------------------------------------------------------------------------//
//                                   Other Functions                                    //
//--------------------------------------------------------------------------------------//

// Staff sponsors and admins of this club may add students to the student list and reactivate
// them. Returns the email to record as changed_by, or null for anyone else (club execs).
const studentListEditor = async (clubId: number): Promise<string | null> => {
  const { user, access } = await assertClubAccess(clubId, { permission: "manage_members" });
  return access === "Staff" || access === "Admin" ? user.email : null;
};

const NOT_ALLOWED = "Only a staff sponsor or admin can change the student list. Ask a staff sponsor to add this student.";

const SCHOOL_TIME_ZONE = "America/Indiana/Indianapolis";

const toIds = (ids: number[]) => [...new Set(ids.filter((id) => Number.isInteger(id)))];

const emptyResult = (): AddStudentsResult => ({
  added: 0,
  reactivated: 0,
  alreadyMembers: 0,
  listDetailsUsed: 0,
  review: [],
  errors: [],
});

const toListed = (s: Student): ListedStudent => ({
  studentId: s.studentId,
  fName: s.fName,
  lName: s.lName,
  email: s.email,
  gradClass: s.gradClass,
  active: s.active,
});

const nameOf = (s: { fName: string; lName: string }) => `${s.fName} ${s.lName}`.trim();

const clean = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ");

const clubGroupIds = (clubId: number) =>
  db.select({ groupId: clubMemberGroups.groupId }).from(clubMemberGroups).where(eq(clubMemberGroups.clubId, clubId));

const clubSignUpIds = (clubId: number) =>
  db
    .select({ signUpId: signUps.signUpId })
    .from(signUps)
    .where(
      inArray(
        signUps.categoryId,
        db.select({ categoryId: categoryData.categoryId }).from(categoryData).where(eq(categoryData.clubId, clubId)),
      ),
    );

// One message for students who left school or are not on the student list, e.g.
// "Students 304512, 304530 left school or aren't on the student list, so they can't be put in a group."
const notCurrentMessage = (ids: number[], action: string) =>
  ids.length === 1
    ? `Student ${ids[0]} left school or isn't on the student list, so they can't be ${action}.`
    : `Students ${ids.join(", ")} left school or aren't on the student list, so they can't be ${action}.`;

// Adds memberships for students on the student list, reactivating inactive memberships instead
// of duplicating them. Students who left school or are not on the list are refused.
const addMemberships = async (clubId: number, studentIds: number[]): Promise<AddStudentsResult> => {
  const result = emptyResult();
  const ids = toIds(studentIds);
  if (ids.length === 0) return result;

  const { active, inactive, missing } = await checkCurrentStudents(ids);
  const refused = [...inactive, ...missing];
  if (refused.length > 0) result.errors.push(notCurrentMessage(refused, "added to the club"));
  if (active.length === 0) return result;

  const memberships = await db
    .select({ studentId: studentClubMembership.studentId, isActive: studentClubMembership.membership_status })
    .from(studentClubMembership)
    .where(and(eq(studentClubMembership.clubId, clubId), inArray(studentClubMembership.studentId, active)));
  const membershipByStudent = new Map(memberships.map((m) => [m.studentId, m.isActive ?? true]));

  const newMembers = active.filter((id) => !membershipByStudent.has(id));
  const inactiveMembers = active.filter((id) => membershipByStudent.get(id) === false);
  result.added = newMembers.length;
  result.reactivated = inactiveMembers.length;
  result.alreadyMembers = active.length - newMembers.length - inactiveMembers.length;

  if (newMembers.length > 0) {
    await db.insert(studentClubMembership).values(
      newMembers.map((studentId) => ({ clubId, studentId, membership_status: true, is_exec: false })),
    );
    // A welcome email to each new member (reactivated ones get theirs from reactivateMemberships)
    after(() => emailAddedToClub(clubId, newMembers));
  }
  if (inactiveMembers.length > 0) {
    await reactivateMemberships(clubId, inactiveMembers);
  }
  return result;
};

// Makes club memberships active again and emails each student like a new member. Callers check
// that the students are still at the school first.
const reactivateMemberships = async (clubId: number, ids: number[]) => {
  const changed = await db
    .update(studentClubMembership)
    .set({ membership_status: true })
    .where(
      and(
        eq(studentClubMembership.clubId, clubId),
        inArray(studentClubMembership.studentId, ids),
        sql`coalesce(${studentClubMembership.membership_status}, true) <> true`,
      ),
    )
    .returning({ studentId: studentClubMembership.studentId });

  const reactivated = changed.flatMap((m) => (m.studentId === null ? [] : [m.studentId]));
  if (reactivated.length > 0) after(() => emailAddedToClub(clubId, reactivated));
};

// A typed student ID: up to 6 digits, leading zeros allowed. NaN when it cannot be an ID.
const parseStudentId = (value: unknown): number => {
  const text = clean(value);
  if (!/^\d{1,6}$/.test(text)) return NaN;
  return Number(text);
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// Memberships come from Outreach and names from the student list. Members who left school stay
// listed (flagged leftSchool); members missing from the list read "Unknown Student".
export const getClubMembers = async (clubId: number): Promise<ClubMember[]> => {
  await assertClubAccess(clubId, { section: ["members", "groups", "requests", "lookup", "roles"] });
  const [memberships, groups] = await Promise.all([
    db
      .select({
        studentId: studentClubMembership.studentId,
        isActive: studentClubMembership.membership_status,
        isExec: studentClubMembership.is_exec,
      })
      .from(studentClubMembership)
      .where(eq(studentClubMembership.clubId, clubId)),
    db
      .selectDistinct({
        studentId: studentClubGroupAssignment.studentId,
        groupId: clubMemberGroups.groupId,
        groupName: clubMemberGroups.groupName,
      })
      .from(studentClubGroupAssignment)
      .innerJoin(clubMemberGroups, eq(studentClubGroupAssignment.groupId, clubMemberGroups.groupId))
      .where(eq(clubMemberGroups.clubId, clubId))
      .orderBy(clubMemberGroups.groupName, clubMemberGroups.groupId),
  ]);
  const groupsByStudent = new Map<number, ClubGroup[]>();
  for (const g of groups) {
    if (g.studentId === null) continue;
    const list = groupsByStudent.get(g.studentId) ?? [];
    list.push({ groupId: g.groupId, groupName: g.groupName ?? "" });
    groupsByStudent.set(g.studentId, list);
  }

  // A student listed twice in one club shows once
  const seen = new Set<number>();
  const rows = memberships.filter((m): m is typeof m & { studentId: number } => {
    if (m.studentId === null || seen.has(m.studentId)) return false;
    seen.add(m.studentId);
    return true;
  });
  const students = await getStudentsByIds(rows.map((m) => m.studentId));

  const members = rows.map((m): ClubMember => {
    const student = students.get(m.studentId);
    return {
      studentId: m.studentId,
      fName: student?.fName ?? "Unknown",
      lName: student?.lName ?? "Student",
      email: student?.email ?? "",
      gradClass: student?.gradClass ?? null,
      groups: groupsByStudent.get(m.studentId) ?? [],
      isActive: m.isActive ?? true,
      isExec: m.isExec ?? false,
      leftSchool: student ? !student.active : false,
      unknownStudent: !student,
    };
  });

  // Last name, then first name; unknown students go last, by ID
  const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return members.sort(
    (a, b) =>
      Number(a.unknownStudent) - Number(b.unknownStudent) ||
      byText(a.lName, b.lName) ||
      byText(a.fName, b.fName) ||
      a.studentId - b.studentId,
  );
};

export const getClubGroups = async (clubId: number): Promise<ClubGroup[]> => {
  await assertClubAccess(clubId, { section: ["members", "groups"] });
  const groups = await db
    .select({ groupId: clubMemberGroups.groupId, groupName: clubMemberGroups.groupName })
    .from(clubMemberGroups)
    .where(eq(clubMemberGroups.clubId, clubId))
    .orderBy(clubMemberGroups.groupName);
  return groups.map((g) => ({ groupId: g.groupId, groupName: g.groupName ?? "" }));
};

// What the add students dialog needs to word its questions about the student list.
export const getStudentListInfo = async (clubId: number): Promise<StudentListInfo> => {
  const [editor, upload] = await Promise.all([studentListEditor(clubId), getLatestRosterUpload()]);
  return {
    canAddStudents: editor !== null,
    uploadedOn: upload
      ? upload.uploadedAt.toLocaleDateString("en-US", {
          timeZone: SCHOOL_TIME_ZONE,
          month: "2-digit",
          day: "2-digit",
          year: "numeric",
        })
      : null,
  };
};

// Search-as-you-type for adding one student: the whole student list, students who left school
// included (they can be reactivated). Needs at least 2 characters.
export const searchStudentList = async (clubId: number, query: string): Promise<StudentSearchResult[]> => {
  await assertClubAccess(clubId, { permission: "manage_members" });
  if (clean(query).length < 2) return [];

  const students = await searchStudents(query);
  if (students.length === 0) return [];

  const memberships = await db
    .select({ studentId: studentClubMembership.studentId })
    .from(studentClubMembership)
    .where(
      and(
        eq(studentClubMembership.clubId, clubId),
        inArray(studentClubMembership.studentId, students.map((s) => s.studentId)),
        sql`coalesce(${studentClubMembership.membership_status}, true)`,
      ),
    );
  const members = new Set(memberships.map((m) => m.studentId));

  return students.map((s) => ({ student: toListed(s), isMember: members.has(s.studentId) }));
};

//--------------------------------------------------------------------------------------//
//                                          Add                                         //
//--------------------------------------------------------------------------------------//

// Adds students to the club by student ID or email. Active students on the student list get a
// membership right away. Students the list does not have, and students who left school, come
// back in `review` for a decision (addNewStudentToClub / reactivateStudentForClub). The student
// list's record always wins over typed names and emails.
export const addStudentsToClub = async (clubId: number, students: IncomingStudent[]): Promise<AddStudentsResult> => {
  await assertClubAccess(clubId, { permission: "manage_members" });
  const result = emptyResult();

  // Read each row's ID and email. Rows with only a name are matched by name below.
  const rows: { studentId: number | null; email: string; input: IncomingStudent; label: string }[] = [];
  const nameRows = new Map<string, { name: string; input: IncomingStudent }>();
  students.forEach((input, i) => {
    const rawId = clean(input.studentId);
    const email = clean(input.email).toLowerCase();
    const label = rawId || email || `Row ${i + 1}`;

    if (!rawId && !email) {
      // Blank rows are skipped. A name needs both a first and a last name to be matched.
      const name = clean(input.name) || nameOf({ fName: clean(input.fName), lName: clean(input.lName) });
      if (!name) return;
      if (name.split(" ").length < 2) {
        result.errors.push(`${name}: enter a first and last name, or better, a student ID or email.`);
        return;
      }
      const key = name.toLowerCase();
      if (!nameRows.has(key)) nameRows.set(key, { name, input });
      return;
    }
    if (!rawId && !isStudentEmail(email)) {
      result.errors.push(`${email}: enter a student ID or an email ending in @${STUDENT_EMAIL_DOMAIN}.`);
      return;
    }
    const studentId = rawId ? parseStudentId(rawId) : null;
    if (studentId !== null && !isValidStudentId(studentId)) {
      result.errors.push(`${label}: student IDs are up to 6 digits.`);
      return;
    }
    rows.push({ studentId, email, input, label });
  });
  if (rows.length === 0 && nameRows.size === 0) return result;

  const [byId, byEmail, byName] = await Promise.all([
    getStudentsByIds(rows.flatMap((r) => (r.studentId === null ? [] : [r.studentId]))),
    findStudentsByEmails(rows.map((r) => r.email).filter(Boolean)),
    findStudentsByNames([...nameRows.keys()]),
  ]);

  const toMember = new Set<number>();
  const inactive = new Map<number, Student>();
  const notFound = new Map<string, (typeof rows)[number]>();

  for (const row of rows) {
    const emailOwner = row.email ? byEmail.get(row.email) : undefined;
    let student: Student | undefined;

    if (row.studentId !== null) {
      // An email that belongs to a different student is a mistake in this row
      if (emailOwner && emailOwner.studentId !== row.studentId) {
        result.errors.push(
          `Student ${row.studentId}: ${row.email} belongs to ${nameOf(emailOwner)} (${emailOwner.studentId}).`,
        );
        continue;
      }
      student = byId.get(row.studentId);
    } else {
      student = emailOwner;
    }

    if (!student) {
      const key = row.studentId !== null ? `id:${row.studentId}` : `email:${row.email}`;
      if (!notFound.has(key)) notFound.set(key, row);
      continue;
    }

    // Typed details that differ from the list are ignored
    const fName = clean(row.input.fName).toLowerCase();
    const lName = clean(row.input.lName).toLowerCase();
    if (
      (row.email && row.email !== student.email) ||
      (fName && fName !== student.fName.toLowerCase()) ||
      (lName && lName !== student.lName.toLowerCase())
    ) {
      result.listDetailsUsed++;
    }

    if (student.active) toMember.add(student.studentId);
    else inactive.set(student.studentId, student);
  }

  // Name only: one student still at the school with that name is added. Several need a pick.
  // A name that only students who left school have goes to reactivating (with a pick if several).
  const ambiguous: StudentReview[] = [];
  const notFoundByName: { key: string; name: string; input: IncomingStudent }[] = [];
  for (const [key, { name, input }] of nameRows) {
    const matches = byName.get(key) ?? [];
    const current = matches.filter((s) => s.active);
    const candidates = current.length > 0 ? current : matches;

    if (candidates.length === 0) notFoundByName.push({ key: `name:${key}`, name, input });
    else if (candidates.length > 1) {
      ambiguous.push({ kind: "ambiguous", key: `name:${key}`, name, candidates: candidates.map(toListed) });
    } else if (candidates[0].active) toMember.add(candidates[0].studentId);
    else inactive.set(candidates[0].studentId, candidates[0]);
  }

  // Students the list does not have, with likely typos to pick from first
  const notFoundReviews = await Promise.all(
    [...notFound].map(async ([key, row]): Promise<StudentReview> => {
      const fName = clean(row.input.fName);
      const lName = clean(row.input.lName);
      const name = nameOf({ fName, lName });
      const idText = row.studentId !== null ? toSsotId(row.studentId) : "";
      const nearMatches = await findNearMatches({ studentId: row.studentId ?? undefined, fName, lName });
      return {
        kind: "notFound",
        key,
        label: name ? `${name} (${idText || row.email})` : idText ? `Student ID ${idText}` : row.email,
        form: { studentId: idText, fName, lName, email: row.email, gradClass: clean(row.input.gradClass) },
        nearMatches: nearMatches.map(toListed),
      };
    }),
  );

  // Names nobody on the list has start the new student form with the name filled in
  const nameReviews = notFoundByName.map(({ key, name, input }): StudentReview => {
    const [first, ...rest] = name.split(" ");
    return {
      kind: "notFound",
      key,
      label: name,
      form: {
        studentId: "",
        fName: clean(input.fName) || first,
        lName: clean(input.lName) || rest.join(" "),
        email: "",
        gradClass: clean(input.gradClass),
      },
      nearMatches: [],
    };
  });

  const added = await addMemberships(clubId, [...toMember]);
  return {
    ...added,
    listDetailsUsed: result.listDetailsUsed,
    review: [
      ...ambiguous,
      ...notFoundReviews,
      ...nameReviews,
      ...[...inactive.values()].map((s): StudentReview => ({ kind: "inactive", key: `id:${s.studentId}`, student: toListed(s) })),
    ],
    errors: [...result.errors, ...added.errors],
  };
};

// Checks the new student form before the confirm screen: the same rules as the student list,
// plus an ID or email that is already taken. sameName lists students on the list with the same
// name, in case the new student is one of them.
export const checkNewStudent = async (clubId: number, input: NewStudentForm): Promise<CheckNewStudentResult> => {
  if ((await studentListEditor(clubId)) === null) return { ok: false, errors: [NOT_ALLOWED] };

  const checked = validateNewStudent(input);
  if (!checked.ok) return { ok: false, errors: checked.errors };

  const student = checked.value;
  const [byId, byEmail, sameName] = await Promise.all([
    getStudentsByIds([student.studentId]).then((found) => found.get(student.studentId)),
    findStudentsByEmails([student.email]).then((found) => found.get(student.email)),
    findNearMatches({ fName: student.fName, lName: student.lName }),
  ]);

  const errors: string[] = [];
  if (byId) errors.push(`Student ID ${toSsotId(student.studentId)} already belongs to ${nameOf(byId)}.`);
  if (byEmail && byEmail.studentId !== student.studentId) {
    errors.push(`${student.email} already belongs to ${nameOf(byEmail)} (${byEmail.studentId}).`);
  }
  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    student,
    // With no ID given, findNearMatches only returns students with the same name
    sameName: sameName.map(toListed),
  };
};

// Adds a student the student list missed (staff and admins only), then adds them to the club.
// The student is on the list right away; admins review manual adds later in the Admin App.
export const addNewStudentToClub = async (clubId: number, input: NewStudentForm): Promise<AddStudentsResult> => {
  const changedBy = await studentListEditor(clubId);
  if (changedBy === null) return { ...emptyResult(), errors: [NOT_ALLOWED] };

  const added = await addStudentManually(input, changedBy);
  if (added.ok) return addMemberships(clubId, [added.student.studentId]);

  // Someone else added the same student a moment ago: treat them as added
  if (added.reason === "id_taken" && added.existing) {
    const existing = added.existing;
    if (existing.active) return addMemberships(clubId, [existing.studentId]);
    return { ...emptyResult(), review: [{ kind: "inactive", key: `id:${existing.studentId}`, student: toListed(existing) }] };
  }
  return { ...emptyResult(), errors: [added.message] };
};

// Puts a student who left school back on the student list (staff and admins only), then adds
// them to the club.
export const reactivateStudentForClub = async (clubId: number, studentId: number): Promise<AddStudentsResult> => {
  const changedBy = await studentListEditor(clubId);
  if (changedBy === null) return { ...emptyResult(), errors: [NOT_ALLOWED] };

  const reactivated = await reactivateStudent(studentId, changedBy);
  // Someone else may have reactivated them already, which is just as good
  if (!reactivated.ok && reactivated.reason === "not_found") return { ...emptyResult(), errors: [reactivated.message] };
  return addMemberships(clubId, [studentId]);
};

//--------------------------------------------------------------------------------------//
//                                        Update                                        //
//--------------------------------------------------------------------------------------//

// Deactivating keeps the membership and all club history. Making an inactive member active
// again emails them like a new member; deactivating sends nothing. Members who left school
// cannot be made active.
export const setMembersActive = async (
  clubId: number,
  studentIds: number[],
  active: boolean,
): Promise<{ success: boolean; count: number; error?: string }> => {
  await assertClubAccess(clubId, { permission: "manage_members" });
  const ids = toIds(studentIds);
  if (ids.length === 0) return { success: true, count: 0 };

  if (active) {
    const { inactive, missing } = await checkCurrentStudents(ids);
    const refused = [...inactive, ...missing];
    if (refused.length > 0) return { success: false, count: 0, error: notCurrentMessage(refused, "reactivated") };

    await reactivateMemberships(clubId, ids);
    return { success: true, count: ids.length };
  }

  await db
    .update(studentClubMembership)
    .set({ membership_status: false })
    .where(and(eq(studentClubMembership.clubId, clubId), inArray(studentClubMembership.studentId, ids)));
  return { success: true, count: ids.length };
};

const groupInClub = async (clubId: number, groupId: number) => {
  const [group] = await db
    .select({ groupId: clubMemberGroups.groupId })
    .from(clubMemberGroups)
    .where(and(eq(clubMemberGroups.groupId, groupId), eq(clubMemberGroups.clubId, clubId)));
  return !!group;
};

// Adds students to one group in this club. Their other groups stay, since a student can be in
// several. Students already in the group are skipped. Students who left school cannot join a group.
export const addMembersToGroup = async (
  clubId: number,
  studentIds: number[],
  groupId: number,
): Promise<{ success: boolean; count: number; error?: string }> => {
  await assertClubAccess(clubId, { section: ["members", "groups"] });
  const ids = toIds(studentIds);
  if (ids.length === 0) return { success: true, count: 0 };

  const [inClub, current, existing] = await Promise.all([
    groupInClub(clubId, groupId),
    checkCurrentStudents(ids),
    db
      .select({ studentId: studentClubGroupAssignment.studentId })
      .from(studentClubGroupAssignment)
      .where(and(eq(studentClubGroupAssignment.groupId, groupId), inArray(studentClubGroupAssignment.studentId, ids))),
  ]);
  if (!inClub) return { success: false, count: 0, error: "That group is not in this club." };

  const refused = [...current.inactive, ...current.missing];
  if (refused.length > 0) return { success: false, count: 0, error: notCurrentMessage(refused, "put in a group") };

  const already = new Set(existing.map((e) => e.studentId));
  const joining = ids.filter((id) => !already.has(id));
  if (joining.length > 0) {
    await db.insert(studentClubGroupAssignment).values(joining.map((studentId) => ({ studentId, groupId })));
  }
  return { success: true, count: ids.length };
};

// Takes students out of one group in this club, or out of every group when groupId is null.
export const removeMembersFromGroup = async (
  clubId: number,
  studentIds: number[],
  groupId: number | null,
): Promise<{ success: boolean; count: number; error?: string }> => {
  await assertClubAccess(clubId, { section: ["members", "groups"] });
  const ids = toIds(studentIds);
  if (ids.length === 0) return { success: true, count: 0 };
  if (groupId !== null && !(await groupInClub(clubId, groupId))) {
    return { success: false, count: 0, error: "That group is not in this club." };
  }

  await db
    .delete(studentClubGroupAssignment)
    .where(
      and(
        inArray(studentClubGroupAssignment.studentId, ids),
        groupId === null
          ? inArray(studentClubGroupAssignment.groupId, clubGroupIds(clubId))
          : eq(studentClubGroupAssignment.groupId, groupId),
      ),
    );
  return { success: true, count: ids.length };
};

//--------------------------------------------------------------------------------------//
//                                        Delete                                        //
//--------------------------------------------------------------------------------------//

// Removes the membership and everything the students have in this club: group, roles,
// logged and additional hours, opportunity sign ups and event attendance. The student record stays.
export const removeMembersAndHistory = async (clubId: number, studentIds: number[]) => {
  await assertClubAccess(clubId, { permission: "manage_members" });
  const ids = toIds(studentIds);
  if (ids.length === 0) return { success: true, count: 0 };

  await db.batch([
    db
      .delete(studentClubGroupAssignment)
      .where(
        and(
          inArray(studentClubGroupAssignment.studentId, ids),
          inArray(studentClubGroupAssignment.groupId, clubGroupIds(clubId)),
        ),
      ),
    db
      .delete(studentRoleAssignment)
      .where(and(eq(studentRoleAssignment.clubId, clubId), inArray(studentRoleAssignment.studentId, ids))),
    db
      .delete(registrations)
      .where(and(inArray(registrations.studentId, ids), inArray(registrations.signUpId, clubSignUpIds(clubId)))),
    db.delete(loggedHours).where(and(eq(loggedHours.clubId, clubId), inArray(loggedHours.studentId, ids))),
    db.delete(additionalHours).where(and(eq(additionalHours.clubId, clubId), inArray(additionalHours.studentId, ids))),
    db
      .delete(clubEventAttendance)
      .where(
        and(
          inArray(clubEventAttendance.studentId, ids),
          inArray(
            clubEventAttendance.eventId,
            db.select({ eventId: clubEvents.eventId }).from(clubEvents).where(eq(clubEvents.clubId, clubId)),
          ),
        ),
      ),
    db
      .delete(studentClubMembership)
      .where(and(eq(studentClubMembership.clubId, clubId), inArray(studentClubMembership.studentId, ids))),
  ]);

  // Deleted requests can change the Hour Requests badge in the side nav
  refresh();
  return { success: true, count: ids.length };
};
