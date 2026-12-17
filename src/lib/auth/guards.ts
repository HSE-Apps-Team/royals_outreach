import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { notFound, redirect } from "next/navigation";
import { canSee, hasPermission, type ClubSection } from "@/lib/canSee";
import type { PermissionKey } from "@/lib/clubPermissions";
import {
  getClubAccess,
  getClubPermissions,
  getCurrentUser,
  homeFor,
  type ClubAccess,
  type CurrentUser,
  type UserKind,
} from "./currentUser";

// Guards for pages (redirect / 404) and server actions (throw), ported from Royal Roll Call. Every
// server action checks for itself: proxy.ts only does a coarse "signed in?" check, and Server
// Functions can be called directly, so the page that shows a button is never the only check.

type UserOf<K extends UserKind> = Extract<CurrentUser, { kind: K }>;

/** One section, or any of several (e.g. members data used by Members, Groups and Look Up). */
export type SectionRule = ClubSection | ClubSection[];

const seesAny = (rule: SectionRule, access: ClubAccess, permissions: PermissionKey[]) =>
  (Array.isArray(rule) ? rule : [rule]).some((s) => canSee(s, access, permissions));

//--------------------------------------------------------------------------------------//
//                                        Pages                                         //
//--------------------------------------------------------------------------------------//

/** For pages: the signed-in user if they are one of `kinds`; otherwise off to sign-in or their own home. */
export async function requireUser<K extends UserKind>(...kinds: K[]): Promise<UserOf<K>> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (kinds.length > 0 && !(kinds as UserKind[]).includes(user.kind)) redirect(homeFor(user));
  return user as UserOf<K>;
}

/** For club panel pages: the user's access to the club, or a 404 (also hides that the club exists). */
export async function requireClubAccess(clubId: number, section?: SectionRule): Promise<ClubAccess> {
  return (await requireClubPermit(clubId, section)).access;
}

/** Like requireClubAccess, also returning the user's panel permissions (to show or hide buttons). */
export async function requireClubPermit(
  clubId: number,
  section?: SectionRule,
): Promise<{ access: ClubAccess; permissions: PermissionKey[] }> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const access = await getClubAccess(clubId);
  if (!access) notFound();
  const permissions = await getClubPermissions(clubId);
  if (section && !seesAny(section, access, permissions)) notFound();
  return { access, permissions };
}

//--------------------------------------------------------------------------------------//
//                                    Server actions                                    //
//--------------------------------------------------------------------------------------//

// The club an action has already checked, while it reads through other club actions (the Overview
// reads progress and events, which execs may not open on their own). Club guards for that same
// club pass inside it. Only an action can set it, so a direct call from a browser never has it.
const checkedClub = new AsyncLocalStorage<number>();

/** Runs `fn` as part of an action that already checked this club, so guards for the same club inside it pass. */
export function asCheckedClub<T>(clubId: number, fn: () => Promise<T>): Promise<T> {
  return checkedClub.run(clubId, fn);
}

export class NotAllowedError extends Error {
  constructor(message = "You don't have access to do that.") {
    super(message);
    this.name = "NotAllowedError";
  }
}

/** For server actions: the signed-in user if they are one of `kinds`, otherwise throws. */
export async function assertUser<K extends UserKind>(...kinds: K[]): Promise<UserOf<K>> {
  const user = await getCurrentUser();
  if (!user) throw new NotAllowedError("Please sign in again.");
  if (kinds.length > 0 && !(kinds as UserKind[]).includes(user.kind)) throw new NotAllowedError();
  return user as UserOf<K>;
}

/**
 * For server actions on one club: throws unless the user may use this part of its panel.
 *  - `section`: club execs need a role permission that opens it (any of several, given an array).
 *  - `permission`: club execs need exactly this role permission (e.g. manage_events).
 *  - `staffOnly`: refuses club execs outright.
 * Staff and admins pass every check except a missing assignment.
 */
export async function assertClubAccess(
  clubId: number,
  opts: { section?: SectionRule; permission?: PermissionKey; staffOnly?: boolean } = {},
): Promise<{ user: CurrentUser; access: ClubAccess; permissions: PermissionKey[] }> {
  const user = await getCurrentUser();
  if (!user) throw new NotAllowedError("Please sign in again.");
  const access = await getClubAccess(clubId);
  if (!access) throw new NotAllowedError();
  if (opts.staffOnly && access === "Student") throw new NotAllowedError();
  const permissions = await getClubPermissions(clubId);
  if (checkedClub.getStore() === clubId) return { user, access, permissions };
  if (opts.section && !seesAny(opts.section, access, permissions)) throw new NotAllowedError();
  if (opts.permission && !hasPermission(access, permissions, opts.permission)) throw new NotAllowedError();
  return { user, access, permissions };
}
