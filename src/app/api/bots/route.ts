import { NextResponse } from "next/server";
import { REPO } from "@/lib/github-job";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Starts bots on GitHub's machines, or lets a run play on. The database decides who may; the key only opens one job. */
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin && request.headers.get("sec-fetch-site") !== "same-origin") return new NextResponse(null, { status: 403 });
  const body = (await request.json().catch(() => null)) as { setup?: object; run?: number; until?: string } | null;
  if (!body) return new NextResponse(null, { status: 400 });
  const db = await supabaseServer();
  const { error: no } = await db.rpc("bots_view");
  if (no) return NextResponse.json({ error: no.message }, { status: 403 });
  const key = process.env.BOTS_KEY;
  if (!key) return NextResponse.json({ error: "no_key" }, { status: 409 });
  const { data, error } = body.setup ? await db.rpc("bots_start", { p: body.setup }) : await db.rpc("bots_play_on", { p_run: body.run, p_until: body.until });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  const run = body.setup ? (data as number) : body.run;
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/bots.yml/dispatches`, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${key}`, Accept: "application/vnd.github+json", "User-Agent": "ipl-2027-auction" },
    body: JSON.stringify({ ref: "main", inputs: { run: String(run) } }),
  }).catch(() => null);
  if (!r?.ok) {
    const why = r?.status === 401 ? "GitHub doesn’t accept the key. It may have expired." : r?.status === 403 || r?.status === 404 ? "The key may not start jobs in this repository." : "GitHub didn’t answer. Try again in a minute.";
    await db.rpc("bots_note", { p_run: run, p_note: why });
    return NextResponse.json({ error: "github", note: why, run }, { status: 502 });
  }
  return NextResponse.json({ run });
}
