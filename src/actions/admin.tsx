"use server";

// Server actions for the signed-in school admin: who they are, for the admin pages' nav and
// greeting.

import { getCurrentUser } from "@/lib/auth/currentUser";

export type CurrentAdmin = {
  adminId: string;
  fName: string;
  lName: string;
};

//--------------------------------------------------------------------------------------//
//                                         Read                                         //
//--------------------------------------------------------------------------------------//

// Outreach's admins are the school admins in hse-ssot (school_admin_data); null for anyone else
export const getCurrentAdmin = async (): Promise<CurrentAdmin | null> => {
  const user = await getCurrentUser();
  if (user?.kind !== "admin") return null;

  return { adminId: user.adminId, fName: user.fName, lName: user.lName };
};
