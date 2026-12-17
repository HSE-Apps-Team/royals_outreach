// 404 for any URL with no page, and for notFound() outside the club panel: the sign-in frame
// with a way back home.

import type { Metadata } from "next";
import AuthShell from "./login/authShell";
import NotFoundLinks from "./components/notFoundLinks";

export const metadata: Metadata = { title: "Page Not Found · Royals Outreach" };

export default function NotFound() {
  return (
    <AuthShell>
      <p className="not-found-code" aria-hidden="true">
        4<span>0</span>4
      </p>
      <p className="auth-eyebrow">Error 404</p>
      <h1 className="auth-title">Page Not Found</h1>
      <p className="auth-subtitle">
        This page doesn&apos;t exist, or it may have moved. Check the address for typos, or head back home.
      </p>
      <NotFoundLinks />
    </AuthShell>
  );
}
