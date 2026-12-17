// Builds the club Export page's sheets in the browser from getClubExportData. The hour, sign-up and
// attendance sheets come from the same builders as admin Reports (src/lib/reports.ts and
// src/lib/attendanceReports.ts), run on one club's rows, so a club's file and the school's agree.
// Club and Clubs columns are left out, since every row is this club's.

import type { ClubExportData } from "@/actions/clubExport";
import type { ReportStudent } from "@/actions/reports";
import { buildAttendanceReport } from "@/lib/attendanceReports";
import { permissionName } from "@/lib/clubPermissions";
import type { SheetCell, SheetData } from "@/lib/excel";
import { percent } from "@/lib/percent";
import { fullName } from "@/lib/personName";
import { roundHours } from "@/lib/formatHours";
import {
  ALL_TIME,
  DEFAULT_HOUR_VALUE,
  buildCustomReport,
  buildQuickReport,
  reportContext,
  type CustomReport,
  type ReportContext,
} from "@/lib/reports";

export type ClubExport = { name: string; desc: string; icon: string };

export const CLUB_EXPORTS: { name: string; items: ClubExport[] }[] = [
  {
    name: "Members And Setup",
    items: [
      { name: "Members", desc: "Every member with class, groups, status and exec role", icon: "person-lines-fill" },
      { name: "Member Groups", desc: "Each group with its categories and members", icon: "people" },
      { name: "Categories", desc: "Goals, verification rules and groups", icon: "tags" },
      { name: "Exec Roles", desc: "Each role with its permissions and holders", icon: "person-badge" },
    ],
  },
  {
    name: "Hours",
    items: [
      { name: "Hours Progress", desc: "Each member's hours toward their goals", icon: "bar-chart" },
      { name: "Hours Log", desc: "Every hour request and added hours", icon: "clock-history" },
      { name: "Hours By Student", desc: "Approved, pending and denied per student", icon: "person-check" },
      { name: "Hours By Category", desc: "Totals for each category", icon: "tags" },
      { name: "Hours By Month", desc: "Club hours for each month", icon: "calendar3" },
      { name: "Pending Requests", desc: "Every request awaiting approval", icon: "hourglass-split" },
      { name: "Denied Requests", desc: "Denied requests with reasons", icon: "x-circle" },
    ],
  },
  {
    name: "Events",
    items: [
      { name: "Attendance By Event", desc: "Present, late, excused and absent per event", icon: "calendar-check" },
      { name: "Attendance By Student", desc: "Each member's attendance at club events", icon: "person-check" },
      { name: "Attendance Log", desc: "Every attendance mark, one row each", icon: "list-check" },
    ],
  },
  {
    name: "Opportunities",
    items: [
      { name: "Opportunities", desc: "Dates, slots and how many signed up", icon: "calendar-event" },
      { name: "Opportunity Sign-Ups", desc: "Every student sign-up for each opportunity", icon: "clipboard-check" },
    ],
  },
];

/** The sheets in Export All Tables: the club's records, one sheet each, without the summaries. */
export const ALL_TABLES = [
  "Members",
  "Member Groups",
  "Categories",
  "Exec Roles",
  "Hours Progress",
  "Hours Log",
  "Attendance Log",
  "Opportunities",
  "Opportunity Sign-Ups",
];

//--------------------------------------------------------------------------------------//
//                                   Other Functions                                    //
//--------------------------------------------------------------------------------------//

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

const byName = (a: ReportStudent | undefined, b: ReportStudent | undefined) =>
  byText(a?.lName ?? "", b?.lName ?? "") || byText(a?.fName ?? "", b?.fName ?? "");

const yesNo = (value: boolean) => (value ? "Yes" : "No");

type Ctx = { data: ClubExportData; x: ReportContext; clubId: number };

const nameOf = (c: Ctx, studentId: number) => {
  const s = c.x.student.get(studentId);
  return s ? fullName(s) : `Student ${studentId}`;
};

const namesOf = (c: Ctx, ids: number[]) =>
  [...ids]
    .sort((a, b) => byName(c.x.student.get(a), c.x.student.get(b)))
    .map((id) => nameOf(c, id))
    .join(", ");

