// Builds the admin Reports page's sheets in the browser from getReportData. Pure functions,
// so the page fetches once per export and every report is worked out from the same rows.

import type {
  ClubGoalRow,
  ReportCategory,
  ReportData,
  ReportRegistration,
  ReportSignUp,
  ReportStudent,
  TableDump,
} from "@/actions/reports";
import type { SheetCell, SheetData } from "@/lib/excel";
import { monthName } from "@/lib/formatDate";
import { formatTimeRange } from "@/lib/formatTime";
import { percent } from "@/lib/percent";
import { fullName } from "@/lib/personName";

/** The national value of a volunteer hour (Independent Sector, 2024). Admins can type their own. */
export const DEFAULT_HOUR_VALUE = 34.79;

//--------------------------------------------------------------------------------------//
//                                   Other Functions                                    //
//--------------------------------------------------------------------------------------//

// Sums of tenth and quarter hours drift in floating point (0.1 + 0.2), so totals keep two places
const round2 = (value: number) => Math.round(value * 100) / 100;

const sumOf = <T,>(rows: T[], value: (row: T) => number) => round2(rows.reduce((total, r) => total + value(r), 0));

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

const byStudentName = (a: ReportStudent | undefined, b: ReportStudent | undefined) =>
  byText(a?.lName ?? "", b?.lName ?? "") || byText(a?.fName ?? "", b?.fName ?? "");

const addDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

// Competition ranking (1, 2, 2, 4), highest score first
const ranked = <T,>(rows: T[], score: (row: T) => number) => {
  const sorted = [...rows].sort((a, b) => score(b) - score(a));
  let rank = 0;
  return sorted.map((row, i) => {
    if (i === 0 || score(row) !== score(sorted[i - 1])) rank = i + 1;
    return { row, rank };
  });
};

const monthLabel = (key: string) => (key ? `${monthName(Number(key.slice(5, 7)) - 1)} ${key.slice(0, 4)}` : "No Date");

const classLabel = (gradClass: number | null) => (gradClass === null ? "No Class" : `Class Of ${gradClass}`);

//--------------------------------------------------------------------------------------//
//                                     Date Ranges                                      //
//--------------------------------------------------------------------------------------//

export const DATE_RANGES = [
  "This School Year",
  "Last School Year",
  "Fall Semester",
  "Spring Semester",
  "Last 30 Days",
  "All Time",
  "Custom Range",
] as const;

export type DateRange = (typeof DATE_RANGES)[number];

export type DateBounds = { from: string | null; to: string | null };

// The school year runs Aug 1 to Jul 31: fall is Aug to Dec and spring is Jan to Jul.
// The semesters are this school year's. A null bound is open.
export function rangeBounds(range: DateRange, today: string, from = "", to = ""): DateBounds {
  const year = Number(today.slice(0, 4));
  const start = Number(today.slice(5, 7)) >= 8 ? year : year - 1;

  switch (range) {
    case "This School Year":
      return { from: `${start}-08-01`, to: `${start + 1}-07-31` };
    case "Last School Year":
      return { from: `${start - 1}-08-01`, to: `${start}-07-31` };
    case "Fall Semester":
      return { from: `${start}-08-01`, to: `${start}-12-31` };
    case "Spring Semester":
      return { from: `${start + 1}-01-01`, to: `${start + 1}-07-31` };
    case "Last 30 Days":
      return { from: addDays(today, -29), to: today };
    case "Custom Range":
      return { from: from || null, to: to || null };
    default:
      return { from: null, to: null };
  }
}

//--------------------------------------------------------------------------------------//
//                                       Context                                        //
//--------------------------------------------------------------------------------------//

export type ReportContext = {
  data: ReportData;
  hourValue: number;
  student: Map<number, ReportStudent>;
  clubName: Map<number, string>;
  category: Map<number, ReportCategory>;
  /** "studentId:clubId" for every membership, active or not. */
  memberKeys: Set<string>;
  /** Each student's active clubs, by name. */
  activeClubs: Map<number, string[]>;
};

export function reportContext(data: ReportData, hourValue: number): ReportContext {
  const clubName = new Map(data.clubs.map((c) => [c.clubId, c.clubName]));
  const activeClubs = new Map<number, string[]>();
  for (const m of data.memberships) {
    if (!m.isActive) continue;
    activeClubs.set(m.studentId, [...(activeClubs.get(m.studentId) ?? []), clubName.get(m.clubId) ?? ""]);
  }
  for (const names of activeClubs.values()) names.sort(byText);

  return {
    data,
    hourValue,
    student: new Map(data.students.map((s) => [s.studentId, s])),
    clubName,
    category: new Map(data.categories.map((c) => [c.categoryId, c])),
    memberKeys: new Set(data.memberships.map((m) => `${m.studentId}:${m.clubId}`)),
    activeClubs,
  };
}

const studentName = (x: ReportContext, studentId: number | null) => {
  if (studentId === null) return "";
  const s = x.student.get(studentId);
  return s ? fullName(s) : `Student ${studentId}`;
};

const categoryName = (x: ReportContext, categoryId: number | null) =>
  categoryId === null ? "No Category" : (x.category.get(categoryId)?.name ?? "No Category");

const clubsOf = (x: ReportContext, studentId: number, clubId?: number) =>
  clubId === undefined ? (x.activeClubs.get(studentId) ?? []).join(", ") : (x.clubName.get(clubId) ?? "");

const staffOf = (x: ReportContext, clubId: number) =>
  x.data.staff.filter((s) => s.clubId === clubId).map(fullName).join(", ");

//--------------------------------------------------------------------------------------//
//                                        Lines                                         //
//--------------------------------------------------------------------------------------//

export const STATUS_GROUPS = ["Approved", "Pending", "Denied"] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

// Every row a custom report filters and groups: one hour request, added hours or registration
type BaseLine = {
  studentId: number | null;
  clubId: number;
  categoryId: number | null;
  date: string | null;
  /** What Group By Status groups on. */
  groupStatus: string;
};

