// Scheduled health check (see .github/workflows/monitor.yml).
// Exits 1 with a readable summary when something is wrong.
import { request } from "node:https";
import { evaluate, WARM_CALLS, type HealthReport } from "./evaluate.ts";

const { SUPABASE_URL, SUPABASE_ANON_KEY, APP_URL } = process.env;

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await fn();
  return [value, Math.round(performance.now() - start)];
}

function preflight(url: string, origin: string): Promise<{ status: number; allowed: string }> {
  return new Promise((resolve, reject) => {
    const headers = { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "apikey,authorization,content-type,x-game" };
    const req = request(url, { method: "OPTIONS", headers, timeout: 10_000 }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0, allowed: String(res.headers["access-control-allow-headers"] ?? "").toLowerCase() });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

/** With only the site's address, ask the site itself: its health page makes a round trip to the database. */
async function viaApp(url: string): Promise<number> {
  const problems: string[] = [];
  try {
    const call = async () => {
      const res = await fetch(new URL("/api/health", url), { signal: AbortSignal.timeout(15_000) });
      return (await res.json()) as { db: string; dbMs?: number; health?: HealthReport; error?: string };
    };
    await call(); // the first one may have to wake the site up
    const answers = [];
    for (let i = 0; i < WARM_CALLS; i++) answers.push(await call());
    const last = answers.at(-1)!;
    if (last.db !== "ok" || !last.health) problems.push(`The site can't reach its database: ${last.db} ${last.error ?? ""}`);
    else {
      const ms = Math.min(...answers.map((a) => a.dbMs ?? Infinity));
      console.log(`Site and database OK, best ${ms} ms:`, JSON.stringify(last.health));
      problems.push(...evaluate(last.health, ms, Date.now()));
    }
  } catch (e) {
    problems.push(`Site unreachable: ${(e as Error).message}`);
  }
  if (problems.length) console.log("PROBLEMS:\n- " + problems.join("\n- "));
  return problems.length ? 1 : 0;
}

async function main(): Promise<number> {
  if (APP_URL && !SUPABASE_ANON_KEY) return viaApp(APP_URL);
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.log("Monitor not configured for this environment yet (SUPABASE_URL / SUPABASE_ANON_KEY missing). Skipping.");
    return 0;
  }
  const problems: string[] = [];

  try {
    const call = () =>
      fetch(`${SUPABASE_URL}/rest/v1/rpc/health_check`, {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(10_000),
      });
    // Browsers ask first whether they may send the header that names the game. A "no" would break every page.
    // Sent with node:https because fetch() keeps these headers to itself.
    const ask = await preflight(`${SUPABASE_URL}/rest/v1/rpc/room_state`, new URL(APP_URL || "https://example.com").origin);
    if (ask.status < 300 && (ask.allowed.includes("*") || ask.allowed.includes("x-game"))) console.log("Browsers may send the game header.");
    else problems.push(`Browsers may not send the x-game header (HTTP ${ask.status}, allowed: "${ask.allowed}").`);

    // The first call pays for DNS + TLS from the CI runner's region; players
    // keep a warm connection, so judge the fastest of the warm calls.
    const [first, coldMs] = await timed(call);
    if (!first.ok) {
      problems.push(`health_check returned HTTP ${first.status}: ${await first.text()}`);
    } else {
      await first.json();
      const warm: number[] = [];
      let report: HealthReport | undefined;
      for (let i = 0; i < WARM_CALLS; i++) {
        const [res, ms] = await timed(call);
        report = (await res.json()) as HealthReport;
        warm.push(ms);
      }
      const ms = Math.min(...warm);
      console.log(`Database OK: cold ${coldMs} ms, best ${ms} ms (${warm.join(", ")}):`, JSON.stringify(report));
      problems.push(...evaluate(report!, ms, Date.now()));
    }
  } catch (e) {
    problems.push(`Database unreachable: ${(e as Error).message}`);
  }

  if (APP_URL) {
    try {
      const [res, ms] = await timed(() => fetch(APP_URL, { signal: AbortSignal.timeout(10_000) }));
      if (!res.ok) problems.push(`Web app returned HTTP ${res.status}.`);
      else console.log(`Web app OK in ${ms} ms`);
    } catch (e) {
      problems.push(`Web app unreachable: ${(e as Error).message}`);
    }
  }

  if (problems.length) {
    console.log("PROBLEMS:\n- " + problems.join("\n- "));
    return 1;
  }
  return 0;
}

process.exit(await main());