// A custom report for this club, all time, with the given columns. Header only when it is empty.
const custom = (c: Ctx, name: string, cfg: Partial<CustomReport> & Pick<CustomReport, "type" | "columns">): SheetData =>
  buildCustomReport({ ...ALL_TIME, clubId: c.clubId, ...cfg }, c.x, name).sheets[0] ?? {
    name,
    headers: [...cfg.columns],
    rows: [],
  };

// Every row is this club's, so the Club column says nothing
const withoutClub = (sheet: SheetData, name = sheet.name): SheetData => {
  const keep = sheet.headers.map((h) => h !== "Club" && h !== "Clubs");
  return {
    name,
    headers: sheet.headers.filter((_, i) => keep[i]),
    rows: sheet.rows.map((row) => row.filter((_, i) => keep[i])),
  };
};

//--------------------------------------------------------------------------------------//
//                                        Sheets                                        //
//--------------------------------------------------------------------------------------//

function members(c: Ctx): SheetData {
  const roleOf = new Map(c.data.report.roles.map((r) => [r.studentId, r.roleName]));
  const rows = [...c.data.report.memberships].sort(
    (a, b) => Number(b.isActive) - Number(a.isActive) || byName(c.x.student.get(a.studentId), c.x.student.get(b.studentId)),
  );
  return {
    name: "Members",
    headers: ["Student ID", "First Name", "Last Name", "Email", "Grad Class", "Groups", "Status", "Exec", "Exec Role"],
    rows: rows.map((m) => {
      const s = c.x.student.get(m.studentId);
      return [
        m.studentId,
        s?.fName ?? "",
        s?.lName ?? "",
        s?.email ?? "",
        s?.gradClass ?? null,
        m.groupName ?? "",
        m.isActive ? "Active" : "Inactive",
        yesNo(m.isExec),
        roleOf.get(m.studentId) ?? "",
      ];
    }),
  };
}

function memberGroups(c: Ctx): SheetData {
  const grouped = new Set(c.data.groups.flatMap((g) => g.studentIds));
  const ungrouped = c.data.report.memberships.filter((m) => m.isActive && !grouped.has(m.studentId)).map((m) => m.studentId);
  const rows: SheetCell[][] = c.data.groups.map((g) => [
    g.groupName,
    g.categories.join(", ") || "None",
    g.studentIds.length,
    namesOf(c, g.studentIds),
  ]);
  // Members in no group get every category, so they are listed too
  if (c.data.groups.length > 0 && ungrouped.length > 0) rows.push(["No Group", "All Categories", ungrouped.length, namesOf(c, ungrouped)]);
  return { name: "Member Groups", headers: ["Group", "Categories", "Members", "Member Names"], rows };
}

function categories(c: Ctx): SheetData {
  return {
    name: "Categories",
    headers: ["Category", "Goal", "Open To Groups", "Needs Email Verification", "Needs Club Confirmation"],
    rows: c.data.categories.map((cat) => [
      cat.name,
      cat.goal,
      cat.groups.join(", ") || "All Members",
      yesNo(cat.needsEmailVerification),
      yesNo(cat.needsClubConfirmation),
    ]),
  };
}

function execRoles(c: Ctx): SheetData {
  return {
    name: "Exec Roles",
    headers: ["Role", "Permissions", "Holders", "Holder Names"],
    rows: c.data.roles.map((r) => [
      r.roleName,
      r.permissions.map(permissionName).join(", ") || "Overview Only",
      r.studentIds.length,
      namesOf(c, r.studentIds),
    ]),
  };
}

