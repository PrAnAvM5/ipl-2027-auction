import { expect, type Locator, type Page, test } from "@playwright/test";
import { authEnabled, serviceRest } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { openRoom } from "./support/room";

// Two kinds of "is anyone ever stuck?": every moment of an auction has a button for whoever has to act, and people who
// tap at random never break a page or lock the game.
test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

const PAGES = ["auction", "squad", "players", "leaderboard", "matches", "trades", "more"];
function watch(page: Page, wrong: string[], who: string) {
  page.on("pageerror", (e) => wrong.push(`${who}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|WebSocket|realtime/i.test(m.text()) && wrong.push(`${who}: ${m.text()}`));
}
/** Nothing may stick out of a phone's screen. */
const tooWide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("at every moment there is a button for whoever has to act, and every page opens", async ({ browser }) => {
  test.setTimeout(300_000);
  const db = serviceRest()!, wrong: string[] = [];
  const [host, rr, gt] = await Promise.all(["CSK", "RR", "GT"].map((t) => ApiTeam.signIn(t)));
  await db.patch("auction_state", "game_id=eq.1", { open_room: null, default_timer_seconds: 60 });
  const [admin, buyer, holder] = await Promise.all(["CSK", "RR", "GT"].map((t) => openRoom(browser, t)));
  const everyone = [[admin, "admin"], [buyer, "buyer"], [holder, "holder"]] as const;
  everyone.forEach(([p, who]) => watch(p, wrong, who));
  const [mine] = await db.get("players", "ipl_team=eq.GT&is_capped=eq.true&is_marquee=eq.false&select=id,name&order=id&limit=1");

  const button = (p: Page, name: string | RegExp): Locator => p.getByRole("button", { name }).first();
  const see = async (moment: string, ...buttons: Locator[]) => {
    await Promise.all(everyone.map(([p]) => p.goto("/g/1#auction")));
    for (const b of buttons) await expect(b, moment).toBeEnabled({ timeout: 10_000 });
    for (const [p, who] of everyone) for (const at of PAGES) {
      await p.evaluate((h) => { location.hash = h; }, at);
      await expect(p.getByRole("heading").first(), `${moment}, ${who}, ${at}`).toBeVisible();
      expect(await tooWide(p), `${moment}, ${who}, ${at}: too wide`).toBeLessThanOrEqual(0);
    }
    await Promise.all(everyone.map(([p]) => p.goto("/g/1#auction")));
  };

  await see("before the auction", button(admin, "Start with the marquee set"), button(admin, /Go straight to Set 1/), buyer.getByLabel("Add a retained player to RR"));
  await host.rpc("admin_open_room", { p_room: "main" });
  await db.patch("participants", "game_id=eq.1&franchise_code=eq.GT", { rtm_cards: 3 });
  await see("open, nobody up", button(admin, /^Start /));
  const [lot] = await db.get("lots", `player_id=eq.${mine.id}&status=eq.queued&select=id,base_lakh`);
  await host.rpc("host_start_lot", { p_lot_id: lot.id });
  await see("up", button(admin, "Pause"), button(admin, "Unsold"), buyer.getByTestId("quick-bid"));
  await host.rpc("host_pause");
  await see("paused", button(admin, "Resume"), button(admin, "Auction options"));
  await host.rpc("host_resume");
  await rr.bid(lot.id, lot.base_lakh);
  await host.rpc("host_hammer");
  const freeze = () => db.patch("lots", `id=eq.${lot.id}`, { deadline: new Date(Date.now() + 600_000).toISOString() }); // time to look around
  await freeze();
  await see("RTM offered", button(holder, "Take him back"), button(holder, "Let him go"), button(admin, "Pause"));
  await host.rpc("host_pause");
  await see("RTM paused", button(admin, "Resume"), button(admin, "Cancel RTM"), button(admin, "Back to bidding"), button(admin, "Auction options"));
  await host.rpc("host_resume");
  await gt.rpc("rtm_respond", { p_use: true });
  await freeze();
  await see("RTM claimed", button(buyer, "Raise"), button(buyer, /^Keep/));
  await rr.rpc("rtm_raise", { p_amount_lakh: null });
  await freeze();
  await see("RTM to decide", button(holder, /^Match/));
  await gt.rpc("rtm_decide", { p_match: true });
  await see("sold", button(admin, /^Start /));
  await host.rpc("admin_open_room", { p_room: null });
  await see("stopped for now", button(admin, "Finish the auction"), button(admin, "Continue the main sets"));
  await host.rpc("admin_finish_auction");
  await buyer.goto("/g/1#trades");
  await see("finished");
  await buyer.goto("/g/1#trades");
  await expect(buyer.getByRole("link", { name: "New trade" })).toBeVisible();
  // Opened again by mistake, and closed again.
  await admin.goto("/g/1#auction");
  await button(admin, "Open the main sets").click();
  await button(admin, /Tap again/).click();
  await see("opened again", button(admin, /^Start /));
  await button(admin, /^Start /).click();
  await see("opened again and somebody up", button(admin, "Pause"));
  await button(admin, "Pause").click();
  await button(admin, "Auction options").click();
  // The options come below the auction, and opening them brings them on screen.
  const panel = admin.getByRole("region", { name: "Auction options" });
  await expect(panel.getByRole("heading")).toBeInViewport();
  expect((await panel.boundingBox())!.y).toBeGreaterThan((await admin.getByTestId("lot").boundingBox())!.y);
  await button(admin, "Finish the auction").click();
  await button(admin, /Tap again/).click();
  await buyer.goto("/g/1#trades");
  await expect(buyer.getByRole("link", { name: "New trade" })).toBeVisible({ timeout: 10_000 });
  expect(wrong).toEqual([]);
});

test("a player who kept his page open through a clear can bid, and an admin can call off an RTM or go back to bidding", async ({ browser }) => {
  test.setTimeout(120_000);
  const db = serviceRest()!;
  const [host] = await Promise.all(["CSK"].map((t) => ApiTeam.signIn(t)));
  await db.patch("auction_state", "game_id=eq.1", { open_room: null, default_timer_seconds: 60 });
  const [mine] = await db.get("players", "ipl_team=eq.GT&is_capped=eq.true&is_marquee=eq.false&select=id,name&order=id&limit=1");
  const start = async () => {
    await host.rpc("admin_open_room", { p_room: "main" });
    await db.patch("participants", "game_id=eq.1&franchise_code=eq.GT", { rtm_cards: 3 });
    const [lot] = await db.get("lots", `player_id=eq.${mine.id}&status=eq.queued&select=id,base_lakh`);
    await host.rpc("host_start_lot", { p_lot_id: lot.id });
  };
  const [admin, friend] = await Promise.all(["CSK", "KKR"].map((t) => openRoom(browser, t)));
  // A tap in the first moment after the price changed doesn't count, so people never bid an amount they had not seen.
  const bid = async (p = friend) => { const b = p.getByTestId("quick-bid"); await expect(b).toBeVisible(); await p.waitForTimeout(500); await b.click(); };
  const twice = async (name: string) => { await admin.getByRole("button", { name, exact: true }).click(); await admin.getByRole("button", { name: "Confirm" }).click(); };
  await start();
  await expect(friend.getByTestId("player")).toHaveText(mine.name);
  await bid();
  await expect(friend.getByTestId("bid-reason")).toContainText("You have the highest bid");
  await twice("Sold");
  await expect(friend.getByTestId("rtm-wait")).toContainText("Bidding is over. GT can use RTM");
  // Called off: he is sold for the last bid.
  await twice("Cancel RTM");
  await expect(friend.getByTestId("lot")).toHaveAttribute("data-status", "sold");
  await expect(friend.getByTestId("sold")).toContainText("Kolkata Knight Riders");
  // Everything is cleared while the friend's page stays open, and he can bid again at once.
  await host.rpc("admin_clear_auction", { p_word: "YES" });
  await start();
  await expect(friend.getByTestId("lot")).toHaveAttribute("data-status", "live");
  await bid(admin);
  await expect(friend.getByTestId("leader")).toContainText("Chennai Super Kings");
  await twice("Sold");
  await expect(friend.getByTestId("rtm-wait")).toBeVisible();
  await twice("Back to bidding");
  await admin.getByRole("button", { name: "Resume" }).click();
  await bid();
  await expect(friend.getByTestId("bid-reason")).toContainText("You have the highest bid");
});

for (const seed of (process.env.TAP_SEEDS ?? "1").split(",").map(Number)) test(`random taps by an admin and two players, round ${seed}`, async ({ browser }) => {
  test.setTimeout(420_000);
  let r = seed * 104729;
  const rand = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const wrong: string[] = [], did: string[] = [];
  const db = serviceRest()!;
  await db.patch("auction_state", "game_id=eq.1", { open_room: null, default_timer_seconds: 10 });
  await db.patch("participants", "game_id=eq.1", { rtm_cards: 6 });
  const people = [["CSK", await openRoom(browser, "CSK")], ["RR", await openRoom(browser, "RR")], ["GT", await openRoom(browser, "GT")]] as const;
  people.forEach(([who, p]) => watch(p, wrong, who));
  // Taps that leave the game or empty it are for other tests.
  const never = /delete|leave|sign out|clear|save squads|take |disqualify|yes$|stop playing|invite|rate|review/i;
  for (let i = 0; i < Number(process.env.TAPS ?? 90); i++) {
    const [who, page] = people[rand(5) < 3 ? 0 : 1 + rand(2)];
    if (rand(12) === 0) { const at = PAGES[rand(PAGES.length)]; did.push(`${who} #${at}`); await page.goto(`/g/1#${at}`); }
    else {
      if (rand(3) === 0 && !new URL(page.url()).hash.includes("auction")) await page.goto("/g/1#auction");
      const box = page.getByRole("dialog").last();
      const all = await ((await box.count()) ? box : page.locator("main")).locator("button:visible:enabled, summary:visible").all();
      const names = await Promise.all(all.map((b) => b.innerText({ timeout: 1000 }).catch(() => "")));
      const can = all.map((b, k) => [b, names[k].replace(/\s+/g, " ").trim()] as const).filter(([, n]) => !never.test(n));
      if (!can.length) { await page.goto("/g/1#auction"); continue; }
      const [b, name] = can[rand(can.length)];
      did.push(`${who} "${name.slice(0, 50)}"`);
      await b.click({ timeout: 1500 }).catch(() => did.push("  (gone)"));
    }
    if (page.url().match(/\/g\/1(#|$|\/)/) === null) await page.goto("/g/1#auction");
    expect(await tooWide(page), `too wide after:\n${did.slice(-6).join("\n")}`).toBeLessThanOrEqual(0);
    expect(wrong, did.slice(-10).join("\n")).toEqual([]);
  }
  // However they left it, the admin finds a way to the trades with buttons alone.
  const [, admin] = people[0];
  for (let i = 0; i < 12; i++) {
    const { phase, open_room } = await (await ApiTeam.signIn("RR")).rpc("room_state");
    if (phase === "season") break;
    await admin.goto("/g/1#auction");
    await admin.reload(); // closes whatever sheet was left open
    await expect(admin.getByTestId("connection")).toHaveText("Live", { timeout: 20_000 });
    const next = async (name: string | RegExp) => { const b = admin.getByRole("button", { name }).first(); if (!(await b.isVisible().catch(() => false)) || !(await b.isEnabled())) return false; await b.click({ timeout: 2000 }).catch(() => null); return true; };
    await admin.waitForTimeout(800);
    if (phase === "setup" && !open_room) { await next(/^(Start with|Continue|Start Set)/); continue; }
    const options = admin.getByRole("button", { name: "Auction options" }); if (await options.isVisible().catch(() => false)) await options.click();
    if (await next("Finish the auction")) { await next(/Tap again/); await admin.waitForTimeout(800); }
    if ((await (await ApiTeam.signIn("RR")).rpc("room_state")).phase === "setup") { // nobody had been up yet
      await next(/^(Start with|Start Set)/); await admin.waitForTimeout(500); await next(/^Start /); await admin.waitForTimeout(500); await next("Unsold"); await next("Confirm");
    }
  }
  const { phase, squads } = await (await ApiTeam.signIn("RR")).rpc("room_state");
  const bought = squads.some((s: { squad_count: number }) => s.squad_count > 0);
  expect(phase, `the admin is stuck after:\n${did.slice(-25).join("\n")}`).toBe(bought ? "season" : phase);
  expect(wrong).toEqual([]);
});
