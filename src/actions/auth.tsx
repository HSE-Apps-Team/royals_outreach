"use server";

import { redirect } from "next/navigation";
import { signIn, signOut } from "@/auth";
import { isDevMode } from "@/lib/auth/domains";

// Signing in with Microsoft and signing out.

// Only allow returning to a path on this site. Browsers read "/\host" (and "/<tab>/host") as
// "//host", so backslashes, spaces and control characters are refused along with "//".
const safeNext = (value: FormDataEntryValue | null): string => {
  const next = typeof value === "string" ? value : "";
  return /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(next) ? next : "/login";
};

export async function signInWithMicrosoft(formData: FormData) {
  await signIn("microsoft-entra-id", { redirectTo: safeNext(formData.get("next")) });
}

export async function signOutNow() {
  // Dev mode has no session to end (and may have no AUTH_SECRET)
  if (isDevMode()) redirect("/");
  await signOut({ redirectTo: "/" });
}
