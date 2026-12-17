"use client";

import { useFormStatus } from "react-dom";
import { signInWithMicrosoft } from "@/actions/auth";

type SignInFormProps = {
  next: string;
  /** An error from the Microsoft round trip (?error=…). */
  error?: string;
};

function MicrosoftButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="auth-button auth-button-microsoft" disabled={pending}>
      <span className="auth-ms-logo" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </span>
      {pending ? "Signing in…" : "Sign in with Microsoft"}
    </button>
  );
}

export default function SignInForm({ next, error }: SignInFormProps) {
  return (
    <>
      <p className="auth-eyebrow">Hamilton Southeastern</p>
      <h1 className="auth-title">Sign in to Royals Outreach</h1>
      <p className="auth-subtitle">Log service hours, track your goals and manage your club&apos;s requests.</p>

      {error && <div className="auth-alert auth-alert-error mb-3">{error}</div>}

      <form action={signInWithMicrosoft}>
        <input type="hidden" name="next" value={next} />
        <MicrosoftButton />
      </form>

      <p className="auth-footer">Use your HSE Microsoft account (@hse.k12.in.us or @hsestudents.org).</p>
    </>
  );
}
