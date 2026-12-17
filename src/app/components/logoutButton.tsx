"use client";

import { signOutNow } from "@/actions/auth";

// Log Out at the bottom of the side nav and mobile drawer. A form posting to a server action,
// so signing out can't be triggered by a link from another site.
export default function LogoutButton({ labelClassName = "side-nav-back-label" }: { labelClassName?: string }) {
  return (
    <form action={signOutNow} className="side-nav-logout-form">
      <button type="submit" className="side-nav-back side-nav-logout" title="Log Out">
        <i className="bi bi-box-arrow-right" />
        <span className={labelClassName}>Log Out</span>
      </button>
    </form>
  );
}
