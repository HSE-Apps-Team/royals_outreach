import NextAuth from "next-auth";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import type { Provider } from "next-auth/providers";
import { isDevMode, isSchoolEmail, normalizeEmail } from "@/lib/auth/domains";

// Sign-in for Royals Outreach (Auth.js v5, JWT sessions, no database adapter), the same as
// Royal Roll Call's Microsoft sign-in.
//
//  - microsoft-entra-id: HSE staff (@hse.k12.in.us) and students (@hsestudents.org) from HSE's own
//    Microsoft tenant. Any other Microsoft account is turned away.
//
// DEV_MODE=true leaves Microsoft out: nobody signs in, and each area acts as a fixed person
// (src/lib/auth/devAccounts.ts).
//
// The session only says who signed in (their email). Who that is (admin, staff or student) is
// worked out from the databases on every request (src/lib/auth/currentUser.ts), so adding someone
// to the admin list takes effect without signing in again.

const providers: Provider[] = [];

if (!isDevMode()) {
  providers.push(
    MicrosoftEntraID({
      clientId: process.env.AUTH_MICROSOFT_ENTRA_ID_ID,
      clientSecret: process.env.AUTH_MICROSOFT_ENTRA_ID_SECRET,
      issuer: `https://login.microsoftonline.com/${process.env.AUTH_MICROSOFT_ENTRA_TENANT_ID}/v2.0`,
      authorization: { params: { prompt: "select_account" } },
    }),
  );
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers,
  trustHost: true,
  pages: { signIn: "/login", error: "/login" },

  // Rolling: the cookie is re-issued on use, so this is 8 hours of inactivity (a school day).
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },

  callbacks: {
    async signIn({ user, account, profile }) {
      if (account?.provider !== "microsoft-entra-id") return false;

      // Only accounts from HSE's own Microsoft tenant
      const tenant = (profile as { tid?: string } | undefined)?.tid;
      if (!tenant || tenant !== process.env.AUTH_MICROSOFT_ENTRA_TENANT_ID) return "/login?error=domain";

      // Entra puts the school address in email or preferred_username depending on the account
      const email = normalizeEmail(
        user.email || (profile as { preferred_username?: string } | undefined)?.preferred_username,
      );
      if (!isSchoolEmail(email)) return "/login?error=domain";
      user.email = email;
      return true;
    },

    async jwt({ token, user }) {
      if (user) {
        token.email = normalizeEmail(user.email);
        if (user.name) token.name = user.name;
      }
      return token;
    },

    async session({ session, token }) {
      session.user.email = typeof token.email === "string" ? token.email : "";
      return session;
    },
  },
});