type HourLine = BaseLine & {
  studentId: number;
  kind: "logged" | "added";
  status: string;
  group: StatusGroup;
  hours: number;
  opportunity: string;
  orgName: string;
  coordinatorName: string;
  coordinatorEmail: string;
  denyMessage: string;
  submitted: string | null;
};

type SignUpLine = BaseLine & { signUp: ReportSignUp; registration: ReportRegistration | null };

const statusGroupOf = (status: string): StatusGroup =>
  status === "Approved" ? "Approved" : status === "Denied" ? "Denied" : "Pending";

const hourLines = (x: ReportContext): HourLine[] => [
  ...x.data.logged.map((r): HourLine => {
    const group = statusGroupOf(r.status);
    return {
      kind: "logged",
      studentId: r.studentId,
      clubId: r.clubId,
      categoryId: r.categoryId,
      date: r.date,
      groupStatus: group,
      status: r.status || "Pending",
      group,
      hours: r.hours,
      opportunity: r.opportunity,
      orgName: r.orgName,
      coordinatorName: r.coordinatorName,
      coordinatorEmail: r.coordinatorEmail,
      denyMessage: r.denyMessage,
      submitted: r.submitted,
    };
  }),
  ...x.data.added.map(
    (r): HourLine => ({
      kind: "added",
      studentId: r.studentId,
      clubId: r.clubId,
      categoryId: r.categoryId,
      date: null,
      groupStatus: "Approved",
      status: "Added By Club",
      group: "Approved",
      hours: r.hours,
      opportunity: "Hours Added By Club",
      orgName: "",
      coordinatorName: "",
      coordinatorEmail: "",
      denyMessage: "",
      submitted: null,
    }),
  ),
];

// One line per registration, or one line with no student for a sign-up nobody took
const signUpLines = (x: ReportContext): SignUpLine[] => {
  const bySignUp = new Map<number, ReportRegistration[]>();
  for (const r of x.data.registrations) bySignUp.set(r.signUpId, [...(bySignUp.get(r.signUpId) ?? []), r]);

  return x.data.signUps.flatMap((signUp): SignUpLine[] => {
    const base = { clubId: signUp.clubId, categoryId: signUp.categoryId, date: signUp.date, signUp };
    const regs = bySignUp.get(signUp.signUpId) ?? [];
    if (regs.length === 0) return [{ ...base, studentId: null, groupStatus: "No Sign-Ups", registration: null }];
    return regs.map((registration) => ({
      ...base,
      studentId: registration.studentId,
      groupStatus: registration.status || "Registered",
      registration,
    }));
  });
};

//--------------------------------------------------------------------------------------//
//                                       Group By                                       //
//--------------------------------------------------------------------------------------//

export const GROUP_BYS = ["None", "Club", "Student", "Category", "Month", "Grad Class", "Status"] as const;
export type GroupBy = (typeof GROUP_BYS)[number];

/** What a group narrows the report to, so summaries can list members with no hours. */
type Scope = { clubId?: number; gradClass?: number | null };

type GroupKey = { key: string; sort: string | number; label: string; scope: Scope };

// The column that already shows the group, so it is not added twice
const GROUP_COLUMN: Record<Exclude<GroupBy, "None">, string> = {
  Club: "Club",
  Student: "Student Name",
  Category: "Category",
  Month: "Month",
  "Grad Class": "Grad Class",
  Status: "Status",
};

const STATUS_ORDER = ["Approved", "Pending", "Denied"];

const groupOf = (by: Exclude<GroupBy, "None">, line: BaseLine, x: ReportContext): GroupKey => {
  switch (by) {
    case "Club": {
      const name = x.clubName.get(line.clubId) ?? "";
      return { key: `c${line.clubId}`, sort: name.toLowerCase(), label: name, scope: { clubId: line.clubId } };
    }
    case "Student": {
      if (line.studentId === null) return { key: "none", sort: "￿", label: "No Sign-Ups", scope: {} };
      const s = x.student.get(line.studentId);
      return {
        key: `s${line.studentId}`,
        sort: `${s?.lName ?? ""} ${s?.fName ?? ""} ${line.studentId}`.toLowerCase(),
        label: studentName(x, line.studentId),
        scope: {},
      };
    }
    case "Category": {
      const label = `${x.clubName.get(line.clubId) ?? ""} · ${categoryName(x, line.categoryId)}`;
      return { key: `k${line.clubId}:${line.categoryId}`, sort: label.toLowerCase(), label, scope: { clubId: line.clubId } };
    }
    case "Month": {
      const key = line.date?.slice(0, 7) ?? "";
      return { key: `m${key}`, sort: key || "9999", label: monthLabel(key), scope: {} };
    }
    case "Grad Class": {
      const gradClass = line.studentId === null ? null : (x.student.get(line.studentId)?.gradClass ?? null);
      return { key: `g${gradClass}`, sort: gradClass ?? 99999, label: classLabel(gradClass), scope: { gradClass } };
    }
    case "Status": {
      const order = STATUS_ORDER.indexOf(line.groupStatus);
      return {
        key: `t${line.groupStatus}`,
        sort: `${order < 0 ? 9 : order}${line.groupStatus}`,
        label: line.groupStatus,
        scope: {},
      };
    }
  }
};

//--------------------------------------------------------------------------------------//
//                                     Report Types                                     //
//--------------------------------------------------------------------------------------//

