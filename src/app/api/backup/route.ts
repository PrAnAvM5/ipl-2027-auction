import { createRemoteJWKSet } from "jose";
import { NextResponse } from "next/server";
import { type Lock, seal } from "@/lib/backup/crypto";
import { supabasePublicConfig } from "@/lib/env";
import { GITHUB_KEYS, isOurJob } from "@/lib/github-job";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const keys = createRemoteJWKSet(new URL(GITHUB_KEYS));

/** Everything in the league, already locked for the owner. For the nightly job, and for the owner's own button. */
export async function POST(request: Request) {
  const cfg = supabasePublicConfig();
  const key = process.env.BACKUP_KEY;
  if (!cfg || !key) return new NextResponse(null, { status: 404 });
  if (!(await isOurJob("backup", request.headers.get("authorization"), new URL(request.url).origin, keys))) {
    const { error } = await (await supabaseServer()).rpc("backup_status"); // refuses everyone but the owner
    if (error) return new NextResponse(null, { status: 401 });
  }
  const res = await fetch(`${cfg.url}/rest/v1/rpc/backup_export`, {
    method: "POST",
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: key }),
    cache: "no-store",
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) return NextResponse.json({ error: "database" }, { status: 502 });
  const out = (await res.json()) as { lock: Lock; data: { made_at: string } } | null;
  if (!out) return NextResponse.json({ error: "not_set_up" }, { status: 409 });
  return NextResponse.json(await seal(out.lock, JSON.stringify(out.data), out.data.made_at));
}
