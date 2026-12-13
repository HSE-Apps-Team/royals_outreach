import { randomInt } from "crypto";
import { db } from "@/db";
import { additionalHours, categoryData, clubData, loggedHours, servicePortfolios } from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { roundHours, totalHours } from "@/lib/formatHours";
import { CODE_ALPHABET } from "@/lib/portfolioCode";
import { getStudent } from "@/lib/ssot";

// The Official Service Portfolio. Plain server code (not a server action): the PDF, the Export
// Portfolio page totals and the public Verify page all read this one snapshot, so their numbers
// never disagree. Only Approved logged hours and every additional_hours row count, from deleted
// clubs and inactive memberships too, since the service still happened.
//
// The student's name and grad class come from the shared student list (src/lib/ssot.ts) when the
// snapshot is built. Only a current student can issue a new portfolio (savePortfolio checks), but
// an issued one is read only from its stored snapshot, so it and its Verify page keep working
// after the student graduates or leaves.

export type PortfolioMode = "Full" | "Custom";

export type PortfolioHours = { name: string; hours: number };

export type PortfolioClub = {
  clubId: number;
  name: string;
  hours: number;
  /** Most hours first. A club with no categories has its one stored category (General Hours). */
  categories: PortfolioHours[];
};

/** One Approved logged_hours row. */
export type PortfolioLogRow = {
  /** logged_hours.num, so Verify can check the row is still Approved. */
  num: number;
  /** ISO date, e.g. "2026-11-14". */
  date: string;
  opportunityName: string;
  orgName: string;
  clubId: number;
  clubName: string;
  categoryName: string;
  /** "Coordinator Name, Org Name" when the coordinator approved it, otherwise the club name. */
  verifiedBy: string;
  hours: number;
};

/** Hours a club added by hand, one row per club and category. No date or activity. */
export type PortfolioAddedRow = {
  clubId: number;
  clubName: string;
  categoryName: string;
  verifiedBy: string;
  hours: number;
};

export type PortfolioSnapshot = {
  version: 1;
  student: { fName: string; lName: string; gradClass: number | null };
  mode: PortfolioMode;
  /** Every club whose hours are in the portfolio. */
  clubIds: number[];
  totals: { hours: number; activities: number; organizations: number; clubs: number };
  /** ISO dates of the earliest and latest approved activity; null with no dated rows. */
  serviceDates: { first: string; last: string } | null;
  /** Most hours first. */
  clubs: PortfolioClub[];
  /** Top 4 by hours. */
  topOrganizations: PortfolioHours[];
  /** Top 4 by hours, grouped by name across clubs. */
  topCategories: PortfolioHours[];
  /** Newest first. */
  log: PortfolioLogRow[];
  added: PortfolioAddedRow[];
};

/** A school year of log rows ("2026 to 2027 School Year"), or the last "Added By Club" group. */
export type PortfolioLogGroup =
  | { kind: "year"; label: string; hours: number; rows: PortfolioLogRow[] }
  | { kind: "added"; label: string; hours: number; rows: PortfolioAddedRow[] };

const TOP_COUNT = 4;
const GENERAL_HOURS = "General Hours";

const nameKey = (name: string) => name.trim().toLowerCase();

// Ranks names by hours. Ties go to the one done most recently, then alphabetically.
function topByHours(entries: { name: string; hours: number; date?: string }[]): PortfolioHours[] {
  const grouped = new Map<string, { name: string; hours: number; latest: string }>();
  for (const entry of entries) {
    const name = entry.name.trim();
    if (!name) continue;
    const found = grouped.get(nameKey(name));
    if (found) {
      found.hours += entry.hours;
      if (entry.date && entry.date > found.latest) found.latest = entry.date;
    } else {
      grouped.set(nameKey(name), { name, hours: entry.hours, latest: entry.date ?? "" });
    }
  }
  return [...grouped.values()]
    .map((g) => ({ ...g, hours: roundHours(g.hours) }))
    .sort((a, b) => b.hours - a.hours || b.latest.localeCompare(a.latest) || a.name.localeCompare(b.name))
    .slice(0, TOP_COUNT)
    .map(({ name, hours }) => ({ name, hours }));
}