export const REPORT_TYPES = [
  "Hours Log",
  "Student Summary",
  "Club Summary",
  "Category Summary",
  "Opportunity Sign-Ups",
  "Leaderboard",
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

export type CustomReport = {
  type: ReportType;
  groupBy: GroupBy;
  clubId: number | null;
  /** A category name, matched in every club when no club is picked. */
  category: string | null;
  range: DateRange;
  from: string;
  to: string;
  gradClass: number | null;
  statuses: StatusGroup[];
  /** Checked column labels. Email comes from includeEmail instead. */
  columns: string[];
  totalsRow: boolean;
  dollarImpact: boolean;
  sheetPerClub: boolean;
  includeEmail: boolean;
};

type BuildArgs<L> = { lines: L[]; scope: Scope; seed: boolean; cfg: CustomReport; x: ReportContext };

type Column<R> = { label: string; on: boolean; total?: boolean; value: (row: R, x: ReportContext) => SheetCell };

type TypeSpec<L extends BaseLine, R> = {
  source: "hours" | "signUps";
  /** The Request Status filter applies. */
  usesStatus: boolean;
  /** Lists students, clubs or categories with no hours too (when the grouping allows it). */
  seeds: boolean;
  /** Group By choices that would give one row per group. */
  hiddenGroups: GroupBy[];
  columns: Column<R>[];
  rows: (args: BuildArgs<L>) => R[];
};

export type ReportColumn = { label: string; on: boolean; total: boolean };

type ReportTypeDef = {
  source: "hours" | "signUps";
  usesStatus: boolean;
  seeds: boolean;
  hiddenGroups: GroupBy[];
  columns: ReportColumn[];
  table: (args: BuildArgs<BaseLine>, labels: string[]) => SheetCell[][];
};

// Hides each type's row shape behind its column labels
const define = <L extends BaseLine, R>(spec: TypeSpec<L, R>): ReportTypeDef => ({
  source: spec.source,
  usesStatus: spec.usesStatus,
  seeds: spec.seeds,
  hiddenGroups: spec.hiddenGroups,
  columns: spec.columns.map((c) => ({ label: c.label, on: c.on, total: !!c.total })),
  table: (args, labels) => {
    const columns = labels.map((label) => spec.columns.find((c) => c.label === label)!);
    return spec.rows(args as unknown as BuildArgs<L>).map((row) => columns.map((c) => c.value(row, args.x)));
  },
});

// Whether a student is in the report's grad class and the group's
const inClass = (gradClass: number | null, cfg: CustomReport, scope: Scope) =>
  (cfg.gradClass === null || gradClass === cfg.gradClass) && (!("gradClass" in scope) || gradClass === scope.gradClass);

type Tally = { approved: number; pending: number; denied: number; requests: number };

const emptyTally = (): Tally => ({ approved: 0, pending: 0, denied: 0, requests: 0 });

const addLine = (tally: Tally, line: HourLine) => {
  if (line.group === "Approved") tally.approved += line.hours;
  else if (line.group === "Pending") tally.pending += line.hours;
  else tally.denied += line.hours;
  if (line.kind === "logged") tally.requests += 1;
};

const tallyColumns = <R extends Tally>(): Column<R>[] => [
  { label: "Approved Hours", on: true, total: true, value: (r) => round2(r.approved) },
  { label: "Pending Hours", on: true, total: true, value: (r) => round2(r.pending) },
  { label: "Denied Hours", on: false, total: true, value: (r) => round2(r.denied) },
  { label: "Requests", on: false, total: true, value: (r) => r.requests },
  { label: "$ Value", on: false, total: true, value: (r, x) => round2(r.approved * x.hourValue) },
];

const studentColumns = <R,>(id: (row: R) => number | null): Column<R>[] => [
  { label: "Student Name", on: true, value: (r, x) => studentName(x, id(r)) },
  { label: "Student ID", on: false, value: (r) => id(r) },
  { label: "Email", on: false, value: (r, x) => x.student.get(id(r) ?? -1)?.email ?? "" },
  { label: "Grad Class", on: true, value: (r, x) => x.student.get(id(r) ?? -1)?.gradClass ?? null },
];

const hoursLog = define<HourLine, HourLine>({
  source: "hours",
  usesStatus: true,
  seeds: false,
  hiddenGroups: [],
  columns: [
    ...studentColumns<HourLine>((l) => l.studentId),
    { label: "Club", on: true, value: (l, x) => x.clubName.get(l.clubId) ?? "" },
    { label: "Category", on: true, value: (l, x) => categoryName(x, l.categoryId) },
    { label: "Opportunity", on: true, value: (l) => l.opportunity },
    { label: "Date", on: true, value: (l) => l.date ?? "" },
    { label: "Hours", on: true, total: true, value: (l) => l.hours },
    { label: "Status", on: true, value: (l) => l.status },
    { label: "Organization", on: false, value: (l) => l.orgName },
    { label: "Coordinator", on: false, value: (l) => l.coordinatorName },
    { label: "Coordinator Email", on: false, value: (l) => l.coordinatorEmail },
    { label: "Submitted", on: false, value: (l) => l.submitted ?? "" },
    { label: "Deny Reason", on: false, value: (l) => l.denyMessage },
    { label: "$ Value", on: false, total: true, value: (l, x) => round2(l.hours * x.hourValue) },
  ],
  // Oldest first; added hours have no date, so they come last
  rows: ({ lines, x }) =>
    [...lines].sort(
      (a, b) =>
        (a.date ?? "9999").localeCompare(b.date ?? "9999") ||
        byStudentName(x.student.get(a.studentId), x.student.get(b.studentId)),
    ),
});

type StudentRow = Tally & { studentId: number; clubId?: number };

const studentSummary = define<HourLine, StudentRow>({
  source: "hours",
  usesStatus: true,
  seeds: true,
  hiddenGroups: ["Student"],
  columns: [
    ...studentColumns<StudentRow>((r) => r.studentId),
    { label: "Clubs", on: true, value: (r, x) => clubsOf(x, r.studentId, r.clubId) },
    ...tallyColumns<StudentRow>(),
  ],
  rows: ({ lines, scope, seed, cfg, x }) => {
    const clubId = cfg.clubId ?? scope.clubId;
    const rows = new Map<number, StudentRow>();
    const row = (studentId: number) => {
      if (!rows.has(studentId)) rows.set(studentId, { ...emptyTally(), studentId, clubId });
      return rows.get(studentId)!;
    };

    if (seed) {
      for (const s of x.data.students) {
        if (!inClass(s.gradClass, cfg, scope)) continue;
        if (clubId !== undefined && !x.memberKeys.has(`${s.studentId}:${clubId}`)) continue;
        row(s.studentId);
      }
    }
    for (const line of lines) addLine(row(line.studentId), line);

    return [...rows.values()].sort((a, b) => byStudentName(x.student.get(a.studentId), x.student.get(b.studentId)));
  },
});

type ClubRow = Tally & { clubId: number; serving: Set<number>; activeMembers: number };

const clubSummary = define<HourLine, ClubRow>({
  source: "hours",
  usesStatus: true,
  seeds: true,
  hiddenGroups: ["Club"],
  columns: [
    { label: "Club", on: true, value: (r, x) => x.clubName.get(r.clubId) ?? "" },
    { label: "Staff Sponsors", on: true, value: (r, x) => staffOf(x, r.clubId) },
    { label: "Active Members", on: true, value: (r) => r.activeMembers },
    { label: "Students Serving", on: true, value: (r) => r.serving.size },
    ...tallyColumns<ClubRow>(),
  ],
  rows: ({ lines, scope, seed, cfg, x }) => {
    const clubId = cfg.clubId ?? scope.clubId;
    const rows = new Map<number, ClubRow>();
    // Active members in the report's grad class (and the group's)
    const row = (id: number) => {
      if (!rows.has(id)) {
        const activeMembers = x.data.memberships.filter(
          (m) => m.clubId === id && m.isActive && inClass(x.student.get(m.studentId)?.gradClass ?? null, cfg, scope),
        ).length;
        rows.set(id, { ...emptyTally(), clubId: id, serving: new Set(), activeMembers });
      }
      return rows.get(id)!;
    };

    if (seed) for (const c of x.data.clubs) if (clubId === undefined || c.clubId === clubId) row(c.clubId);
    for (const line of lines) {
      const r = row(line.clubId);
      addLine(r, line);
      if (line.group === "Approved") r.serving.add(line.studentId);
    }

    return [...rows.values()].sort((a, b) => byText(x.clubName.get(a.clubId) ?? "", x.clubName.get(b.clubId) ?? ""));
  },
});

type CategoryRow = Tally & { clubId: number; categoryId: number | null; serving: Set<number> };

const categorySummary = define<HourLine, CategoryRow>({
  source: "hours",
  usesStatus: true,
  seeds: true,
  hiddenGroups: ["Category"],
  columns: [
    { label: "Club", on: true, value: (r, x) => x.clubName.get(r.clubId) ?? "" },
    { label: "Category", on: true, value: (r, x) => categoryName(x, r.categoryId) },
    { label: "Goal", on: true, value: (r, x) => (r.categoryId === null ? null : (x.category.get(r.categoryId)?.goal ?? null)) },
    { label: "Students Serving", on: true, value: (r) => r.serving.size },
    ...tallyColumns<CategoryRow>(),
  ],
  rows: ({ lines, scope, seed, cfg, x }) => {
    const clubId = cfg.clubId ?? scope.clubId;
    const rows = new Map<string, CategoryRow>();
    const row = (club: number, categoryId: number | null) => {
      const key = `${club}:${categoryId}`;
      if (!rows.has(key)) rows.set(key, { ...emptyTally(), clubId: club, categoryId, serving: new Set() });
      return rows.get(key)!;
    };

    if (seed) {
      for (const c of x.data.categories) {
        if (clubId !== undefined && c.clubId !== clubId) continue;
        if (cfg.category !== null && byText(c.name, cfg.category) !== 0) continue;
        row(c.clubId, c.categoryId);
      }
    }
    for (const line of lines) {
      const r = row(line.clubId, line.categoryId);
      addLine(r, line);
      if (line.group === "Approved") r.serving.add(line.studentId);
    }

    return [...rows.values()].sort(
      (a, b) =>
        byText(x.clubName.get(a.clubId) ?? "", x.clubName.get(b.clubId) ?? "") ||
        byText(categoryName(x, a.categoryId), categoryName(x, b.categoryId)),
    );
  },
});

const opportunitySignUps = define<SignUpLine, SignUpLine>({
  source: "signUps",
  usesStatus: false,
  seeds: false,
  hiddenGroups: [],
  columns: [
    { label: "Opportunity", on: true, value: (l) => l.signUp.name },
    { label: "Club", on: true, value: (l, x) => x.clubName.get(l.clubId) ?? "" },
    { label: "Category", on: true, value: (l, x) => categoryName(x, l.categoryId) },
    { label: "Date", on: true, value: (l) => l.signUp.date ?? "" },
    { label: "Time", on: true, value: (l) => formatTimeRange(l.signUp.startTime, l.signUp.endTime) },
    { label: "Location", on: false, value: (l) => l.signUp.location },
    { label: "Hours", on: true, total: true, value: (l) => (l.registration ? l.signUp.hours : 0) },
    { label: "Slots", on: false, value: (l) => l.signUp.slots },
    { label: "Student Name", on: true, value: (l, x) => (l.studentId === null ? "No Sign-Ups" : studentName(x, l.studentId)) },
    { label: "Student ID", on: false, value: (l) => l.studentId },
    { label: "Email", on: false, value: (l, x) => x.student.get(l.studentId ?? -1)?.email ?? "" },
    { label: "Grad Class", on: true, value: (l, x) => x.student.get(l.studentId ?? -1)?.gradClass ?? null },
    { label: "Registered At", on: false, value: (l) => l.registration?.timeRegistered ?? "" },
    { label: "Status", on: false, value: (l) => (l.registration ? l.groupStatus : "") },
    { label: "$ Value", on: false, total: true, value: (l, x) => (l.registration ? round2(l.signUp.hours * x.hourValue) : 0) },
  ],
  rows: ({ lines, x }) =>
    [...lines].sort(
      (a, b) =>
        (a.signUp.date ?? "9999").localeCompare(b.signUp.date ?? "9999") ||
        a.signUp.startTime.localeCompare(b.signUp.startTime) ||
        byText(a.signUp.name, b.signUp.name) ||
        byStudentName(x.student.get(a.studentId ?? -1), x.student.get(b.studentId ?? -1)),
    ),
});

type LeaderRow = { rank: number; studentId: number; approved: number; clubId?: number };

const leaderboard = define<HourLine, LeaderRow>({
  source: "hours",
  usesStatus: false,
  seeds: false,
  hiddenGroups: ["Student", "Status"],
  columns: [
    { label: "Rank", on: true, value: (r) => r.rank },
    ...studentColumns<LeaderRow>((r) => r.studentId),
    { label: "Clubs", on: true, value: (r, x) => clubsOf(x, r.studentId, r.clubId) },
    { label: "Approved Hours", on: true, total: true, value: (r) => round2(r.approved) },
    { label: "$ Value", on: false, total: true, value: (r, x) => round2(r.approved * x.hourValue) },
  ],
  // Ranks on approved hours only, whatever statuses are checked
  rows: ({ lines, scope, cfg }) => {
    const clubId = cfg.clubId ?? scope.clubId;
    const totals = new Map<number, number>();
    for (const line of lines) {
      if (line.group === "Approved") totals.set(line.studentId, (totals.get(line.studentId) ?? 0) + line.hours);
    }
    const rows = [...totals].map(([studentId, approved]) => ({ studentId, approved: round2(approved) })).filter((r) => r.approved > 0);
    return ranked(rows, (r) => r.approved).map(({ row, rank }) => ({ ...row, rank, clubId }));
  },
});

export const REPORT_DEFS: Record<ReportType, ReportTypeDef> = {
  "Hours Log": hoursLog,
  "Student Summary": studentSummary,
  "Club Summary": clubSummary,
  "Category Summary": categorySummary,
  "Opportunity Sign-Ups": opportunitySignUps,
  Leaderboard: leaderboard,
};

/** The Group By choices that make sense for a report type. */
export const groupBysFor = (type: ReportType): GroupBy[] =>
  GROUP_BYS.filter((g) => !REPORT_DEFS[type].hiddenGroups.includes(g));

export const defaultColumns = (type: ReportType): string[] =>
  REPORT_DEFS[type].columns.filter((c) => c.on && c.label !== "Email").map((c) => c.label);

//--------------------------------------------------------------------------------------//
//                                    Custom Report                                     //
//--------------------------------------------------------------------------------------//

export type BuiltReport = { sheets: SheetData[]; dataRows: number };

const passes = (line: BaseLine, cfg: CustomReport, bounds: DateBounds, x: ReportContext) => {
  if (cfg.clubId !== null && line.clubId !== cfg.clubId) return false;
  if (cfg.category !== null && byText(categoryName(x, line.categoryId), cfg.category) !== 0) return false;
  // Added hours have no date, so any date range leaves them out
  if (bounds.from || bounds.to) {
    if (!line.date) return false;
    if (bounds.from && line.date < bounds.from) return false;
    if (bounds.to && line.date > bounds.to) return false;
  }
  if (cfg.gradClass !== null) {
    if (line.studentId === null || x.student.get(line.studentId)?.gradClass !== cfg.gradClass) return false;
  }
  return true;
};

// A totals row: the label in the first column that is not summed, sums under the summed columns
const totalRow = (label: string, rows: SheetCell[][], summed: boolean[]): SheetCell[] => {
  const labelAt = summed.findIndex((s) => !s);
  return summed.map((s, i) => {
    if (s) return round2(rows.reduce((total, row) => total + (typeof row[i] === "number" ? (row[i] as number) : 0), 0));
    return i === labelAt ? label : null;
  });
};

export function buildCustomReport(cfg: CustomReport, x: ReportContext, sheetName: string): BuiltReport {
  const def = REPORT_DEFS[cfg.type];
  const labels = def.columns
    .filter((c) => (c.label === "Email" ? cfg.includeEmail : cfg.columns.includes(c.label)))
    .map((c) => c.label);
  const groupBy: GroupBy = def.hiddenGroups.includes(cfg.groupBy) ? "None" : cfg.groupBy;
  const bounds = rangeBounds(cfg.range, x.data.today, cfg.from, cfg.to);

  const source: BaseLine[] = def.source === "hours" ? hourLines(x) : signUpLines(x);
  const lines = source.filter(
    (line) =>
      passes(line, cfg, bounds, x) && (!def.usesStatus || cfg.statuses.includes((line as HourLine).group)),
  );

  // Summaries can list students, clubs and categories with no hours, as long as the group is
  // one they belong to (a club or a grad class), not one that only lines have (a month)
  const seed = def.seeds && (groupBy === "None" || groupBy === "Club" || groupBy === "Grad Class");

  const groupColumn = groupBy !== "None" && !labels.includes(GROUP_COLUMN[groupBy]) ? groupBy : null;
  const headers = groupColumn ? [groupColumn, ...labels] : labels;
  const summed = headers.map((h) => (h === groupColumn ? false : !!def.columns.find((c) => c.label === h)?.total));

  let dataRows = 0;

  const sheetFor = (sheetLines: BaseLine[], sheetScope: Scope, name: string): SheetData | null => {
    const rows: SheetCell[][] = [];
    const data: SheetCell[][] = [];

    if (groupBy === "None") {
      const table = def.table({ lines: sheetLines, scope: sheetScope, seed, cfg, x }, labels);
      rows.push(...table);
      data.push(...table);
    } else {
      const groups = new Map<string, { g: GroupKey; lines: BaseLine[] }>();
      for (const line of sheetLines) {
        const g = groupOf(groupBy, line, x);
        if (!groups.has(g.key)) groups.set(g.key, { g, lines: [] });
        groups.get(g.key)!.lines.push(line);
      }

      // Groups with no lines still list their members when the report seeds
      if (seed && groupBy === "Club") {
        for (const c of x.data.clubs) {
          const clubId = cfg.clubId ?? sheetScope.clubId;
          if (clubId !== undefined && c.clubId !== clubId) continue;
          const key = `c${c.clubId}`;
          if (!groups.has(key)) {
            groups.set(key, { g: { key, sort: c.clubName.toLowerCase(), label: c.clubName, scope: { clubId: c.clubId } }, lines: [] });
          }
        }
      }
      if (seed && groupBy === "Grad Class") {
        const classes = new Set(x.data.students.map((s) => s.gradClass).filter((g) => cfg.gradClass === null || g === cfg.gradClass));
        for (const gradClass of classes) {
          const key = `g${gradClass}`;
          if (!groups.has(key)) {
            groups.set(key, { g: { key, sort: gradClass ?? 99999, label: classLabel(gradClass), scope: { gradClass } }, lines: [] });
          }
        }
      }

      const sorted = [...groups.values()].sort((a, b) =>
        typeof a.g.sort === "number" && typeof b.g.sort === "number"
          ? a.g.sort - b.g.sort
          : String(a.g.sort).localeCompare(String(b.g.sort)),
      );

      for (const { g, lines: groupLines } of sorted) {
        const table = def.table({ lines: groupLines, scope: { ...sheetScope, ...g.scope }, seed, cfg, x }, labels);
        if (table.length === 0) continue;
        const withGroup = groupColumn ? table.map((row) => [g.label, ...row]) : table;
        rows.push(...withGroup);
        data.push(...withGroup);
        if (cfg.totalsRow) rows.push(totalRow(`${g.label} Total`, withGroup, summed));
      }
    }

    if (data.length === 0) return null;
    dataRows += data.length;

    if (cfg.totalsRow && summed.some(Boolean)) rows.push(totalRow("Total", data, summed));

    if (cfg.dollarImpact) {
      const hours =
        def.source === "hours"
          ? sumOf(sheetLines as HourLine[], (l) => (l.group === "Approved" ? l.hours : 0))
          : sumOf(sheetLines as SignUpLine[], (l) => (l.registration ? l.signUp.hours : 0));
      rows.push(
        [],
        ["Value Per Hour", x.hourValue],
        [def.source === "hours" ? "Approved Hours" : "Signed-Up Hours", hours],
        ["$ Impact", round2(hours * x.hourValue)],
      );
    }

    return { name, headers, rows };
  };

  const sheets = cfg.sheetPerClub
    ? x.data.clubs
        .filter((c) => cfg.clubId === null || c.clubId === cfg.clubId)
        .map((c) => sheetFor(lines.filter((l) => l.clubId === c.clubId), { clubId: c.clubId }, c.clubName))
    : [sheetFor(lines, {}, sheetName)];

  return { sheets: sheets.filter((s): s is SheetData => s !== null), dataRows };
}

//--------------------------------------------------------------------------------------//
//                                    Quick Reports                                     //
//--------------------------------------------------------------------------------------//

/**
 * "data" builds from getReportData, "goals" from getGoalProgressByClub, "tables" from getAllTables,
 * "attendance" from getAttendanceData (src/lib/attendanceReports.ts).
 */
export type QuickReport = {
  name: string;
  desc: string;
  icon: string;
  source: "data" | "goals" | "tables" | "attendance";
  usesHourValue?: boolean;
};

export const QUICK_REPORTS: { name: string; items: QuickReport[] }[] = [
  {
    name: "Totals",
    items: [
      { name: "School Totals Summary", desc: "Hours, clubs, students and requests", icon: "bar-chart", source: "data" },
      { name: "School $ Impact", desc: "Service value of all approved hours", icon: "currency-dollar", source: "data", usesHourValue: true },
      { name: "Club Totals", desc: "Total hours for every club", icon: "people", source: "data" },
      { name: "Goal Progress By Club", desc: "Hours against each club goal", icon: "bullseye", source: "goals" },
    ],
  },
  {
    name: "Leaderboards",
    items: [
      { name: "Club Leaderboard", desc: "Clubs ranked by total hours", icon: "trophy", source: "data" },
      { name: "Student Leaderboard", desc: "Students ranked by total hours", icon: "award", source: "data" },
    ],
  },
  {
    name: "Hours",
    items: [
      { name: "Hours By Student", desc: "Approved, pending and denied per student", icon: "person-lines-fill", source: "data" },
      { name: "Hours By Category", desc: "Totals for each club category", icon: "tags", source: "data" },
      { name: "Hours By Month", desc: "School hours for each month", icon: "calendar3", source: "data" },
      { name: "Pending Requests", desc: "Every request awaiting approval", icon: "hourglass-split", source: "data" },
      { name: "Denied Requests", desc: "Denied requests with reasons", icon: "x-circle", source: "data" },
    ],
  },
  {
    name: "Attendance",
    items: [
      { name: "Attendance By Event", desc: "Present, late, excused and absent per event", icon: "calendar-check", source: "attendance" },
      { name: "Attendance By Student", desc: "Each student's attendance across their clubs", icon: "person-check", source: "attendance" },
      { name: "Attendance Log", desc: "Every attendance mark, one row each", icon: "list-check", source: "attendance" },
    ],
  },
  {
    name: "People And Clubs",
    items: [
      { name: "Student Affiliations", desc: "Club memberships for each student", icon: "diagram-3", source: "data" },
      { name: "Student Exec Clubs", desc: "Students holding exec roles", icon: "person-badge", source: "data" },
      { name: "Staff Assignments", desc: "Sponsors assigned to each club", icon: "person-workspace", source: "data" },
      { name: "Opportunities And Sign-Ups", desc: "Events, slots and registrations", icon: "calendar-event", source: "data" },
    ],
  },
  {
    name: "Full Data",
    items: [{ name: "Export All Tables", desc: "Every table in the database", icon: "database", source: "tables" }],
  },
];

/** Everything, all time, with a totals row: the starting point for the quick reports built as custom ones. */
export const ALL_TIME: Omit<CustomReport, "type" | "columns"> = {
  groupBy: "None",
  clubId: null,
  category: null,
  range: "All Time",
  from: "",
  to: "",
  gradClass: null,
  statuses: [...STATUS_GROUPS],
  totalsRow: true,
  dollarImpact: false,
  sheetPerClub: false,
  includeEmail: false,
};

const asCustom = (x: ReportContext, name: string, cfg: Partial<CustomReport> & Pick<CustomReport, "type" | "columns">) =>
  buildCustomReport({ ...ALL_TIME, ...cfg }, x, name).sheets[0] ?? {
    name,
    headers: cfg.columns,
    rows: [],
  };

// Approved hours (logged and added) per club
const approvedByClub = (x: ReportContext) => {
  const totals = new Map(x.data.clubs.map((c) => [c.clubId, 0]));
  for (const r of x.data.logged) if (r.status === "Approved") totals.set(r.clubId, (totals.get(r.clubId) ?? 0) + r.hours);
  for (const r of x.data.added) totals.set(r.clubId, (totals.get(r.clubId) ?? 0) + r.hours);
  return x.data.clubs.map((c) => ({ club: c, approved: round2(totals.get(c.clubId) ?? 0) }));
};

const schoolTotals = (x: ReportContext): SheetData => {
  const { data } = x;
  const approved = data.logged.filter((r) => r.status === "Approved");
  const loggedApproved = sumOf(approved, (r) => r.hours);
  const addedHours = sumOf(data.added, (r) => r.hours);
  const year = rangeBounds("This School Year", data.today);
  const monthStart = `${data.today.slice(0, 8)}01`;
  const serving = new Set([...approved.map((r) => r.studentId), ...data.added.map((r) => r.studentId)]);
  const signUpIds = new Set(data.signUps.map((s) => s.signUpId));

  const rows: [string, SheetCell][] = [
    ["Total Approved Hours", round2(loggedApproved + addedHours)],
    ["Approved Logged Hours", loggedApproved],
    ["Hours Added By Clubs", addedHours],
    ["Pending Hours", sumOf(data.logged.filter((r) => statusGroupOf(r.status) === "Pending"), (r) => r.hours)],
    ["Denied Hours", sumOf(data.logged.filter((r) => r.status === "Denied"), (r) => r.hours)],
    ["Approved Hours This School Year", sumOf(approved.filter((r) => r.date && r.date >= year.from! && r.date <= year.to!), (r) => r.hours)],
    ["Approved Hours This Month", sumOf(approved.filter((r) => r.date && r.date >= monthStart && r.date <= data.today), (r) => r.hours)],
    ["Students Serving", serving.size],
    ["Students", data.students.length],
    ["Clubs", data.clubs.length],
    ["Categories", data.categories.length],
    ["Hour Requests", data.logged.length],
    ["Pending Requests", data.logged.filter((r) => statusGroupOf(r.status) === "Pending").length],
    ["Opportunities", data.signUps.length],
    ["Opportunity Sign-Ups", data.registrations.filter((r) => signUpIds.has(r.signUpId)).length],
    ["Report Date", data.today],
  ];
  return { name: "School Totals Summary", headers: ["Metric", "Value"], rows };
};

const schoolImpact = (x: ReportContext): SheetData => {
  const clubs = approvedByClub(x).sort((a, b) => b.approved - a.approved || byText(a.club.clubName, b.club.clubName));
  const total = sumOf(clubs, (c) => c.approved);
  return {
    name: "School $ Impact",
    headers: ["Club", "Approved Hours", "$ Value"],
    rows: [
      ...clubs.map((c) => [c.club.clubName, c.approved, round2(c.approved * x.hourValue)]),
      ["Total", total, round2(total * x.hourValue)],
      [],
      ["Value Per Hour", null, x.hourValue],
    ],
  };
};

const clubLeaderboard = (x: ReportContext): SheetData => {
  const members = (clubId: number) => x.data.memberships.filter((m) => m.clubId === clubId && m.isActive).length;
  return {
    name: "Club Leaderboard",
    headers: ["Rank", "Club", "Approved Hours", "Active Members", "Hours Per Member"],
    rows: ranked(approvedByClub(x), (c) => c.approved).map(({ row, rank }) => {
      const n = members(row.club.clubId);
      return [rank, row.club.clubName, row.approved, n, n > 0 ? round2(row.approved / n) : 0];
    }),
  };
};

const hoursByMonth = (x: ReportContext): SheetData => {
  const months = new Map<string, Tally>();
  for (const line of hourLines(x)) {
    if (!line.date) continue;
    const key = line.date.slice(0, 7);
    if (!months.has(key)) months.set(key, emptyTally());
    addLine(months.get(key)!, line);
  }
  const rows: SheetCell[][] = [...months]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, t]) => [monthLabel(key), round2(t.approved), round2(t.pending), round2(t.denied), t.requests]);
  return {
    name: "Hours By Month",
    headers: ["Month", "Approved Hours", "Pending Hours", "Denied Hours", "Requests"],
    rows: [...rows, totalRow("Total", rows, [false, true, true, true, true])],
  };
};

