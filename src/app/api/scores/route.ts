import { createRemoteJWKSet } from "jose";
import { NextResponse } from "next/server";
import { supabasePublicConfig } from "@/lib/env";
import { GITHUB_KEYS, isOurJob } from "@/lib/github-job";

export const dynamic = "force-dynamic";

const keys = createRemoteJWKSet(new URL(GITHUB_KEYS));

/** Passes one call from the Scores job to the database, with the key this deployment was given. */
async function pass(request: Request, fn: string, args: object) {
  const cfg = supabasePublicConfig();
  const key = process.env.SCORES_KEY;
  if (!cfg || !key) return new NextResponse(null, { status: 404 });
  if (!(await isOurJob("scores", request.headers.get("authorization"), new URL(request.url).origin, keys))) return new NextResponse(null, { status: 401 });
  const res = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: cfg.anonKey, Authorization: `Bearer ${cfg.anonKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: key, ...args }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  return new NextResponse(await res.text(), { status: res.ok ? 200 : 502, headers: { "Content-Type": "application/json" } });
}

/** The player list, for matching Cricsheet's names. */
export const GET = (request: Request) => pass(request, "scores_players", {});
/** Scorecards of match night, as provisional points. Never replaces what POST stored. */
export const PUT = async (request: Request) => pass(request, "scores_provisional", { p: await request.json().catch(() => []) });
/** How a run of the job went, so a failure is seen in the app too. */
export const PATCH = async (request: Request) => {
  const r = (await request.json().catch(() => null)) as { source?: string; ok?: boolean; note?: string } | null;
  return pass(request, "scores_run", { p_source: r?.source ?? "", p_ok: !!r?.ok, p_note: String(r?.note ?? "") });
};
/** Every finished match with its points. Repeating it is harmless. */
export const POST = async (request: Request) => pass(request, "scores_import", { p: await request.json().catch(() => []) });