// Everything the portfolio prints for a student, from every club ("all") or only the given ones.
export async function buildPortfolioSnapshot(
  studentId: number,
  clubIds: number[] | "all",
): Promise<PortfolioSnapshot> {
  const inClubs = (column: typeof loggedHours.clubId | typeof additionalHours.clubId) =>
    clubIds === "all" ? undefined : inArray(column, clubIds.length > 0 ? clubIds : [-1]);

  const [student, logged, added] = await Promise.all([
    getStudent(studentId),
    db
      .select({
        num: loggedHours.num,
        // A row with no date (none should have one) falls back to the day it was submitted
        date: sql<string | null>`coalesce(${loggedHours.date}, (${loggedHours.submittedAt} at time zone 'America/Indiana/Indianapolis')::date)`,
        opportunityName: loggedHours.opportunityName,
        orgName: loggedHours.orgName,
        coordinatorName: loggedHours.coordinatorName,
        coordinatorDecision: loggedHours.coordinatorDecision,
        hours: loggedHours.hours,
        clubId: clubData.clubId,
        clubName: clubData.clubName,
        categoryName: categoryData.categoryName,
      })
      .from(loggedHours)
      .innerJoin(clubData, eq(clubData.clubId, loggedHours.clubId))
      .leftJoin(categoryData, eq(categoryData.categoryId, loggedHours.categoryId))
      .where(and(eq(loggedHours.studentId, studentId), eq(loggedHours.status, "Approved"), inClubs(loggedHours.clubId))),
    db
      .select({
        hours: additionalHours.hours,
        clubId: clubData.clubId,
        clubName: clubData.clubName,
        categoryName: categoryData.categoryName,
      })
      .from(additionalHours)
      .innerJoin(clubData, eq(clubData.clubId, additionalHours.clubId))
      .leftJoin(categoryData, eq(categoryData.categoryId, additionalHours.categoryId))
      .where(and(eq(additionalHours.studentId, studentId), inClubs(additionalHours.clubId))),
  ]);

  const log: PortfolioLogRow[] = logged
    .filter((r) => r.date && (r.hours ?? 0) > 0)
    .map((r) => {
      const clubName = r.clubName ?? "";
      const orgName = r.orgName?.trim() ?? "";
      const coordinator = r.coordinatorName?.trim() ?? "";
      const byCoordinator = r.coordinatorDecision === "Approved" && coordinator;
      return {
        num: r.num,
        date: r.date as string,
        opportunityName: r.opportunityName?.trim() ?? "",
        orgName,
        clubId: r.clubId,
        clubName,
        categoryName: r.categoryName ?? GENERAL_HOURS,
        verifiedBy: byCoordinator ? [coordinator, orgName].filter(Boolean).join(", ") : clubName,
        hours: r.hours ?? 0,
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.num - a.num);

  // One Added By Club row per club and category
  const addedByKey = new Map<string, PortfolioAddedRow>();
  for (const r of added) {
    if (!r.hours) continue;
    const categoryName = r.categoryName ?? GENERAL_HOURS;
    const key = `${r.clubId}:${nameKey(categoryName)}`;
    const found = addedByKey.get(key);
    if (found) found.hours = roundHours(found.hours + r.hours);
    else {
      const clubName = r.clubName ?? "";
      addedByKey.set(key, { clubId: r.clubId, clubName, categoryName, verifiedBy: clubName, hours: r.hours });
    }
  }
  const addedRows = [...addedByKey.values()]
    .filter((r) => r.hours > 0)
    .sort((a, b) => a.clubName.localeCompare(b.clubName) || a.categoryName.localeCompare(b.categoryName));

  // Hours By Club, with each club's categories grouped by name
  const every = [...log, ...addedRows];
  const clubMap = new Map<number, { name: string; entries: { name: string; hours: number }[] }>();
  for (const r of every) {
    const club = clubMap.get(r.clubId) ?? { name: r.clubName, entries: [] };
    club.entries.push({ name: r.categoryName, hours: r.hours });
    clubMap.set(r.clubId, club);
  }
  const clubs: PortfolioClub[] = [...clubMap.entries()]
    .map(([clubId, club]) => ({
      clubId,
      name: club.name,
      hours: totalHours(club.entries),
      categories: groupedCategories(club.entries),
    }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));

  const organizations = new Set(log.map((r) => nameKey(r.orgName)).filter(Boolean));
  const dates = log.map((r) => r.date);

  return {
    version: 1,
    student: { fName: student?.fName ?? "", lName: student?.lName ?? "", gradClass: student?.gradClass ?? null },
    mode: clubIds === "all" ? "Full" : "Custom",
    clubIds: clubs.map((c) => c.clubId),
    totals: {
      hours: totalHours(every),
      activities: log.length,
      organizations: organizations.size,
      clubs: clubs.length,
    },
    serviceDates: dates.length > 0 ? { first: dates[dates.length - 1], last: dates[0] } : null,
    clubs,
    topOrganizations: topByHours(log.map((r) => ({ name: r.orgName, hours: r.hours, date: r.date }))),
    topCategories: topByHours([
      ...log.map((r) => ({ name: r.categoryName, hours: r.hours, date: r.date })),
      ...addedRows.map((r) => ({ name: r.categoryName, hours: r.hours })),
    ]),
    log,
    added: addedRows,
  };
}

// Every category in a club, grouped by name, most hours first (not cut to the top 4).
function groupedCategories(entries: { name: string; hours: number }[]): PortfolioHours[] {
  const grouped = new Map<string, PortfolioHours>();
  for (const entry of entries) {
    const found = grouped.get(nameKey(entry.name));
    if (found) found.hours += entry.hours;
    else grouped.set(nameKey(entry.name), { name: entry.name.trim() || GENERAL_HOURS, hours: entry.hours });
  }
  return [...grouped.values()]
    .map((g) => ({ ...g, hours: roundHours(g.hours) }))
    .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));
}

