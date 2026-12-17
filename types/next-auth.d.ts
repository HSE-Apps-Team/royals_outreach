import type { DefaultSession } from "next-auth";

// Everyone signs in with Microsoft, so the session only needs the (normalized) school email.
declare module "next-auth" {
  interface Session {
    user: {
      email: string;
    } & DefaultSession["user"];
  }
}

export {};
