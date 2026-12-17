"use client";

// Club panel navigation: builds the nav items for this club and renders the side and mobile nav.

import { useParams, usePathname, useRouter } from "next/navigation";
import ClubPanelNav, {
  CLUB_PANEL_BACK_LABELS,
  CLUB_PANEL_ROLE_LABELS,
  buildClubPanelNavItems,
} from "@/app/components/clubPanelNav";
import MobileNav from "@/app/components/MobileNav";
import type { ClubRole, ClubSection } from "@/lib/canSee";
import type { PermissionKey } from "@/lib/clubPermissions";

type ClubPanelNavUIProps = {
  /** The signed-in user's access to this club, from the server. */
  role: ClubRole;
  /** A club exec's role permissions (which sections they see). */
  permissions: PermissionKey[];
  /** The signed-in user's home page: /admin/clubs, /staff or /student. */
  backHref: string;
  /** The signed-in user's name, shown at the bottom of the nav with their club role. */
  userName: { fName: string; lName: string };
  /** Shown on Hour Requests; no badge at zero. */
  pendingRequests: number;
  /** Shown on Events: events happening today; no badge at zero. */
  eventsToday: number;
};

export default function ClubPanelNavUI({ role, permissions, backHref, userName, pendingRequests, eventsToday }: ClubPanelNavUIProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { clubId } = useParams<{ clubId: string }>();

  // /club/12/config -> "config"
  const section = (pathname.split("/")[3] || "overview") as ClubSection;
  // Overview is the panel's own page, /club/12
  const goTo = (value: string) => router.push(value === "overview" ? `/club/${clubId}` : `/club/${clubId}/${value}`);
  const badges = {
    ...(pendingRequests > 0 ? { requests: pendingRequests } : {}),
    ...(eventsToday > 0 ? { events: eventsToday } : {}),
  };
  const user = { ...userName, role: CLUB_PANEL_ROLE_LABELS[role] };

  return (
    <>
      <ClubPanelNav
        role={role}
        permissions={permissions}
        badges={badges}
        value={section}
        onChange={goTo}
        backHref={backHref}
        user={user}
      />
      <MobileNav
        items={buildClubPanelNavItems({ role, permissions, badges })}
        value={section}
        onChange={(value) => {
          if (value !== "images") goTo(value);
        }}
        user={user}
        back={{ label: CLUB_PANEL_BACK_LABELS[role], href: backHref }}
      />
    </>
  );
}
