// The way out of a 404: signed-in people go to their own home, everyone else to the front page.

import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import "bootstrap-icons/font/bootstrap-icons.css";
import { getCurrentUser, homeFor } from "@/lib/auth/currentUser";
import "@/app/css/notFound.css";

/** "page" shows Sign In beside Home for signed-out people; "panel" shows only the home button. */
export default function NotFoundLinks({ variant = "page" }: { variant?: "page" | "panel" }) {
  return (
    <Suspense fallback={<Links home={null} variant={variant} />}>
      <SignedInLinks variant={variant} />
    </Suspense>
  );
}

async function SignedInLinks({ variant }: { variant: "page" | "panel" }) {
  // Who's signed in is per request
  await connection();
  const user = await getCurrentUser();
  return <Links home={user ? homeFor(user) : null} variant={variant} />;
}

function Links({ home, variant }: { home: string | null; variant: "page" | "panel" }) {
  return (
    <div className="not-found-links">
      <Link href={home ?? "/"} className="not-found-btn not-found-btn-primary">
        <i className="bi bi-house-door-fill" aria-hidden="true" />
        {home ? "Go to My Home" : "Back to Home"}
      </Link>
      {!home && variant === "page" && (
        <Link href="/login" className="not-found-btn not-found-btn-line">
          <i className="bi bi-box-arrow-in-right" aria-hidden="true" />
          Sign In
        </Link>
      )}
    </div>
  );
}
