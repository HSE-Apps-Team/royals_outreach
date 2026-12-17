// Who an email address belongs to, by domain. Shared by sign-in and the current-user lookup.

export const STAFF_DOMAIN = "hse.k12.in.us";
export const STUDENT_DOMAIN = "hsestudents.org";

export const normalizeEmail = (email: unknown): string => String(email ?? "").trim().toLowerCase();

const domainOf = (email: string) => normalizeEmail(email).split("@").at(-1) ?? "";

export const isStaffEmail = (email: string) => domainOf(email) === STAFF_DOMAIN;
export const isStudentEmail = (email: string) => domainOf(email) === STUDENT_DOMAIN;
/** HSE staff or students: the only accounts that may sign in. */
export const isSchoolEmail = (email: string) => isStaffEmail(email) || isStudentEmail(email);

/**
 * DEV_MODE=true turns off sign-in: who you are comes from the path (Student, Staff, Admin).
 * On the production deployment it only works while the site password gate (SITE_PASSWORD) is
 * on, so only people with the gate password can reach it. Turning the gate off for launch turns
 * dev mode off with it, even if DEV_MODE is still set.
 */
export const isDevMode = () =>
  process.env.DEV_MODE?.toLowerCase() === "true" &&
  (process.env.VERCEL_ENV !== "production" || !!process.env.SITE_PASSWORD);
