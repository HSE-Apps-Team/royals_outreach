import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { auth } from "@/auth";
import { signOutNow } from "@/actions/auth";
import { getCurrentUser, homeFor } from "@/lib/auth/currentUser";
import { DEV_ACCOUNTS, type DevRole } from "@/lib/auth/devAccounts";
import { isDevMode } from "@/lib/auth/domains";
import AuthShell from "./authShell";
import SignInForm from "./signInForm";

// Sign-in: signed-in people go on to their home (or ?next=); everyone else signs in here.

export const metadata = { title: "Sign In · Royals Outreach" };

// Errors Microsoft sign-in can come back with (Auth.js ?error= codes, plus our own "domain").
const SIGN_IN_ERRORS: Record<string, string> = {
  domain: "Use your HSE Microsoft account (@hse.k12.in.us or @hsestudents.org).",
  AccessDenied: "That account can't sign in to Royals Outreach.",
  Configuration: "Microsoft sign-in isn't set up correctly. Let the site's admin know.",
  Verification: "That sign-in link has expired. Try again.",
};

// Only allow returning to a path on this site.
// Browsers read "/\host" (and "/<tab>/host") as "//host", so those are refused too.
const safeNext = (value: string | undefined) => (value && /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(value) ? value : "");

type SearchParams = Promise<{ next?: string; error?: string }>;

export default function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <AuthShell>
      <Suspense fallback={null}>
        <SignInPanel searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

async function SignInPanel({ searchParams }: { searchParams: SearchParams }) {
  // Who's signed in is per request (and reading the session uses crypto), so don't prerender this
  await connection();
  if (isDevMode()) return <DevModePanel />;
  const [{ next, error }, user, session] = await Promise.all([searchParams, getCurrentUser(), auth()]);

  if (user) redirect(safeNext(next) || homeFor(user));

  // Signed in, but not anyone Royals Outreach knows (e.g. a student hse-ssot doesn't have yet)
  if (session?.user?.email) {
    return (
      <>
        <h1 className="auth-title">Account Not Found</h1>
        <p className="auth-subtitle">
          You&apos;re signed in as <strong>{session.user.email}</strong>, but that account isn&apos;t set up in Royals
          Outreach. Students need to be on the school roster; if you think this is a mistake, contact the school office.
        </p>
        <form action={signOutNow}>
          <button type="submit" className="auth-button auth-button-primary">
            Sign Out
          </button>
        </form>
      </>
    );
  }

  return (
    <SignInForm
      next={safeNext(next) || "/login"}
      error={error ? (SIGN_IN_ERRORS[error] ?? "Sign-in didn't work. Try again.") : undefined}
    />
  );
}

const DEV_LINKS: { role: DevRole; label: string; href: string }[] = [
  { role: "student", label: "Student", href: "/student" },
  { role: "staff", label: "Staff", href: "/staff" },
  { role: "admin", label: "Admin", href: "/admin/clubs" },
];

// DEV_MODE=true: nobody signs in; each area acts as a fixed person (src/lib/auth/devAccounts.ts)
function DevModePanel() {
  return (
    <>
      <p className="auth-eyebrow">Dev mode</p>
      <h1 className="auth-title">Sign-in is off</h1>
      <p className="auth-subtitle">Each area acts as a fixed person. Go straight to one:</p>
      <div className="auth-form">
        {DEV_LINKS.map(({ role, label, href }) => (
          // No prefetch: visiting an area switches the dev role (see src/app/components/devNav.tsx)
          <Link key={role} href={href} prefetch={false} className="auth-button auth-button-primary text-decoration-none">
            {label} · {DEV_ACCOUNTS[role].fName} {DEV_ACCOUNTS[role].lName}
          </Link>
        ))}
      </div>
    </>
  );
}
