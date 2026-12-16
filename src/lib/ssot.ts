import "server-only";
import { and, asc, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { ssotDb } from "@/db/ssot";
import { otherAppAdmin, rosterUploads, schoolAdminData, studentChanges, studentData } from "@/db/ssotSchema";
import { STUDENT_EMAIL_DOMAIN, isStudentEmail } from "@/lib/studentEmail";
import { toTitleCase } from "@/lib/toTitleCase";

// Students and school admins come from hse-ssot, the shared HSE database that the Admin App
// owns. This is the only module the rest of Outreach should use to read or write them.
//
// Outreach keeps student IDs as integers everywhere (its own student_id columns included), while
// hse-ssot stores them as 6 digit text with leading zeros. Every function here takes and returns
// integer IDs and converts at the boundary with toSsotId / fromSsotId. hse-ssot's grad_year is
// called gradClass here, like the rest of Outreach.
//
// Students are never deleted, only made inactive (graduated or left), so lookups by ID include
// inactive students unless a function says otherwise. Outreach never edits names, emails or grad
// years; it can only add a student the roster missed or reactivate one, and each of those also
// writes a student_changes row for the Admin App's review queue.

export type Student = {
  studentId: number;
  fName: string;
  lName: string;
  email: string;
  gradClass: number;
  active: boolean;
  source: "roster" | "manual";
};

export type SchoolAdmin = {
  adminId: string;
  email: string;
  fName: string;
  lName: string;
};

// A student someone typed in, before validateNewStudent checks and cleans it up.
export type NewStudentInput = {
  studentId: number | string;
  fName: string;
  lName: string;
  email: string;
  gradClass: number | string;
};

// A student after validateNewStudent: trimmed, title-cased names, lowercase email.
export type NewStudent = {
  studentId: number;
  fName: string;
  lName: string;
  email: string;
  gradClass: number;
};

export type AddStudentResult =
  | { ok: true; student: Student }
  | { ok: false; reason: "id_taken" | "email_taken" | "invalid"; message: string; existing?: Student };

export type ReactivateStudentResult =
  | { ok: true; student: Student }
  | { ok: false; reason: "not_found" | "already_active"; message: string };

// Written to student_changes.app so the Admin App knows which app made a change.
export const SSOT_APP = "royals_outreach";

// The most students findNearMatches returns.
const NEAR_MATCH_LIMIT = 10;

// Most students one search-as-you-type query returns.
const SEARCH_LIMIT = 8;

// Keeps each IN (...) list well under Postgres's 65535 parameter limit.
const ID_CHUNK_SIZE = 5000;

//--------------------------------------------------------------------------------------//
//                                       Student IDs                                    //
//--------------------------------------------------------------------------------------//

// True for a number that can be a school student ID (6 digits once padded with zeros).
export const isValidStudentId = (id: number): boolean => Number.isInteger(id) && id >= 0 && id <= 999_999;

// Outreach's integer ID -> hse-ssot's 6 digit text, e.g. 12345 -> "012345".
export const toSsotId = (id: number): string => String(id).padStart(6, "0");

// hse-ssot's 6 digit text -> Outreach's integer ID, e.g. "012345" -> 12345.
export const fromSsotId = (id: string): number => Number(id);

// The grad years a new student may have, the same range the Admin App allows.
export const getGradYearRange = (now = new Date()): { min: number; max: number } => {
  const year = now.getFullYear();
  return { min: year - 1, max: year + 6 };
};

//--------------------------------------------------------------------------------------//
//                                   Other Functions                                    //
//--------------------------------------------------------------------------------------//

const studentColumns = {
  studentId: studentData.studentId,
  fName:     studentData.fName,
  lName:     studentData.lName,
  email:     studentData.email,
  gradYear:  studentData.gradYear,
  active:    studentData.active,
  source:    studentData.source,
};

type StudentRow = { studentId: string; fName: string; lName: string; email: string; gradYear: number; active: boolean; source: string };

const toStudent = (row: StudentRow): Student => ({
  studentId: fromSsotId(row.studentId),
  fName:     row.fName,
  lName:     row.lName,
  email:     row.email,
  gradClass: row.gradYear,
  active:    row.active,
  source:    row.source === "manual" ? "manual" : "roster",
});

// Unique hse-ssot IDs for a list of Outreach IDs. IDs that cannot be student IDs are dropped,
// since they can never match a row.
const toSsotIds = (ids: number[]): string[] => [...new Set(ids.filter(isValidStudentId))].map(toSsotId);

// Runs a query once per chunk of IDs (in parallel) and joins the rows.
const inChunks = async <T>(ids: string[], query: (chunk: string[]) => Promise<T[]>): Promise<T[]> => {
  if (ids.length === 0) return [];

  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK_SIZE) chunks.push(ids.slice(i, i + ID_CHUNK_SIZE));
  return (await Promise.all(chunks.map(query))).flat();
};

