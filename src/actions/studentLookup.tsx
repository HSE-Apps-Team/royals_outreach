"use server";

// Server actions for staff and admin Look Up Students: a searchable index of every student and one
// student's full detail.

import { getStudentEvents, type StudentEventRecord } from "@/actions/events";
import { getStudentGoalProgress, getStudentRequests, type ClubGoalProgress, type MyRequest } from "@/actions/hours";
import { getRollCallClubsFor, type RollCallClub } from "@/lib/rollCallClubs";
import { getAllStudents } from "@/lib/ssot";
import { assertUser } from "@/lib/auth/guards";

/** A student in the Look Up Students search. Clubs and hours load when the student is picked. */
export type StudentIndexEntry = {
  studentId: number;
  fName: string;
  lName: string;
  email: string;
  gradClass: number | null;
  /** False once the student graduated or left the school. Their history stays viewable. */
  active: boolean;
};

/**
 * One student's clubs (inactive memberships too), every request they logged and their required
 * events, plus their Royal Roll Call clubs and events when it is linked.
 */
export type StudentLookupDetail = {
  clubs: ClubGoalProgress[];
  /** Royal Roll Call club affiliations, inactive ones too. Empty when it is not linked. */
  rollCallClubs: RollCallClub[];
  requests: MyRequest[];
  /** Soonest first. Royal Roll Call's are merged in when it is linked. */
  events: StudentEventRecord[];
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// Every student in the school, students who left included, by last name then first name.
export const getStudentIndex = async (): Promise<StudentIndexEntry[]> => {
  await assertUser("staff", "admin");
  const students = await getAllStudents();

  return students.map((s) => ({
    studentId: s.studentId,
    fName: s.fName,
    lName: s.lName,
    email: s.email,
    gradClass: s.gradClass,
    active: s.active,
  }));
};

// Every club involvement, not just the clubs the staff member sponsors.
export const getStudentLookupDetail = async (studentId: number): Promise<StudentLookupDetail> => {
  await assertUser("staff", "admin");
  const [clubs, rollCallClubs, requests, events] = await Promise.all([
    getStudentGoalProgress(studentId),
    getRollCallClubsFor(studentId, { includeInactive: true }),
    getStudentRequests(studentId),
    getStudentEvents(studentId),
  ]);
  return {
    clubs,
    rollCallClubs,
    requests,
    events: events.map((e) => ({
      eventId: e.eventId,
      source: e.source,
      clubName: e.clubName,
      name: e.name,
      date: e.date,
      status: e.attendance?.status ?? null,
    })),
  };
};