// The Hours Progress page as a sheet: one row per active member, a column per category
function hoursProgress(c: Ctx): SheetData {
  const progress = c.data.progress;
  const headers = ["Student ID", "Student Name", "Grad Class", "Groups", "Toward Goal", "Goal", "Goal %", "Approved Hours", "Pending Hours", "Met Goal"];
  if (!progress) return { name: "Hours Progress", headers, rows: [] };

  const cats = progress.total.categories;
  const goalOf = new Map(c.data.categories.map((cat) => [cat.categoryId, cat.goal]));
  const students = [...progress.students].sort((a, b) => byText(a.lName, b.lName) || byText(a.fName, b.fName));
  const rows: SheetCell[][] = students.map((s) => {
    const own = new Map(s.categories.map((cat) => [cat.categoryId, cat]));
    return [
      s.studentId,
      fullName(s),
      s.gradClass,
      s.groups.map((g) => g.groupName).join(", "),
      s.earned,
      s.goal,
      s.noHoursNeeded ? null : percent(s.earned, s.goal),
      s.approved,
      s.pending,
      s.noHoursNeeded ? "Exec, No Hours Needed" : yesNo(s.met),
      // Blank where the category is not open to the student's groups
      ...cats.map((cat) => own.get(cat.categoryId)?.value ?? null),
    ];
  });

  const t = progress.total;
  const total: SheetCell[] = [
    null,
    "Club Total",
    null,
    null,
    t.earned,
    t.goal,
    percent(t.earned, t.goal),
    t.approved,
    t.pending,
    `${t.metGoal} of ${t.students}`,
    ...cats.map((cat) => roundHours(cat.value)),
  ];

  return {
    name: "Hours Progress",
    // Each student's goal for the category (the club total row sums them)
    headers: [...headers, ...cats.map((cat) => `${cat.name} (Goal ${goalOf.get(cat.categoryId) ?? cat.goal})`)],
    rows: rows.length ? [...rows, total] : [],
  };
}

const REQUEST_COLUMNS = ["Submitted", "Student Name", "Student ID", "Grad Class", "Category", "Opportunity", "Date", "Hours", "Status"];

function build(name: string, c: Ctx): SheetData {
  switch (name) {
    case "Members":
      return members(c);
    case "Member Groups":
      return memberGroups(c);
    case "Categories":
      return categories(c);
    case "Exec Roles":
      return execRoles(c);
    case "Hours Progress":
      return hoursProgress(c);
    case "Hours Log":
      return custom(c, name, {
        type: "Hours Log",
        columns: [...REQUEST_COLUMNS, "Organization", "Coordinator", "Coordinator Email", "Deny Reason"],
        includeEmail: true,
      });
    case "Hours By Student":
      return custom(c, name, {
        type: "Student Summary",
        columns: ["Student Name", "Student ID", "Grad Class", "Approved Hours", "Pending Hours", "Denied Hours", "Requests"],
        includeEmail: true,
      });
    case "Hours By Category":
      return custom(c, name, {
        type: "Category Summary",
        columns: ["Category", "Goal", "Students Serving", "Approved Hours", "Pending Hours", "Denied Hours", "Requests"],
      });
    case "Hours By Month":
      return buildQuickReport(name, c.x)[0];
    case "Pending Requests":
      return custom(c, name, {
        type: "Hours Log",
        statuses: ["Pending"],
        columns: [...REQUEST_COLUMNS, "Organization", "Coordinator", "Coordinator Email"],
      });
    case "Denied Requests":
      return custom(c, name, { type: "Hours Log", statuses: ["Denied"], columns: [...REQUEST_COLUMNS, "Deny Reason"] });
    case "Attendance By Event":
    case "Attendance By Student":
    case "Attendance Log":
      return withoutClub(buildAttendanceReport(name, c.data.attendance)[0]);
    case "Opportunities":
      return withoutClub(buildQuickReport("Opportunities And Sign-Ups", c.x)[0], name);
    case "Opportunity Sign-Ups":
      return custom(c, name, {
        type: "Opportunity Sign-Ups",
        columns: ["Opportunity", "Category", "Date", "Time", "Location", "Hours", "Student Name", "Student ID", "Grad Class", "Registered At", "Status"],
        includeEmail: true,
        totalsRow: false,
      });
    default:
      throw new Error(`Unknown club export: ${name}`);
  }
}

/** One club export, or several as one file (Export All Tables). */
export function buildClubExport(names: string[], data: ClubExportData, clubId: number): SheetData[] {
  const c: Ctx = { data, x: clubReportContext(data), clubId };
  return names.map((name) => build(name, c));
}

/** The report context for a club's Custom Report. Clubs don't set a dollar value per hour. */
export const clubReportContext = (data: ClubExportData): ReportContext => reportContext(data.report, DEFAULT_HOUR_VALUE);