// Last name, then first name, then ID, ignoring case.
const byName = (a: Student, b: Student) =>
  a.lName.localeCompare(b.lName, undefined, { sensitivity: "base" }) ||
  a.fName.localeCompare(b.fName, undefined, { sensitivity: "base" }) ||
  a.studentId - b.studentId;

// Trims and collapses inner spaces.
const clean = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ");

// Escapes LIKE wildcards so a search for "50%" matches the text "50%".
const likeContains = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// Each student's active flag, keyed by Outreach ID. IDs not in hse-ssot are missing from the map.
const getActiveFlags = async (ids: number[]): Promise<Map<number, boolean>> => {
  const rows = await inChunks(toSsotIds(ids), (chunk) =>
    ssotDb
      .select({ studentId: studentData.studentId, active: studentData.active })
      .from(studentData)
      .where(inArray(studentData.studentId, chunk)),
  );
  return new Map(rows.map((r) => [fromSsotId(r.studentId), r.active]));
};

// The constraint a Postgres unique violation (23505) names, or null for any other error.
// Drizzle may wrap the driver's error, so this follows the cause chain.
const uniqueViolation = (error: unknown): string | null => {
  for (let e = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const { code, constraint } = e as { code?: unknown; constraint?: unknown };
    if (code === "23505") return typeof constraint === "string" ? constraint : "";
  }
  return null;
};

const fullName = (student: Pick<Student, "fName" | "lName">) => `${student.fName} ${student.lName}`;

const idTaken = (studentId: number, existing?: Student): AddStudentResult => ({
  ok: false,
  reason: "id_taken",
  message: existing
    ? `Student ID ${toSsotId(studentId)} already belongs to ${fullName(existing)}.`
    : `Student ID ${toSsotId(studentId)} is already on the student list.`,
  existing,
});

const emailTaken = (email: string, existing?: Student): AddStudentResult => ({
  ok: false,
  reason: "email_taken",
  message: existing
    ? `${email} already belongs to ${fullName(existing)} (${toSsotId(existing.studentId)}).`
    : `${email} is already used by another student.`,
  existing,
});

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// Students by Outreach ID, inactive ones included. IDs not in hse-ssot are left out of the map.
export const getStudentsByIds = async (ids: number[]): Promise<Map<number, Student>> => {
  const rows = await inChunks(toSsotIds(ids), (chunk) =>
    ssotDb.select(studentColumns).from(studentData).where(inArray(studentData.studentId, chunk)),
  );
  return new Map(rows.map((row) => [fromSsotId(row.studentId), toStudent(row)]));
};

// One student by Outreach ID, active or not. Null when hse-ssot has no such student.
export const getStudent = async (id: number): Promise<Student | null> => {
  if (!isValidStudentId(id)) return null;

  const [row] = await ssotDb.select(studentColumns).from(studentData).where(eq(studentData.studentId, toSsotId(id))).limit(1);
  return row ? toStudent(row) : null;
};

