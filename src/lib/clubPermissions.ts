// What a club exec role can be allowed to do. Staff sponsors (and admins) build roles on the
// club's Exec And Roles page and give them to members; a student with a role is a club exec and
// sees only the parts of the club panel their role allows. Overview is open to every exec.
//
// Only permissions someone would really give on their own: e.g. approving hours and editing them
// are one permission, since no one approves hours but can't fix a typo in them.
//
// Each area lists its permissions from least to most, and each includes the ones before it
// (Events: Take Attendance, then Manage Events). The role editor keeps them in step, and
// normalizePermissions does the same on save. An area with one permission shows its switch
// right on the area's row.
//
// The keys are stored in permissions_list (seeded by ensurePermissions in src/actions/roles.tsx).

export type PermissionKey =
  | "edit_config"
  | "manage_members"
  | "manage_groups"
  | "manage_categories"
  | "review_requests"
  | "view_progress"
  | "view_students"
  | "take_attendance"
  | "manage_events"
  | "view_opportunities"
  | "manage_opportunities"
  | "open_images"
  | "manage_roles";

export type PermissionArea =
  | "Club Config"
  | "Members"
  | "Member Groups"
  | "Categories"
  | "Hour Requests"
  | "Hours Progress"
  | "Look Up Students"
  | "Events"
  | "Opportunities"
  | "Image Folder"
  | "Exec And Roles";

export type PermissionDef = { key: PermissionKey; area: PermissionArea; name: string; description: string };

export const PERMISSIONS: PermissionDef[] = [
  { key: "edit_config", area: "Club Config", name: "Edit Club Config", description: "Change the club's name, logo and hour rules." },
  { key: "manage_members", area: "Members", name: "Manage Members", description: "Add members, set them active or inactive, and remove them." },
  { key: "manage_groups", area: "Member Groups", name: "Manage Member Groups", description: "Create groups and assign members to them." },
  { key: "manage_categories", area: "Categories", name: "Manage Categories", description: "Create and edit hour categories and their goals." },
  { key: "review_requests", area: "Hour Requests", name: "Review Hour Requests", description: "Approve, deny and edit requests, and add or delete hours." },
  { key: "view_progress", area: "Hours Progress", name: "View Hours Progress", description: "See the club's progress toward its goals, by category and student." },
  { key: "view_students", area: "Look Up Students", name: "Look Up Students", description: "Search members and see their hours and attendance in this club." },
  { key: "take_attendance", area: "Events", name: "Take Attendance", description: "See events, scan IDs and mark members present, late, excused or absent." },
  { key: "manage_events", area: "Events", name: "Manage Events", description: "Also create, edit and delete events." },
  { key: "view_opportunities", area: "Opportunities", name: "View Opportunities", description: "See volunteer opportunities and who signed up." },
  { key: "manage_opportunities", area: "Opportunities", name: "Manage Opportunities", description: "Also create and edit opportunities, set slots and remove sign ups." },
  { key: "open_images", area: "Image Folder", name: "Open Image Folder", description: "Open the club's photo folder." },
  { key: "manage_roles", area: "Exec And Roles", name: "Manage Exec And Roles", description: "Create roles and give them to members. They can only give out permissions they have." },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

export const PERMISSION_AREAS: PermissionArea[] = [...new Set(PERMISSIONS.map((p) => p.area))];

export const permissionsInArea = (area: PermissionArea) => PERMISSIONS.filter((p) => p.area === area);

export const permissionName = (key: PermissionKey) => PERMISSIONS.find((p) => p.key === key)?.name ?? key;

export const isPermissionKey = (key: unknown): key is PermissionKey =>
  typeof key === "string" && (ALL_PERMISSION_KEYS as string[]).includes(key);

/**
 * Within each area, a permission brings the ones before it along (Manage Events gives Take
 * Attendance). Returns the keys in catalog order, without duplicates or unknown keys.
 */
export function normalizePermissions(keys: readonly unknown[]): PermissionKey[] {
  const on = new Set(keys.filter(isPermissionKey));
  for (const area of PERMISSION_AREAS) {
    const ps = permissionsInArea(area);
    const top = ps.findLastIndex((p) => on.has(p.key));
    ps.slice(0, top + 1).forEach((p) => on.add(p.key));
  }
  return ALL_PERMISSION_KEYS.filter((k) => on.has(k));
}