const studentAffiliations = (x: ReportContext, execOnly: boolean): SheetData => {
  const rolesOf = (studentId: number, clubId: number) =>
    x.data.roles
      .filter((r) => r.studentId === studentId && r.clubId === clubId)
      .map((r) => r.roleName)
      .join(", ");
  const memberships = x.data.memberships
    .filter((m) => !execOnly || (m.isExec && m.isActive))
    .sort(
      (a, b) =>
        byStudentName(x.student.get(a.studentId), x.student.get(b.studentId)) ||
        byText(x.clubName.get(a.clubId) ?? "", x.clubName.get(b.clubId) ?? ""),
    );
  const person = (studentId: number): SheetCell[] => {
    const s = x.student.get(studentId);
    return [studentId, studentName(x, studentId), s?.gradClass ?? null, s?.email ?? ""];
  };

  return execOnly
    ? {
        name: "Student Exec Clubs",
        headers: ["Student ID", "Student Name", "Grad Class", "Email", "Club", "Roles"],
        rows: memberships.map((m) => [...person(m.studentId), x.clubName.get(m.clubId) ?? "", rolesOf(m.studentId, m.clubId)]),
      }
    : {
        name: "Student Affiliations",
        headers: ["Student ID", "Student Name", "Grad Class", "Email", "Club", "Group", "Status", "Exec"],
        rows: memberships.map((m) => [
          ...person(m.studentId),
          x.clubName.get(m.clubId) ?? "",
          m.groupName ?? "",
          m.isActive ? "Active" : "Inactive",
          m.isExec ? "Yes" : "No",
        ]),
      };
};

