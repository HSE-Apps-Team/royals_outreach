import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { sql } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { staffUserData } from "@/db/schema";
import { findSchoolAdminByEmail, findStudentsByEmails } from "@/lib/ssot";
import { DEV_ACCOUNTS, DEV_ROLE_HEADER, isDevRole } from "./devAccounts";
import { isDevMode, isStaffEmail, isStudentEmail, normalizeEmail } from "./domains";

// Who is signed in, worked out from their Microsoft email on every request (ported from Royal
// Roll Call). This is identity only: what each kind of user may open is the RBAC, still to come.
//
//   admin     email on the hse-ssot school admin list (school_admin_data).
//   staff     @hse.k12.in.us, not an admin. staffId is their staff_user_data row, or null when
//             they have none yet (they are not assigned to any club).
//   student   @hsestudents.org and an active hse-ssot student.
//
// A signed-in person who fits none of these (an @hsestudents.org address hse-ssot doesn't know or
// has marked inactive) gets null, the same as signed out.

export type CurrentUser =
  | { kind: "admin"; email: string; fName: string; lName: string; adminId: string }
  | { kind: "staff"; email: string; fName: string; lName: string; staffId: number | null }
  | { kind: "student"; email: string; fName: string; lName: string; studentId: number; gradClass: number | null };

export type UserKind = CurrentUser["kind"];

/** Thrown by server actions when nobody (or the wrong kind of user) is signed in. */
export class NotSignedInError extends Error {
  constructor(message = "Please sign in again.") {
    super(message);
    this.name = "NotSignedInError";
  }
}

// Microsoft gives a display name like "Iroh Bennett" or "Bennett, Iroh".
function splitDisplayName(name: string | null | undefined, email: string): { fName: string; lName: string } {
  const clean = (name ?? "").trim();
  if (clean.includes(",")) {
    const [last, first] = clean.split(",", 2).map((s) => s.trim());
    return { fName: first ?? "", lName: last ?? "" };
  }
  if (clean) {
    const parts = clean.split(/\s+/);
    return { fName: parts.slice(0, -1).join(" ") || parts[0], lName: parts.length > 1 ? parts.at(-1)! : "" };
  }
  return { fName: email.split("@")[0], lName: "" };
}

async function findStaffByEmail(email: string) {
  const [row] = await db
    .select()
    .from(staffUserData)
    .where(sql`lower(${staffUserData.email}) = ${normalizeEmail(email)}`)
    .limit(1);
  return row ?? null;
}

async function findActiveStudent(email: string) {
  const student = (await findStudentsByEmails([email])).get(normalizeEmail(email));
  return student?.active ? student : null;
}

/** The signed-in user, or null. Cached for the rest of the request. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  if (isDevMode()) return devUser();

  const session = await auth();
  const email = normalizeEmail(session?.user?.email);
  if (!email) return null;

  // The admin list wins, then the email's domain decides
  const admin = await findSchoolAdminByEmail(email);
  if (admin) return { kind: "admin", email, fName: admin.fName, lName: admin.lName, adminId: admin.adminId };

  if (isStaffEmail(email)) {
    const staff = await findStaffByEmail(email);
    const fallback = splitDisplayName(session?.user?.name, email);
    return {
      kind: "staff",
      email,
      fName: staff?.fName || fallback.fName,
      lName: staff?.lName || fallback.lName,
      staffId: staff?.staffId ?? null,
    };
  }

  if (isStudentEmail(email)) {
    const student = await findActiveStudent(email);
    if (!student) return null;
    return { kind: "student", email, fName: student.fName, lName: student.lName, studentId: student.studentId, gradClass: student.gradClass ?? null };
  }

  return null;
});

// Dev mode: the fixed person for this request's role (set by src/proxy.ts; see devAccounts.ts), no sign-in
async function devUser(): Promise<CurrentUser | null> {
  const role = (await headers()).get(DEV_ROLE_HEADER);
  if (!isDevRole(role)) return null;
  const { email, fName, lName } = DEV_ACCOUNTS[role];

  if (role === "admin") return { kind: "admin", email, fName, lName, adminId: "dev-admin" };
  if (role === "staff") {
    const staff = await findStaffByEmail(email);
    return { kind: "staff", email, fName, lName, staffId: staff?.staffId ?? null };
  }
  const student = await findActiveStudent(email);
  if (!student) return null;
  return { kind: "student", email, fName, lName, studentId: student.studentId, gradClass: student.gradClass ?? null };
}

/** Where each kind of user lands after signing in. */
export function homeFor(user: CurrentUser): string {
  switch (user.kind) {
    case "admin":
      // There is no Admin Home page yet
      return "/admin/clubs";
    case "staff":
      return "/staff";
    case "student":
      return "/student";
  }
}

/** For the student's own server actions: the signed-in student's ID, or throws. */
export async function getMyStudentId(): Promise<number> {
  const user = await getCurrentUser();
  if (user?.kind !== "student") throw new NotSignedInError();
  return user.studentId;
}