// ---------------- Log groups ----------------

// School years run July through June, e.g. "2026-09-13" is in "2026 to 2027 School Year".
export function schoolYearOf(isoDate: string): string {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const start = month >= 7 ? year : year - 1;
  return `${start} to ${start + 1} School Year`;
}

// The Service Log as printed: school years newest first, then Added By Club.
export function groupPortfolioLog(snapshot: PortfolioSnapshot): PortfolioLogGroup[] {
  const groups: PortfolioLogGroup[] = [];
  for (const row of snapshot.log) {
    const label = schoolYearOf(row.date);
    const last = groups[groups.length - 1];
    if (last?.kind === "year" && last.label === label) last.rows.push(row);
    else groups.push({ kind: "year", label, hours: 0, rows: [row] });
  }
  if (snapshot.added.length > 0) groups.push({ kind: "added", label: "Added By Club", hours: 0, rows: snapshot.added });
  return groups.map((g) => ({ ...g, hours: totalHours(g.rows) }) as PortfolioLogGroup);
}

// ---------------- Document numbers ----------------

const codeGroup = () => Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

// A new document number, e.g. "RO-7Q4K-2M9X". Uses crypto, so numbers cannot be guessed.
export function generatePortfolioCode(): string {
  return `RO-${codeGroup()}-${codeGroup()}`;
}

// ---------------- Saving and reading ----------------

const isUniqueViolation = (error: unknown) => {
  const code = (e: unknown) => (e && typeof e === "object" && "code" in e ? (e as { code: unknown }).code : undefined);
  return code(error) === "23505" || code((error as { cause?: unknown })?.cause) === "23505";
};