const staffAssignments = (x: ReportContext): SheetData => ({
  name: "Staff Assignments",
  headers: ["Club", "Staff Name", "Staff Email"],
  rows: x.data.clubs.flatMap((c) => {
    const staff = x.data.staff.filter((s) => s.clubId === c.clubId);
    return staff.length === 0 ? [[c.clubName, "No Staff Assigned", ""]] : staff.map((s) => [c.clubName, fullName(s), s.email]);
  }),
});

const opportunities = (x: ReportContext): SheetData => {
  const registered = new Map<number, number>();
  for (const r of x.data.registrations) registered.set(r.signUpId, (registered.get(r.signUpId) ?? 0) + 1);
  return {
    name: "Opportunities And Sign-Ups",
    headers: ["Club", "Category", "Opportunity", "Date", "Time", "Location", "Hours", "Slots", "Slots Per Student", "Registered", "Open Slots"],
    rows: [...x.data.signUps]
      .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.startTime.localeCompare(b.startTime))
      .map((s) => {
        const n = registered.get(s.signUpId) ?? 0;
        return [
          x.clubName.get(s.clubId) ?? "",
          categoryName(x, s.categoryId),
          s.name,
          s.date ?? "",
          formatTimeRange(s.startTime, s.endTime),
          s.location,
          s.hours,
          s.slots,
          s.slotsPerStudent,
          n,
          s.slots === null ? null : Math.max(0, s.slots - n),
        ];
      }),
  };
};