// Every student (or only active ones), sorted by last name, then first name.
export const getAllStudents = async (opts: { activeOnly?: boolean } = {}): Promise<Student[]> => {
  const rows = await ssotDb
    .select(studentColumns)
    .from(studentData)
    .where(opts.activeOnly ? eq(studentData.active, true) : undefined);
  return rows.map(toStudent).sort(byName);
};

// The distinct grad classes in hse-ssot (or only among active students), oldest first.
export const getGradClasses = async (opts: { activeOnly?: boolean } = {}): Promise<number[]> => {
  const rows = await ssotDb
    .selectDistinct({ gradYear: studentData.gradYear })
    .from(studentData)
    .where(opts.activeOnly ? eq(studentData.active, true) : undefined)
    .orderBy(asc(studentData.gradYear));
  return rows.map((r) => r.gradYear);
};

// The IDs from the list that belong to active students.
export const getActiveStudentIds = async (ids: number[]): Promise<Set<number>> => {
  const flags = await getActiveFlags(ids);
  return new Set([...flags].filter(([, active]) => active).map(([id]) => id));
};

// Sorts IDs into current students, inactive students and IDs hse-ssot does not have. This
// replaces the old foreign keys to student_user_data: check IDs with it before inserting rows
// that point at students. Each ID appears once, in the order first given.
export const checkCurrentStudents = async (
  ids: number[],
): Promise<{ active: number[]; inactive: number[]; missing: number[] }> => {
  const result = { active: [] as number[], inactive: [] as number[], missing: [] as number[] };
  const unique = [...new Set(ids)];
  if (unique.length === 0) return result;

  const flags = await getActiveFlags(unique);
  for (const id of unique) {
    const active = flags.get(id);
    if (active === undefined) result.missing.push(id);
    else if (active) result.active.push(id);
    else result.inactive.push(id);
  }
  return result;
};

// Students among the given IDs whose "first last" name, email or ID contains the query, ignoring
// case, sorted by last name, then first name. A blank query returns all of them. Used to search
// a known set of students, like a club's members.
export const searchStudentsAmong = async (
  ids: number[],
  query: string,
  opts: { activeOnly?: boolean } = {},
): Promise<Student[]> => {
  const text = clean(query);
  const pattern = likeContains(text);
  const matches = text
    ? or(
        ilike(sql`${studentData.fName} || ' ' || ${studentData.lName}`, pattern),
        ilike(studentData.email, pattern),
        ilike(studentData.studentId, pattern),
      )
    : undefined;

  const rows = await inChunks(toSsotIds(ids), (chunk) =>
    ssotDb
      .select(studentColumns)
      .from(studentData)
      .where(and(inArray(studentData.studentId, chunk), opts.activeOnly ? eq(studentData.active, true) : undefined, matches)),
  );
  return rows.map(toStudent).sort(byName);
};

// Search-as-you-type over the whole student list. Every word typed must appear in the first name,
// last name, email or ID (ignoring case), so "aang sm" finds Aang Smith. Students still at the
// school come first, then by last name and first name; at most `limit` students.
export const searchStudents = async (query: string, limit = SEARCH_LIMIT): Promise<Student[]> => {
  const words = clean(query).split(" ").filter(Boolean).slice(0, 5);
  if (words.length === 0) return [];

  const rows = await ssotDb
    .select(studentColumns)
    .from(studentData)
    .where(
      and(
        ...words.map((word) => {
          const pattern = likeContains(word);
          return or(
            ilike(studentData.fName, pattern),
            ilike(studentData.lName, pattern),
            ilike(studentData.email, pattern),
            ilike(studentData.studentId, pattern),
          );
        }),
      ),
    )
    .orderBy(desc(studentData.active), asc(studentData.lName), asc(studentData.fName), asc(studentData.studentId))
    .limit(limit);
  return rows.map(toStudent);
};

