"use server";

// Server actions for the signed-in student's profile (name, grade, ID) shown across the student
// pages, and their Royal Roll Call clubs.

import { CURRENT_STUDENT_ID } from "@/lib/currentStudent";
import { getRollCallClubsFor, type RollCallClub } from "@/lib/rollCallClubs";
import { getStudent } from "@/lib/ssot";

export type { RollCallClub } from "@/lib/rollCallClubs";

export type CurrentStudent = {
  studentId: number;
  fName: string;
  lName: string;
  /** Graduation year ("Class Of 2029"); null when the school record has none. */
  gradClass: number | null;
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// The signed-in student from hse-ssot, or null when hse-ssot has no such student.
export const getCurrentStudent = async (): Promise<CurrentStudent | null> => {
  const student = await getStudent(CURRENT_STUDENT_ID);
  if (!student) return null;

  return {
    studentId: student.studentId,
    fName: student.fName,
    lName: student.lName,
    gradClass: student.gradClass,
  };
};

// The signed-in student's active Royal Roll Call clubs, by club name, for My Clubs on Student
// Home. Empty when Royal Roll Call is not set up or cannot be reached.
export const getMyRollCallClubs = async (): Promise<RollCallClub[]> => getRollCallClubsFor(CURRENT_STUDENT_ID);
