import Image from "next/image";
import Link from "next/link";
import logo from "@/app/assets/logo.png";
import "@/app/css/auth.css";

// The frame around the sign-in page.
export default function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-brand">
        <Link href="/" aria-label="Royals Outreach home">
          <Image src={logo} alt="Royals Outreach" className="auth-brand-logo" priority />
        </Link>
        <p className="auth-brand-tagline">Service hours for Hamilton Southeastern clubs, from logging to portfolio.</p>
      </aside>
      <main className="auth-panel">
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}
