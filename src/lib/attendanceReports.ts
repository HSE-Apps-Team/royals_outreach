// Builds the admin Reports page's Attendance quick reports in the browser from getAttendanceData.
// The same reports as Royal Roll Call's, so the two apps' files line up. "Attendance Rate" counts
// Present and Late out of everyone marked.

import type { AttendanceData, ReportStudent } from "@/actions/reports";
import type { SheetCell, SheetData } from "@/lib/excel";
import { formatTimeRange } from "@/lib/formatTime";
import { percent } from "@/lib/percent";
import { fullName } from "@/lib/personName";

//--------------------------------------------------------------------------------------//
//                                   Other Functions                                    //
//--------------------------------------------------------------------------------------//

const STATUSES = ["Present", "Late", "Excused", "Absent"] as const;

type Tally = Record<(typeof STATUSES)[number], number> & { marked: number };

const emptyTally = (): Tally => ({ Present: 0, Late: 0, Excused: 0, Absent: 0, marked: 0 });

const add = (tally: Tally, status: string) => {
  if ((STATUSES as readonly string[]).includes(status)) tally[status as (typeof STATUSES)[number]]++;
  tally.marked++;
};

const rate = (t: Tally) => (t.marked ? `${percent(t.Present + t.Late, t.marked)}%` : "");

const tallyCells = (t: Tally): SheetCell[] => [t.Present, t.Late, t.Excused, t.Absent, t.marked, rate(t)];
const TALLY_HEADERS = ["Present", "Late", "Excused", "Absent", "Total Marked", "Attendance Rate"];

const groupBy = <T, K>(items: T[], key: (item: T) => K) => {
  const map = new Map<K, T[]>();
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
  return map;
};

/** Lookups shared by every report. */
function context(data: AttendanceData) {
  const students = new Map(data.students.map((s) => [s.studentId, s]));
  const clubs = new Map(data.clubs.map((c) => [c.clubId, c.clubName]));
  const events = new Map(data.events.map((e) => [e.eventId, e]));
  const groups = new Map(data.groups.map((g) => [g.groupId, g]));
  // Only events of clubs that still exist (getAttendanceData already leaves deleted clubs out)
  const attendance = data.attendance.filter((a) => events.has(a.eventId));
  return { data, students, clubs, events, groups, attendance };
}

type Ctx = ReturnType<typeof context>;

const studentName = (s: ReportStudent | undefined) => (s ? fullName(s) : "Unknown Student");
const studentCells = (x: Ctx, id: number): SheetCell[] => {
  const s = x.students.get(id);
  return [id, s?.fName ?? "", s?.lName ?? "", s?.email ?? "", s?.gradClass ?? ""];
};
const STUDENT_HEADERS = ["Student ID", "First Name", "Last Name", "Email", "Grad Class"];

const byClubThen = <T extends { clubId: number }>(x: Ctx, rows: T[], then: (a: T, b: T) => number) =>
  [...rows].sort((a, b) => (x.clubs.get(a.clubId) ?? "").localeCompare(x.clubs.get(b.clubId) ?? "") || then(a, b));

//--------------------------------------------------------------------------------------//
//                                       Reports                                        //
//--------------------------------------------------------------------------------------//

function attendanceByEvent(x: Ctx): SheetData {
  const byEvent = groupBy(x.attendance, (a) => a.eventId);
  const groupsByEvent = groupBy(x.data.eventGroups, (g) => g.eventId);
  const events = byClubThen(x, x.data.events, (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return {
    name: "Attendance By Event",
    headers: ["Club", "Event", "Date", "Expected Groups", ...TALLY_HEADERS, "Walk Ins"],
    rows: events.map((e) => {
      const marks = byEvent.get(e.eventId) ?? [];
      const tally = emptyTally();
      for (const m of marks) add(tally, m.status);
      const expected = (groupsByEvent.get(e.eventId) ?? []).map((g) => x.groups.get(g.groupId)?.groupName ?? "").filter(Boolean);
      return [
        x.clubs.get(e.clubId) ?? "",
        e.name,
        e.date,
        expected.join(", ") || "Everyone",
        ...tallyCells(tally),
        marks.filter((m) => m.isWalkIn).length,
      ];
    }),
  };
}

function attendanceByStudent(x: Ctx): SheetData {
  const byStudent = groupBy(x.attendance, (a) => a.studentId);
  const clubsByStudent = groupBy(
    x.data.memberships.filter((m) => m.active),
    (m) => m.studentId,
  );
  const ids = [...new Set([...byStudent.keys(), ...clubsByStudent.keys()])].sort((a, b) =>
    studentName(x.students.get(a)).localeCompare(studentName(x.students.get(b))),
  );
  return {
    name: "Attendance By Student",
    headers: [...STUDENT_HEADERS, "Clubs", ...TALLY_HEADERS],
    rows: ids.map((id) => {
      const tally = emptyTally();
      for (const m of byStudent.get(id) ?? []) add(tally, m.status);
      const clubs = (clubsByStudent.get(id) ?? []).map((m) => x.clubs.get(m.clubId) ?? "").sort();
      return [...studentCells(x, id), clubs.join(", "), ...tallyCells(tally)];
    }),
  };
}

function attendanceLog(x: Ctx): SheetData {
  const times = new Map(x.data.eventTimes.map((t) => [t.timeId, t]));
  const rows = [...x.attendance].sort((a, b) => {
    const ea = x.events.get(a.eventId)!;
    const eb = x.events.get(b.eventId)!;
    return eb.date.localeCompare(ea.date) || a.markedAt.localeCompare(b.markedAt);
  });
  return {
    name: "Attendance Log",
    headers: ["Date", "Club", "Event", "Time", ...STUDENT_HEADERS, "Status", "Method", "Walk In", "Marked At"],
    rows: rows.map((a) => {
      const e = x.events.get(a.eventId)!;
      const t = a.timeId === null ? undefined : times.get(a.timeId);
      const time = t ? [t.label, formatTimeRange(t.startTime, t.endTime)].filter(Boolean).join(" · ") : "";
      return [
        e.date,
        x.clubs.get(e.clubId) ?? "",
        e.name,
        time,
        ...studentCells(x, a.studentId),
        a.status,
        a.method,
        a.isWalkIn ? "Yes" : "No",
        new Date(a.markedAt).toLocaleString("en-US"),
      ];
    }),
  };
}

// An Attendance quick report, built from getAttendanceData
export function buildAttendanceReport(name: string, data: AttendanceData): SheetData[] {
  const x = context(data);
  switch (name) {
    case "Attendance By Event":
      return [attendanceByEvent(x)];
    case "Attendance By Student":
      return [attendanceByStudent(x)];
    case "Attendance Log":
      return [attendanceLog(x)];
    default:
      throw new Error(`Unknown attendance report: ${name}`);
  }
}
