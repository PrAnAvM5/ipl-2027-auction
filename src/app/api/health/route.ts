import { NextResponse } from "next/server";
import { appEnv, supabasePublicConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Liveness of the web app plus a round trip to the database's health_check(). */
export async function GET() {
  const cfg = supabasePublicConfig();
  const body: Record<string, unknown> = { ok: true, env: appEnv(), commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null };
  if (!cfg) return NextResponse.json({ ...body, db: "not_configured" });
  const started = Date.now();
  try {
    const res = await fetch(`${cfg.url}/rest/v1/rpc/health_check`, {
      method: "POST",
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, "Content-Type": "application/json" },
      body: "{}",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return NextResponse.json({ ...body, ok: false, db: `http_${res.status}` }, { status: 503 });
    return NextResponse.json({ ...body, db: "ok", dbMs: Date.now() - started, health: await res.json() });
  } catch (e) {
    // The message says what went wrong (bad URL, timeout, refused) without exposing any key.
    const err = e as Error;
    return NextResponse.json({ ...body, ok: false, db: err.name, error: err.message.slice(0, 200) }, { status: 503 });
  }
}
