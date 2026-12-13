"use server";

// Server actions for staff and admin Look Up Students: a searchable index of every student and one
// student's full detail.

import { getStudentGoalProgress, getStudentRequests, type ClubGoalProgress, type MyRequest } from "@/actions/hours";
import { getAllStudents } from "@/lib/ssot";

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

/** One student's clubs (inactive memberships too) and every request they logged. */
export type StudentLookupDetail = {
  clubs: ClubGoalProgress[];
  requests: MyRequest[];
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// Every student in the school, students who left included, by last name then first name.
// TODO: check the session is staff or admin once auth is added
export const getStudentIndex = async (): Promise<StudentIndexEntry[]> => {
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
  const [clubs, requests] = await Promise.all([getStudentGoalProgress(studentId), getStudentRequests(studentId)]);
  return { clubs, requests };
};