// Students whose full name ("first last") matches exactly, ignoring case and extra spaces, keyed by
// the lowercase name. Inactive students are included. A name can belong to more than one student,
// and names not on the list are left out.
export const findStudentsByNames = async (names: string[]): Promise<Map<string, Student[]>> => {
  const wanted = [...new Set(names.map((n) => clean(n).toLowerCase()).filter(Boolean))];
  const listName = sql<string>`lower(regexp_replace(trim(${studentData.fName} || ' ' || ${studentData.lName}), '\\s+', ' ', 'g'))`;

  const rows = await inChunks(wanted, (chunk) =>
    ssotDb.select(studentColumns).from(studentData).where(inArray(listName, chunk)),
  );

  const matches = new Map<string, Student[]>();
  for (const student of rows.map(toStudent).sort(byName)) {
    const key = clean(fullName(student)).toLowerCase();
    matches.set(key, [...(matches.get(key) ?? []), student]);
  }
  return matches;
};

// Students by email (case-insensitive), keyed by lowercase email. Unknown emails are left out.
export const findStudentsByEmails = async (emails: string[]): Promise<Map<string, Student>> => {
  const wanted = [...new Set(emails.map((e) => String(e ?? "").trim().toLowerCase()).filter(Boolean))];

  // hse-ssot stores emails lowercase, so a plain match uses its unique index
  const rows = await inChunks(wanted, (chunk) =>
    ssotDb.select(studentColumns).from(studentData).where(inArray(studentData.email, chunk)),
  );
  return new Map(rows.map((row) => [row.email, toStudent(row)]));
};

// When the last roster file was applied in the Admin App, or null if there has been none.
export const getLatestRosterUpload = async (): Promise<{ uploadedAt: Date } | null> => {
  const [upload] = await ssotDb
    .select({ uploadedAt: rosterUploads.uploadedAt })
    .from(rosterUploads)
    .orderBy(desc(rosterUploads.uploadedAt))
    .limit(1);
  return upload ?? null;
};

// Students someone may have meant when typing a new student: IDs one digit off or with two
// neighboring digits swapped, and students with the same first and last name (ignoring case).
// The exact ID is never included (look that up with getStudent). Same-name matches come first,
// then the rest by name; at most NEAR_MATCH_LIMIT students.
export const findNearMatches = async (input: { studentId?: number; fName?: string; lName?: string }): Promise<Student[]> => {
  const exactId = input.studentId !== undefined && isValidStudentId(input.studentId) ? toSsotId(input.studentId) : null;

  // Every ID one typo away: each digit changed, and each pair of neighbors swapped
  const variants = new Set<string>();
  if (exactId) {
    for (let i = 0; i < exactId.length; i++) {
      for (let digit = 0; digit <= 9; digit++) {
        variants.add(exactId.slice(0, i) + digit + exactId.slice(i + 1));
      }
      if (i < exactId.length - 1) {
        variants.add(exactId.slice(0, i) + exactId[i + 1] + exactId[i] + exactId.slice(i + 2));
      }
    }
    variants.delete(exactId);
  }

  const fName = clean(input.fName).toLowerCase();
  const lName = clean(input.lName).toLowerCase();
  const sameName = fName && lName
    ? and(eq(sql`lower(${studentData.fName})`, fName), eq(sql`lower(${studentData.lName})`, lName))
    : undefined;

  const conditions: SQL[] = [];
  if (variants.size > 0) conditions.push(inArray(studentData.studentId, [...variants]));
  if (sameName) conditions.push(sameName);
  if (conditions.length === 0) return [];

  const rows = await ssotDb
    .select(studentColumns)
    .from(studentData)
    .where(and(or(...conditions), exactId ? ne(studentData.studentId, exactId) : undefined))
    .orderBy(
      sameName ? sql`case when ${sameName} then 0 else 1 end` : sql`0`,
      sql`lower(${studentData.lName})`,
      sql`lower(${studentData.fName})`,
      asc(studentData.studentId),
    )
    .limit(NEAR_MATCH_LIMIT);
  return rows.map(toStudent);
};

