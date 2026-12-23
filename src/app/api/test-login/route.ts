import { NextResponse, type NextRequest } from "next/server";
import { appEnv } from "@/lib/env";
import { safeNext } from "@/lib/game";
import { supabaseServer } from "@/lib/supabase/server";
import { testEmail, testLoginEnabled } from "@/lib/test-login";

/** Staging-only: signs the visitor in as one franchise's test account. 404 everywhere else. */
export async function POST(request: NextRequest) {
  const password = process.env.STAGING_TEST_PASSWORD;
  if (!testLoginEnabled(appEnv(), password)) return new NextResponse(null, { status: 404 });

  const form = await request.formData();
  const email = testEmail(String(form.get("team") ?? ""));
  if (!email) return NextResponse.redirect(new URL("/login?error=test", request.url), 303);

  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({ email, password: password! });
  if (error) return NextResponse.redirect(new URL("/login?error=test", request.url), 303);
  const to = NextResponse.redirect(new URL(safeNext(request.cookies.get("next")?.value), request.url), 303);
  to.cookies.delete("next");
  return to;
}