// Saves an issued portfolio under a new document number, trying again on the rare duplicate.
// service_portfolios.student_id has no foreign key to the student list, so this refuses a
// student who is not a current student (callers check first with getStudent for a clear message).
export async function savePortfolio(studentId: number, mode: PortfolioMode, pickedClubIds: number[], snapshot: PortfolioSnapshot) {
  const student = await getStudent(studentId);
  if (!student?.active) throw new Error(`Student ${studentId} is not a current student, so no portfolio was created.`);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generatePortfolioCode();
    try {
      await db.insert(servicePortfolios).values({
        code,
        studentId,
        mode,
        clubIds: mode === "Full" ? [] : pickedClubIds,
        totalHours: snapshot.totals.hours,
        snapshot,
      });
      return code;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error("Could not create a unique portfolio code.");
}

// An issued portfolio by its document number, or null. Pass studentId to only match that student's.
export async function getPortfolio(code: string, studentId?: number) {
  const [row] = await db
    .select({ code: servicePortfolios.code, snapshot: servicePortfolios.snapshot, createdAt: servicePortfolios.createdAt })
    .from(servicePortfolios)
    .where(and(eq(servicePortfolios.code, code), studentId === undefined ? undefined : eq(servicePortfolios.studentId, studentId)))
    .limit(1);
  return row ?? null;
}

// ---------------- Changes since issued ----------------

/** An issued log row that is worth less now than when it was issued. */
export type PortfolioChangedRow = {
  num: number;
  /** Hours still approved today: 0 when it is no longer Approved or was deleted. */
  currentHours: number;
};

export type PortfolioChanges = {
  changed: PortfolioChangedRow[];
  /** The portfolio total with only what is still approved (hours that went up are not counted). */
  currentHours: number;
};

// Compares each issued log row to logged_hours today, matched by num. A row changed when it is no
// longer Approved, was deleted, or now has fewer hours. Hours that went up and hours approved
// later are not changes: the portfolio only claims what it printed.
export async function getPortfolioChanges(snapshot: PortfolioSnapshot): Promise<PortfolioChanges> {
  const nums = snapshot.log.map((r) => r.num);
  if (nums.length === 0) return { changed: [], currentHours: snapshot.totals.hours };

  const current = await db
    .select({ num: loggedHours.num, status: loggedHours.status, hours: loggedHours.hours })
    .from(loggedHours)
    .where(inArray(loggedHours.num, nums));
  const byNum = new Map(current.map((r) => [r.num, r]));

  const changed: PortfolioChangedRow[] = [];
  let lost = 0;
  for (const row of snapshot.log) {
    const now = byNum.get(row.num);
    const stillApproved = now?.status === "Approved" ? (now.hours ?? 0) : 0;
    if (stillApproved < row.hours) {
      changed.push({ num: row.num, currentHours: stillApproved });
      lost += row.hours - stillApproved;
    }
  }
  return { changed, currentHours: roundHours(snapshot.totals.hours - lost) };
}

// The issued snapshot with each club and category total lowered by what changed, for the Verify
// page. The log rows keep their issued hours so the page can strike them through.
export function applyPortfolioChanges(snapshot: PortfolioSnapshot, changes: PortfolioChanges): PortfolioSnapshot {
  if (changes.changed.length === 0) return snapshot;
  const nowByNum = new Map(changes.changed.map((c) => [c.num, c.currentHours]));
  const lostIn = (clubId: number, categoryName?: string) =>
    snapshot.log
      .filter((r) => r.clubId === clubId && (categoryName === undefined || nameKey(r.categoryName) === nameKey(categoryName)))
      .reduce((total, r) => total + (nowByNum.has(r.num) ? r.hours - (nowByNum.get(r.num) ?? 0) : 0), 0);

  return {
    ...snapshot,
    totals: { ...snapshot.totals, hours: changes.currentHours },
    clubs: snapshot.clubs.map((club) => ({
      ...club,
      hours: roundHours(club.hours - lostIn(club.clubId)),
      categories: club.categories.map((c) => ({ ...c, hours: roundHours(c.hours - lostIn(club.clubId, c.name)) })),
    })),
  };
}
