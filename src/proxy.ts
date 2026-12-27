import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "@/lib/csp";
import { supabasePublicConfig } from "@/lib/env";
import { safeNext } from "@/lib/game";

/** Pages that need a signed-in player. Everything else (login, health, auth callbacks) is open. */
const PROTECTED = ["/g", "/join", "/settings"];

/**
 * Runs before each page: refreshes the Supabase session cookie so a player stays signed in
 * through a long auction night, and sends signed-out visitors of protected pages to /login.
 */
export async function proxy(request: NextRequest) {
  const cfg = supabasePublicConfig();
  const csp = contentSecurityPolicy(crypto.randomUUID().replaceAll("-", ""), cfg?.url, request.nextUrl.protocol === "https:");
  request.headers.set("Content-Security-Policy", csp); // Next.js reads the nonce from here and puts it on its scripts
  const pass = () => {
    const r = NextResponse.next({ request });
    r.headers.set("Content-Security-Policy", csp);
    return r;
  };
  let response = pass();
  if (!cfg) return response;

  const supabase = createServerClient(cfg.url, cfg.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = pass();
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  // Checks the signature here and renews an old session; doesn't ask the sign-in service every time.
  const { data } = await supabase.auth.getClaims();

  const path = request.nextUrl.pathname;
  if (!data && PROTECTED.some((p) => path === p || path.startsWith(`${p}/`))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    const toLogin = NextResponse.redirect(url);
    // Someone who opened an invite link comes back to it after signing in.
    const next = safeNext(path);
    if (next !== "/") toLogin.cookies.set("next", next, { maxAge: 1800, httpOnly: true, sameSite: "lax", path: "/" });
    return toLogin;
  }
  return response;
}

export const config = {
  // Skip static files and the health check so they stay fast and never touch auth.
  matcher: ["/((?!_next/static|_next/image|icon.svg|favicon.ico|api/health).*)"],
};
