import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/game";
import { supabaseServer } from "@/lib/supabase/server";

/** Google sends the player back here with a one-time code, which becomes their session. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const to = NextResponse.redirect(new URL(safeNext(request.cookies.get("next")?.value), request.url));
      to.cookies.delete("next");
      return to;
    }
  }
  return NextResponse.redirect(new URL("/login?error=auth", request.url));
}
