"use client";

// Staff and admin wrapper around StudentLookup that loads a student's detail and allows edits.

import { useCallback, useRef, useState } from "react";
import PageTitle from "./pageTitle";
import Switch from "./switch";
import StudentLookup, { type LookupStudent } from "./studentLookup";
import type { HourRequest } from "./requestRow";
import "../css/staff.css";
import { useToast } from "../context/ToastContext";
import { getStudentLookupDetail, type StudentIndexEntry, type StudentLookupDetail } from "@/actions/studentLookup";
import { updateClubRequest } from "@/actions/clubRequests";

type StudentLookupViewProps = {
  students: StudentIndexEntry[];
  /** The school's date, ISO ("2026-11-25"). */
  today: string;
  /** Show the switch for Royal Roll Call club affiliations and events (when it is set up). */
  rollCallLinked?: boolean;
};

/**
 * The Look Up Students page body for staff and admins, wired to the student lookup actions.
 * Search runs over every student in the school; a student's clubs and hours are fetched
 * when their tab is shown, so the page never loads the whole school's hours at once.
 */
export default function StudentLookupView({ students, today, rollCallLinked = false }: StudentLookupViewProps) {
  const { showToast } = useToast();
  // Combined with Royal Roll Call by default
  const [combined, setCombined] = useState(true);
  const [details, setDetails] = useState<Record<number, StudentLookupDetail>>({});
  const requested = useRef(new Set<number>());

  const load = useCallback(
    async (studentId: number) => {
      try {
        const detail = await getStudentLookupDetail(studentId);
        setDetails((prev) => ({ ...prev, [studentId]: detail }));
      } catch {
        requested.current.delete(studentId);
        showToast("Could not load that student. Please try again.", "danger");
      }
    },
    [showToast],
  );

  const onShow = useCallback(
    (id: string) => {
      const studentId = Number(id);
      if (requested.current.has(studentId)) return;
      requested.current.add(studentId);
      load(studentId);
    },
    [load],
  );

  const lookupStudents: LookupStudent[] = students.map((s) => {
    const detail = details[s.studentId];
    return {
      id: String(s.studentId),
      fName: s.fName,
      lName: s.lName,
      email: s.email,
      gradYear: s.gradClass,
      studentId: String(s.studentId),
      leftSchool: !s.active,
      loading: !detail,
      clubs: (detail?.clubs ?? []).map((c) => ({
        name: c.clubName,
        goal: c.goal,
        exec: c.isExec,
        inactive: !c.isActive,
        categories: c.categories.map((k) => ({ name: k.name, goal: k.goal, value: k.value })),
        added: c.added,
        earned: c.earned,
      })),
      logs: detail?.requests ?? [],
      rollCallClubs: combined
        ? (detail?.rollCallClubs ?? []).map((c) => ({
            name: c.clubName,
            exec: c.isExec,
            group: c.groupName ?? undefined,
            inactive: !c.isActive,
          }))
        : [],
      events: (detail?.events ?? [])
        .filter((e) => combined || e.source === "outreach")
        .map((e) => ({
          id: e.eventId,
          rollCall: e.source === "rollCall",
          name: e.name,
          club: e.clubName,
          date: e.date,
          status: e.status,
        })),
    };
  });

  // Staff can edit hours, date and status in any club; the category stays as logged
  const saveLog = async (edited: HourRequest) => {
    const owner = Object.entries(details).find(([, d]) => d.requests.some((r) => r.id === edited.id));
    const request = owner?.[1].requests.find((r) => r.id === edited.id);
    if (!owner || !request || request.clubId === null) return;

    try {
      const result = await updateClubRequest(request.clubId, request.id, {
        hours: edited.hours,
        isoDate: edited.isoDate ?? request.isoDate,
        categoryId: request.categoryId,
        status: edited.status,
      });
      if (!result.success) {
        showToast(result.error, "danger");
        return;
      }
      await load(Number(owner[0]));
      showToast("Logged hours updated.", "success");
    } catch {
      showToast("Could not save those hours. Please try again.", "danger");
    }
  };

  return (
    <div className="staff-lookup">
      <PageTitle
        align="left"
        subtitle="Search by name, email or student ID to see hours, clubs, requests and event attendance."
        style={{ margin: 0 }}
      >
        Look Up Students
      </PageTitle>

      {rollCallLinked && (
        <Switch
          label="Include Royal Roll Call"
          checked={combined}
          onChange={setCombined}
          className="staff-lookup-combined"
        />
      )}

      <StudentLookup students={lookupStudents} today={today} onShow={onShow} onSaveLog={saveLog} />
    </div>
  );
}
