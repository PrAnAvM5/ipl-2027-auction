// The real staging site in a real browser, slowed down like an old phone on weak mobile data, while the bots bid.
// Staging only, by hand (Actions > Stress test).
import { createServerClient } from "@supabase/ssr";
import { chromium, devices } from "@playwright/test";
import { type Bot, check, finish, key, type Lot, psql, rand, say, show, signIn, sleep, stat, step, url } from "./bots.ts";

const site = process.env.APP_URL;
if (!site) throw new Error("APP_URL is needed");
const games = JSON.parse(psql("-f", "scripts/stress/setup.sql").split("\n").at(-1)!) as { stress: number };
const G = games.stress;
const PHONES = [
  { name: "New phone, wifi", cpu: 1, delay: 0, down: -1, up: -1 },
  { name: "Cheap phone, 4G", cpu: 4, delay: 60, down: 9_000, up: 3_000 },
  { name: "Cheap phone, weak 4G", cpu: 4, delay: 150, down: 1_600, up: 750 },
  { name: "Old phone, 3G", cpu: 6, delay: 300, down: 400, up: 400 },
];
/** The cookies the site itself would set for this bot. */
async function cookies(b: Bot) {
  const jar = new Map<string, string>();
  const c = createServerClient(url!, key!, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach((x) => jar.set(x.name, x.value)) } });
  const { error } = await c.auth.setSession({ access_token: b.token, refresh_token: "not-needed-for-an-hour" });
  if (error) throw error;
  return [...jar].map(([name, value]) => ({ name, value, url: site! }));
}
const browser = await chromium.launch();
try {
  const bots = await signIn([G]), host = bots[0], me = bots[1];
  await host.must(G, "admin_open_room", { p_room: "marquee" });
  const jar = await cookies(me), full = new Map(psql("-c", "select code, name from franchises").split("\n").map((r) => r.split("|") as [string, string]));
  say("# The real site on slow phones"); say();
  say("From the US, so every trip to the database in Mumbai takes about 0.25 s longer than from India. The browser slows down pages, not the live connection itself."); say();
  say("| Phone | First opening: screen, live | Downloaded | Opening again | A bid of someone else on the screen: typical, slowest 5%, worst | Own tap to own bid | Longest freeze | Back after 15 s without signal |"); say("|---|---|---|---|---|---|---|---|");
  for (const p of PHONES) {
    const ctx = await browser.newContext({ ...devices["Pixel 7"] });
    await ctx.addCookies(jar);
    const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
    const wrong: string[] = []; page.on("pageerror", (e) => wrong.push(e.message));
    await cdp.send("Network.enable"); await cdp.send("Performance.enable");
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: p.cpu });
    const net = (offline: boolean) => cdp.send("Network.emulateNetworkConditions", { offline, latency: p.delay, downloadThroughput: p.down < 0 ? -1 : (p.down * 1000) / 8, uploadThroughput: p.up < 0 ? -1 : (p.up * 1000) / 8 });
    await net(false);
    let bytes = 0; cdp.on("Network.loadingFinished", (e) => (bytes += e.encodedDataLength));
    let lot: Lot = await host.must(G, "host_start_lot");
    const open = async () => {
      const t = performance.now(); await page.goto(`${site}/g/${G}`, { waitUntil: "commit", timeout: 90_000 });
      await page.getByTestId("price").waitFor({ timeout: 90_000 }); const seen = performance.now() - t;
      await page.getByText("Live", { exact: true }).first().waitFor({ timeout: 90_000 }); return [seen, performance.now() - t];
    };
    const first = await open(), size = bytes; await sleep(1500);
    const again = await open(); await sleep(1500);
    await page.evaluate(() => {
      const w = window as unknown as { seen: [string, number][]; longest: number }; w.seen = []; w.longest = 0;
      new MutationObserver(() => { const t = document.querySelector('[data-testid="price"]')?.textContent ?? ""; if (w.seen.at(-1)?.[0] !== t) w.seen.push([t, Date.now()]); }).observe(document.body, { subtree: true, childList: true, characterData: true });
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.longest = Math.max(w.longest, e.duration)))).observe({ type: "longtask" });
    });
    const price = (n: number) => (n / 100).toFixed(2).replace(/0$/, "").replace(/\.0$/, "");
    const waits: number[] = []; let lost = 0;
    for (let i = 0; i < 12; i++) { // a price roughly every second and a half, always by others
      const by = bots[2 + (i % 2)], next = step(lot), t = Date.now();
      const r = await by.rpc(G, "place_bid", { p_lot_id: lot.id, p_amount_lakh: next });
      if (r.error) { console.log(r.error.message); break; }
      lot = r.data; await sleep(1200 + rand(400));
      const at = await page.evaluate(([from, text]) => (window as unknown as { seen: [string, number][] }).seen.find(([x, w]) => w >= Number(from) && x.replace(/[^0-9.]/g, "").replace(/\.?0+$/, "") === String(text).replace(/\.?0+$/, ""))?.[1], [t, price(next)] as const);
      if (at) waits.push(at - t); else lost++;
    }
    const t = performance.now(); await page.getByTestId("quick-bid").click({ timeout: 10_000 });
    const mine = await page.getByTestId("leader").filter({ hasText: full.get(me.code)! }).waitFor({ timeout: 15_000 }).then(() => Math.round(performance.now() - t), () => 0);
    const longest = await page.evaluate(() => Math.round((window as unknown as { longest: number }).longest));
    // Signal gone for 15 seconds (the live connection too), one more bid meanwhile, then back.
    lot = (await host.must(G, "room_state")).lot;
    await ctx.setOffline(true); await net(true); await sleep(5000);
    const away = await bots[4].rpc(G, "place_bid", { p_lot_id: lot.id, p_amount_lakh: step(lot) }); await sleep(10_000);
    await ctx.setOffline(false); await net(false);
    const t2 = performance.now();
    const back = away.error ? 0 : await page.waitForFunction((name) => document.querySelector('[data-testid="leader"]')?.textContent?.includes(name), full.get(bots[4].code)!, { timeout: 30_000, polling: 50 }).then(() => Math.round(performance.now() - t2), () => 0);
    say(`| ${p.name} | ${first.map((x) => (x / 1000).toFixed(1) + " s").join(", ")} | ${Math.round(size / 1024)} KB | ${(again[1] / 1000).toFixed(1)} s | ${show(waits).replaceAll(" | ", ", ")}${lost ? ` (${lost} not seen)` : ""} | ${mine || "over 15 s"}${mine ? " ms" : ""} | ${longest} ms | ${away.error ? `not measured (${away.error.message})` : back ? `${(back / 1000).toFixed(1)} s` : "over 30 s"} |`);
    if (wrong.length) { check(false, `${p.name}: no errors in the page (${wrong[0]})`); }
    const h = (await host.rpc(G, "host_hammer")).data as Lot | null; if (h?.status === "rtm_offer") await bots.find((b) => b.id[G] === h.rtm_holder_id)!.must(G, "rtm_respond", { p_use: false });
    await ctx.close();
  }
  say();
  // An evening long: does the page get heavier? 400 prices in a row on one open page.
  const ctx = await browser.newContext({ ...devices["Pixel 7"] }); await ctx.addCookies(jar);
  const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
  await page.goto(`${site}/g/${G}`); await page.getByTestId("price").or(page.getByRole("heading", { name: "Waiting for the host" })).first().waitFor();
  const heap = async () => { await cdp.send("HeapProfiler.collectGarbage"); return Math.round((await cdp.send("Runtime.getHeapUsage")).usedSize / 1048576); };
  await sleep(3000); const before = await heap(), ms: number[] = [];
  for (let i = 0, n = 0; i < 15; i++) {
    let lot: Lot = await host.must(G, "host_start_lot");
    for (let k = 0; k < 20; k++) { const r = await bots[2 + (n++ % 8)].rpc(G, "place_bid", { p_lot_id: lot.id, p_amount_lakh: step(lot) }); if (r.error) break; ms.push(r.ms); lot = r.data; }
    lot = await host.must(G, "host_hammer"); if (lot.status === "rtm_offer") await bots.find((b) => b.id[G] === lot.rtm_holder_id)!.must(G, "rtm_respond", { p_use: false });
  }
  await sleep(2000);
  say(`One page left open during ${ms.length} bids and 15 sales: memory ${before} MB before, ${await heap()} MB after (${stat(ms).mid} ms a bid).`); say();
  await ctx.close();
} finally {
  await browser.close();
  psql("-f", "scripts/stress/cleanup.sql");
}
finish();