// A quick report that builds from getReportData
export function buildQuickReport(name: string, x: ReportContext): SheetData[] {
  const requestColumns = ["Submitted", "Student Name", "Student ID", "Grad Class", "Club", "Category", "Opportunity", "Date", "Hours", "Status"];

  switch (name) {
    case "School Totals Summary":
      return [schoolTotals(x)];
    case "School $ Impact":
      return [schoolImpact(x)];
    case "Club Totals":
      return [
        asCustom(x, name, {
          type: "Club Summary",
          columns: ["Club", "Staff Sponsors", "Active Members", "Students Serving", "Approved Hours", "Pending Hours", "Denied Hours", "Requests"],
        }),
      ];
    case "Club Leaderboard":
      return [clubLeaderboard(x)];
    case "Student Leaderboard":
      return [
        asCustom(x, name, {
          type: "Leaderboard",
          columns: ["Rank", "Student Name", "Student ID", "Grad Class", "Clubs", "Approved Hours"],
          totalsRow: false,
        }),
      ];
    case "Hours By Student":
      return [
        asCustom(x, name, {
          type: "Student Summary",
          columns: ["Student Name", "Student ID", "Grad Class", "Clubs", "Approved Hours", "Pending Hours", "Denied Hours", "Requests"],
          includeEmail: true,
        }),
      ];
    case "Hours By Category":
      return [
        asCustom(x, name, {
          type: "Category Summary",
          columns: ["Club", "Category", "Goal", "Students Serving", "Approved Hours", "Pending Hours", "Denied Hours", "Requests"],
        }),
      ];
    case "Hours By Month":
      return [hoursByMonth(x)];
    case "Pending Requests":
      return [
        asCustom(x, name, {
          type: "Hours Log",
          statuses: ["Pending"],
          columns: [...requestColumns, "Organization", "Coordinator", "Coordinator Email"],
        }),
      ];
    case "Denied Requests":
      return [
        asCustom(x, name, {
          type: "Hours Log",
          statuses: ["Denied"],
          columns: [...requestColumns, "Deny Reason"],
        }),
      ];
    case "Student Affiliations":
      return [studentAffiliations(x, false)];
    case "Student Exec Clubs":
      return [studentAffiliations(x, true)];
    case "Staff Assignments":
      return [staffAssignments(x)];
    case "Opportunities And Sign-Ups":
      return [opportunities(x)];
    default:
      throw new Error(`Unknown report: ${name}`);
  }
}

export function goalProgressSheet(clubs: ClubGoalRow[]): SheetData[] {
  const rows: SheetCell[][] = clubs.map((c) => [
    c.clubName,
    c.students,
    c.metGoal,
    c.earned,
    c.goal,
    percent(c.earned, c.goal),
    c.approved,
    c.pending,
  ]);
  const earned = sumOf(clubs, (c) => c.earned);
  const goal = sumOf(clubs, (c) => c.goal);
  const total = totalRow("Total", rows, [false, true, true, true, true, false, true, true]);
  total[5] = percent(earned, goal);

  return [
    {
      name: "Goal Progress By Club",
      headers: ["Club", "Students Needing Hours", "Met Goal", "Hours Toward Goal", "Goal", "Goal %", "Approved Hours", "Pending Hours"],
      rows: [...rows, total],
    },
  ];
}

export function tableSheets(tables: TableDump[]): SheetData[] {
  return tables
    .map((t) => ({ name: t.name, headers: t.headers, rows: t.rows }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
