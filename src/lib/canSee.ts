import type { PermissionKey } from "./clubPermissions";

// Which Club Executive Panel sections someone sees. Staff (assigned sponsors) and admins see every
// section. A Student (club exec) sees Overview plus the sections their exec role allows: any
// permission in a section's area opens it (finer checks, like creating events, are made by the
// actions themselves).

/** Same values as ClubAccess in lib/auth/currentUser: how someone sees a club's panel. */
export type ClubRole = "Staff" | "Student" | "Admin";

export type ClubSection =
  | "overview"
  | "config"
  | "members"
  | "categories"
  | "groups"
  | "requests"
  | "progress"
  | "lookup"
  | "events"
  | "opportunities"
  | "export"
  | "images"
  | "roles";

/**
 * The permissions that open each section to a club exec: an empty list means every exec sees it,
 * null means staff and admins only.
 */
export const SECTION_PERMISSIONS: Record<ClubSection, PermissionKey[] | null> = {
  overview: [],
  config: ["edit_config"],
  members: ["manage_members"],
  categories: ["manage_categories"],
  groups: ["manage_groups"],
  requests: ["review_requests"],
  progress: ["view_progress"],
  lookup: ["view_students"],
  events: ["take_attendance", "manage_events"],
  opportunities: ["view_opportunities", "manage_opportunities"],
  export: null,
  images: ["open_images"],
  roles: ["manage_roles"],
};

/** Whether this role (with these exec permissions, for a Student) may do something that needs `permission`. */
export function hasPermission(role: ClubRole, permissions: readonly PermissionKey[], permission: PermissionKey): boolean {
  return role === "Staff" || role === "Admin" || permissions.includes(permission);
}

export function canSee(section: ClubSection, role: ClubRole, permissions: readonly PermissionKey[] = []): boolean {
  if (role === "Staff" || role === "Admin") return true;
  const needed = SECTION_PERMISSIONS[section];
  if (needed === null) return false;
  return needed.length === 0 || needed.some((p) => permissions.includes(p));
}
