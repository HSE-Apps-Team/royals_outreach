"use server";

// Server actions for the signed-in student's profile (name, grade, ID) shown across the student
// pages, and their Royal Roll Call clubs.

import { getCurrentUser } from "@/lib/auth/currentUser";
import { getRollCallClubsFor, type RollCallClub } from "@/lib/rollCallClubs";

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

// The signed-in student from hse-ssot, or null when the signed-in person is not a current student.
export const getCurrentStudent = async (): Promise<CurrentStudent | null> => {
  const user = await getCurrentUser();
  if (user?.kind !== "student") return null;

  return { studentId: user.studentId, fName: user.fName, lName: user.lName, gradClass: user.gradClass };
};

// The signed-in student's active Royal Roll Call clubs, by club name, for My Clubs on Student
// Home. Empty when Royal Roll Call is not set up or cannot be reached.
export const getMyRollCallClubs = async (): Promise<RollCallClub[]> => {
  const user = await getCurrentUser();
  return user?.kind === "student" ? getRollCallClubsFor(user.studentId) : [];
};
