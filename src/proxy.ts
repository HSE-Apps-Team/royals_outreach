import { NextResponse } from "next/server";
import type { NextFetchEvent, NextRequest } from "next/server";
import { auth } from "@/auth";
import { DEV_ROLE_COOKIE, DEV_ROLE_HEADER, devAreaForPath, isDevRole } from "@/lib/auth/devAccounts";
import { isDevMode } from "@/lib/auth/domains";
import { GATE_COOKIE, gatePassword, gateToken } from "@/lib/siteGate";

// 1. Pre-launch site gate (SITE_PASSWORD): every page needs the password first.
// 2. Coarse sign-in check: the app's areas need a session, otherwise back to the sign-in page.
//    This only checks "signed in at all". Which areas and clubs someone may use is the RBAC, still
//    to come, and has to be checked in each page and server action too, since Server Functions
//    can be called without going through a page.
// Dev mode (DEV_MODE=true) skips the sign-in check: who you are comes from the path instead
// (src/lib/auth/devAccounts.ts), which is passed on in a request header.

const APP_AREAS = ["/staff", "/admin", "/student", "/club"];

const signInCheck = auth((request) => {
  const { pathname, search } = request.nextUrl;
  const inAppArea = APP_AREAS.some((area) => pathname === area || pathname.startsWith(`${area}/`));
  if (inAppArea && !request.auth?.user) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
});

// Dev mode: the role comes from the area, and club panels act as the last area visited
function devPassThrough(request: NextRequest) {
  const area = devAreaForPath(request.nextUrl.pathname);
  const last = request.cookies.get(DEV_ROLE_COOKIE)?.value;
  const role = area === "club" ? (isDevRole(last) ? last : "admin") : area;

  const headers = new Headers(request.headers);
  headers.delete(DEV_ROLE_HEADER);
  if (role) headers.set(DEV_ROLE_HEADER, role);
  const response = NextResponse.next({ request: { headers } });
  if (area && area !== "club" && area !== last) response.cookies.set(DEV_ROLE_COOKIE, area, { path: "/", sameSite: "lax" });
  return response;
}

export async function proxy(request: NextRequest, event: NextFetchEvent) {
  const password = gatePassword();
  if (password) {
    const { pathname, search } = request.nextUrl;
    const unlocked = request.cookies.get(GATE_COOKIE)?.value === (await gateToken(password));
    if (!unlocked && pathname !== "/unlock") {
      const url = new URL("/unlock", request.url);
      url.searchParams.set("next", pathname + search);
      return NextResponse.redirect(url);
    }
  }

  const response = isDevMode() ? devPassThrough(request) : ((await signInCheck(request, event as never)) ?? NextResponse.next());
  if (password) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = {
  // Everything except Next.js build assets, the icons and progress rings (shown in emails), the
  // coordinator page (opened from email and protected by its signed link), the Verify page (public,
  // so colleges and employers can check a portfolio while the site gate is on), the cron routes
  // (CRON_SECRET) and the Auth.js endpoints (the Microsoft callback comes from a redirect, and the
  // browser that started sign-in already passed the gate).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|coordinator|verify|api/cron|api/email|api/auth).*)"],
};