// A school admin by email (case-insensitive), or null. Outreach's admins are hse-ssot's
// school_admin_data rows only.
export const findSchoolAdminByEmail = async (email: string): Promise<SchoolAdmin | null> => {
  const wanted = String(email ?? "").trim().toLowerCase();
  if (!wanted) return null;

  const [admin] = await ssotDb
    .select({
      adminId: schoolAdminData.adminId,
      email:   schoolAdminData.email,
      fName:   schoolAdminData.fName,
      lName:   schoolAdminData.lName,
    })
    .from(schoolAdminData)
    .where(eq(schoolAdminData.email, wanted))
    .limit(1);
  return admin ?? null;
};

// The first app admin (other_app_admin, lowest id) with an HSE staff address, lowercase, or
// null when none has one. Emails use it as their default Reply-To (src/lib/email.ts).
export const findStaffAppAdminEmail = async (): Promise<string | null> => {
  const email = sql<string>`lower(trim(${otherAppAdmin.email}))`;
  const [admin] = await ssotDb
    .select({ email })
    .from(otherAppAdmin)
    .where(sql`${email} like '%@hse.k12.in.us'`)
    .orderBy(asc(otherAppAdmin.id))
    .limit(1);
  return admin?.email ?? null;
};

//--------------------------------------------------------------------------------------//
//                                          Add                                         //
//--------------------------------------------------------------------------------------//

// Checks a student someone typed in, with the Admin App's rules: a 6 digit ID, first and last
// name, a school student email and a grad year in getGradYearRange. Trims and title-cases names
// (like members.tsx) and lowercases the email. A string ID must be exactly 6 digits; a number
// ID is padded with zeros.
export const validateNewStudent = (
  input: NewStudentInput,
  now = new Date(),
): { ok: true; value: NewStudent } | { ok: false; errors: string[] } => {
  const errors: string[] = [];

  const rawId = typeof input.studentId === "number" ? input.studentId : clean(input.studentId);
  let studentId = NaN;
  if (rawId === "") errors.push("Student ID is required.");
  else if (typeof rawId === "string" && !/^\d{6}$/.test(rawId)) errors.push("Student ID must be 6 digits.");
  else {
    studentId = Number(rawId);
    if (!isValidStudentId(studentId)) errors.push("Student ID must be 6 digits.");
  }

  const fName = toTitleCase(clean(input.fName)) ?? "";
  const lName = toTitleCase(clean(input.lName)) ?? "";
  if (!fName) errors.push("First name is required.");
  else if (fName.length > 100) errors.push("First name is too long.");
  if (!lName) errors.push("Last name is required.");
  else if (lName.length > 100) errors.push("Last name is too long.");

  const email = clean(input.email).toLowerCase();
  if (!email) errors.push("Email is required.");
  else if (!isStudentEmail(email)) errors.push(`Email must end in @${STUDENT_EMAIL_DOMAIN}.`);

  const { min, max } = getGradYearRange(now);
  const rawGrad = clean(input.gradClass);
  const gradClass = Number(rawGrad);
  if (!rawGrad) errors.push("Grad class is required.");
  else if (!/^\d{4}$/.test(rawGrad)) errors.push("Grad class must be a 4 digit year.");
  else if (gradClass < min || gradClass > max) errors.push(`Grad class must be between ${min} and ${max}.`);

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { studentId, fName, lName, email, gradClass } };
};

// Adds a student the last roster upload missed (staff and admins only, never student execs).
// The student and its 'manual_add' student_changes row are written together in one transaction.
// changedBy is the signed-in staff member's or admin's email. When the ID is already taken,
// existing is that student, so a caller racing another add can treat it as already added.
export const addStudentManually = async (input: NewStudentInput, changedBy: string): Promise<AddStudentResult> => {
  const checked = validateNewStudent(input);
  if (!checked.ok) return { ok: false, reason: "invalid", message: checked.errors.join(" ") };

  const actor = changedBy.trim().toLowerCase();
  if (!actor) return { ok: false, reason: "invalid", message: "Missing the email of the person adding the student." };

  const student = checked.value;
  const [byId, byEmail] = await Promise.all([
    getStudent(student.studentId),
    findStudentsByEmails([student.email]).then((found) => found.get(student.email)),
  ]);
  if (byId) return idTaken(student.studentId, byId);
  if (byEmail) return emailTaken(student.email, byEmail);

  const ssotId = toSsotId(student.studentId);
  try {
    const [[inserted]] = await ssotDb.batch([
      ssotDb
        .insert(studentData)
        .values({
          studentId: ssotId,
          fName:     student.fName,
          lName:     student.lName,
          email:     student.email,
          gradYear:  student.gradClass,
          active:    true,
          source:    "manual",
          addedBy:   actor,
        })
        .returning(studentColumns),
      ssotDb.insert(studentChanges).values({
        studentId: ssotId,
        action:    "manual_add",
        changedBy: actor,
        app:       SSOT_APP,
        details:   {
          f_name:    [null, student.fName],
          l_name:    [null, student.lName],
          email:     [null, student.email],
          grad_year: [null, student.gradClass],
        },
      }),
    ]);
    return { ok: true, student: toStudent(inserted) };
  } catch (error) {
    // Someone else added the same ID or email after the checks above
    const constraint = uniqueViolation(error);
    if (constraint === null) throw error;

    if (constraint.includes("email")) {
      const existing = (await findStudentsByEmails([student.email])).get(student.email);
      return emailTaken(student.email, existing);
    }
    return idTaken(student.studentId, (await getStudent(student.studentId)) ?? undefined);
  }
};

//--------------------------------------------------------------------------------------//
//                                        Update                                        //
//--------------------------------------------------------------------------------------//

// Makes an inactive student active again (staff and admins only), with its 'reactivate'
// student_changes row. Both happen in one statement, and only when the student really was
// inactive, so two people reactivating at once log one change. The royals_outreach role may
// update only student_data.active, so nothing else about the student can change here.
export const reactivateStudent = async (id: number, changedBy: string): Promise<ReactivateStudentResult> => {
  const notFound: ReactivateStudentResult = { ok: false, reason: "not_found", message: `No student has ID ${toSsotId(id)}.` };
  if (!isValidStudentId(id)) return notFound;

  const actor = changedBy.trim().toLowerCase();
  if (!actor) throw new Error("reactivateStudent needs the email of the person reactivating the student");

  const ssotId = toSsotId(id);
  const details = JSON.stringify({ active: [false, true] });
  const { rows } = await ssotDb.execute<{
    student_id: string;
    f_name: string;
    l_name: string;
    email: string;
    grad_year: number;
    active: boolean;
    source: string;
  }>(sql`
    with reactivated as (
      update student_data set active = true
      where student_id = ${ssotId} and active = false
      returning student_id, f_name, l_name, email, grad_year, active, source
    ), logged as (
      insert into student_changes (student_id, action, changed_by, app, details)
      select student_id, 'reactivate', ${actor}, ${SSOT_APP}, ${details}::jsonb from reactivated
    )
    select * from reactivated
  `);

  const [row] = rows;
  if (row) {
    return {
      ok: true,
      student: toStudent({
        studentId: row.student_id,
        fName:     row.f_name,
        lName:     row.l_name,
        email:     row.email,
        gradYear:  row.grad_year,
        active:    row.active,
        source:    row.source,
      }),
    };
  }

  // Nothing changed: the student is missing or was already active
  const student = await getStudent(id);
  if (!student) return notFound;
  return { ok: false, reason: "already_active", message: `${fullName(student)} is already active.` };
};
