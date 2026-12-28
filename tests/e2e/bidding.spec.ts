import { type Page, expect, test } from "@playwright/test";
import { authEnabled, serviceRest } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { PROFILES, throttle } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");

let csk: ApiTeam;
let kkr: ApiTeam;
let gt: ApiTeam;
test.beforeAll(async () => {
  [csk, kkr, gt] = await Promise.all(["CSK", "KKR", "GT"].map((c) => ApiTeam.signIn(c)));
});
test.beforeEach(async () => {
  await resetLeague();
  await csk.rpc("admin_build_sets", { p_set_size: 26, p_seed: "e2e" });
});

const host = (page: Page) => page.getByRole("region", { name: "Host controls" });
const quick = (page: Page) => page.getByTestId("quick-bid");
/** Taps the big bid button the way a person does: after having had time to read the amount. */
async function tapBid(page: Page, label: string | RegExp = /./) {
  await expect(quick(page)).toContainText(label);
  await page.waitForTimeout(400); // the button ignores taps right after the price moves
  await quick(page).click();
}
const leader = (page: Page) => page.getByTestId("leader");
const reason = (page: Page) => page.getByTestId("bid-reason");
const cr = (lakh: number) => `₹${(lakh / 100).toFixed(2).replace(/\.?0+$/, "")} Cr`;

/** Starts one particular kind of player, so tests don't depend on the shuffle. */
async function startPlayer(where: string) {
  const db = serviceRest()!;
  const [p] = await db.get("players", `${where}&is_marquee=eq.false&select=id&limit=1`);
  const [l] = await db.get("lots", `player_id=eq.${p.id}&select=id,base_lakh`);
  await csk.rpc("host_start_lot", { p_lot_id: l.id });
  return l as { id: number; base_lakh: number };
}

test("a whole sale from the screen: host starts, two teams bid, host sells", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "CSK"), openRoom(browser, "KKR")]);
  await host(a).getByRole("button", { name: /^Start / }).click();
  await tapBid(b, "Open the bidding");
  await expect(reason(b)).toContainText("You have the highest bid");
  await tapBid(a, /Raise \+/);
  await expect(leader(b)).toHaveText("Chennai Super Kings");
  await expect(reason(a)).toContainText("You have the highest bid");

  await host(a).getByRole("button", { name: "Sold" }).click();
  await expect(a.getByTestId("lot")).toHaveAttribute("data-status", "live"); // one tap is not enough
  await host(a).getByRole("button", { name: "Confirm" }).click();
  for (const p of [a, b]) await expect(p.getByTestId("sold")).toContainText("Chennai Super Kings");
  await expect(a.getByTestId("squad")).toHaveText(/^Your squad: 1 of 25/);
  await expect(quick(b)).toHaveCount(0);
  await expect(host(a).getByRole("button", { name: /^Start / })).toBeVisible();
});

test("two phones tapping at the same moment: one bid counts, both see the same leader", async ({ browser }) => {
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false");
  const [a, b] = await Promise.all([openRoom(browser, "RR"), openRoom(browser, "RCB")]);
  await expect(quick(a)).toBeVisible();
  await expect(quick(b)).toBeVisible();
  await a.waitForTimeout(400);
  await Promise.all([quick(a).click(), quick(b).click()]);
  await expect(leader(a)).toContainText(/Rajasthan Royals|Royal Challengers/);
  const names = await Promise.all([a, b].map(async (p) => (await leader(p).textContent())!.replace(" (you)", "")));
  expect(names[0]).toBe(names[1]);
  await expect(a.getByTestId("price")).toHaveText(cr(lot.base_lakh));
  const bids = await serviceRest()!.get("bids", `lot_id=eq.${lot.id}&select=id`);
  expect(bids).toHaveLength(1);
});

test("a tap in the instant the price changes is not counted", async ({ browser }) => {
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false");
  const page = await openRoom(browser, "RR");
  await expect(quick(page)).toBeVisible();
  // Tap from inside the page the moment the amount changes, faster than any person could react.
  await page.evaluate(() => {
    const b = document.querySelector<HTMLButtonElement>('[data-testid="quick-bid"]')!;
    new MutationObserver((_, o) => (o.disconnect(), setTimeout(() => b.click(), 50))).observe(b, { childList: true, characterData: true, subtree: true });
  });
  await kkr.bid(lot.id, 600);
  await expect(page.locator("p[role=alert]")).toHaveText("The price just changed. Tap again to bid.");
  await expect(leader(page)).toHaveText("Kolkata Knight Riders");
  expect(await serviceRest()!.get("bids", `lot_id=eq.${lot.id}&select=id`)).toHaveLength(1);
});

test("after someone else bids first, the button works again without waiting for the whole room", async ({ browser }) => {
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false"); // base 2 Cr
  const page = await openRoom(browser, "RR");
  await expect(quick(page)).toContainText("₹2 Cr");
  // Reading the whole room takes far too long, and the first bid arrives after KKR's.
  await page.route("**/rest/v1/rpc/room_state*", async (r) => (await new Promise((done) => setTimeout(done, 7000)), r.continue().catch(() => {})));
  await page.route("**/rest/v1/rpc/place_bid*", async (r) => (await kkr.bid(lot.id, 300), r.continue()), { times: 1 });
  await page.waitForTimeout(400);
  await quick(page).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Someone bid first. Check the new price.");
  await expect(quick(page)).toBeEnabled({ timeout: 1000 });
  await tapBid(page, "₹3.25 Cr");
  await expect(reason(page)).toContainText("You have the highest bid at ₹3.25 Cr", { timeout: 3000 });
});

test("a double tap bids once", async ({ browser }) => {
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false");
  const page = await openRoom(browser, "RR");
  await expect(quick(page)).toBeVisible();
  await page.waitForTimeout(400);
  await quick(page).dblclick();
  await expect(reason(page)).toContainText("You have the highest bid");
  expect(await serviceRest()!.get("bids", `lot_id=eq.${lot.id}&select=id`)).toHaveLength(1);
});

test("the button steps up 0.1, 0.25, then 0.5 Cr as the price climbs", async ({ browser }) => {
  const lot = await startPlayer("is_capped=eq.false"); // base 0.3 Cr
  const page = await openRoom(browser, "RR");
  await expect(quick(page)).toContainText("₹0.3 Cr");
  await kkr.bid(lot.id, 30);
  await expect(quick(page)).toHaveText("Raise +0.1 Cr₹0.4 Cr");
  await gt.bid(lot.id, 100);
  await expect(quick(page)).toHaveText("Raise +0.25 Cr₹1.25 Cr");
  await kkr.bid(lot.id, 400);
  await expect(quick(page)).toHaveText("Raise +0.5 Cr₹4.5 Cr");
  await tapBid(page);
  await expect(page.getByTestId("price")).toHaveText("₹4.5 Cr");
});

test("a typed bid: too low is explained, a normal one works, a huge jump asks first", async ({ browser }) => {
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false"); // base 2 Cr
  const page = await openRoom(browser, "RR");
  await page.getByRole("button", { name: "Own amount" }).click();
  const box = page.getByLabel("Your bid in crore");
  const alert = page.locator("p[role=alert]");
  await box.fill("1.5");
  await page.getByRole("button", { name: "Bid", exact: true }).click();
  await expect(alert).toHaveText("The lowest bid now is ₹2 Cr.");
  await box.fill("3.25");
  await page.getByRole("button", { name: "Bid", exact: true }).click();
  await expect(leader(page)).toContainText("Rajasthan Royals");
  await expect(page.getByTestId("price")).toHaveText("₹3.25 Cr");

  await kkr.bid(lot.id, 600); // the box is still open
  await box.fill("65"); // meant 6.5
  await page.getByRole("button", { name: "Bid", exact: true }).click();
  await expect(page.getByRole("button", { name: "Confirm ₹65 Cr" })).toBeVisible();
  await box.fill("6.5");
  await page.getByRole("button", { name: "Bid", exact: true }).click();
  await expect(page.getByTestId("price")).toHaveText("₹6.5 Cr");
});

test("no bid button for overseas players once a team has 8, but Indian players are fine", async ({ browser }) => {
  const db = serviceRest()!;
  const overseas = await db.get("players", "is_overseas=eq.true&is_marquee=eq.false&select=id&order=id.desc&limit=8");
  await csk.rpc("admin_load_squads", { p: { teams: { RR: { players: overseas.map((p: { id: number }) => ({ player_id: p.id, price_lakh: 0, via: "marquee" })) } } } });
  await startPlayer("is_overseas=eq.true&order=id");
  const page = await openRoom(browser, "RR");
  await expect(reason(page)).toContainText("Overseas full (8/8)");
  await expect(quick(page)).toHaveCount(0);
  await csk.rpc("host_hammer");
  await startPlayer("is_overseas=eq.false&order=id");
  await expect(quick(page)).toBeVisible();
});

test("no bid button when the price passes the purse", async ({ browser }) => {
  const db = serviceRest()!;
  const [dc] = await db.get("participants", "game_id=eq.1&franchise_code=eq.RR&select=id");
  await db.patch("participants", `id=eq.${dc.id}`, { purse_lakh: 500 }); // 5 Cr left
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false");
  const page = await openRoom(browser, "RR");
  await gt.bid(lot.id, 450);
  await expect(quick(page)).toContainText("₹5 Cr"); // its last 5 Cr is allowed
  await kkr.bid(lot.id, 500);
  await expect(reason(page)).toHaveText("Not enough purse: the next bid is ₹5.5 Cr and you have ₹5 Cr.");
});

test("host controls: only admins see them; pause, timer, resume and undo work", async ({ browser }) => {
  const [mi, dc] = await Promise.all([openRoom(browser, "SRH"), openRoom(browser, "RR")]); // SRH is the second admin
  await expect(host(dc)).toHaveCount(0);
  await host(mi).getByRole("button", { name: /^Start / }).click();
  await tapBid(dc);
  await expect(leader(mi)).toHaveText("Rajasthan Royals");

  await host(mi).getByRole("button", { name: "Pause" }).click();
  await expect(dc.getByText("paused", { exact: true })).toBeVisible();
  await host(mi).getByLabel("Timer").selectOption("60");
  await expect(dc.getByTestId("seconds")).toHaveText("60");

  await host(mi).getByRole("button", { name: "Undo bid" }).click();
  await host(mi).getByRole("button", { name: "Confirm" }).click();
  await expect(leader(dc)).toHaveText("Opens at the base price");
  await expect(reason(dc)).toHaveText("Paused by the host.");
  await host(mi).getByRole("button", { name: "Resume" }).click();
  await expect(quick(dc)).toContainText("Open the bidding");
});

test("undoing a sale gives the money and the squad spot back", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "CSK"), openRoom(browser, "KKR")]);
  const lot = await startPlayer("is_capped=eq.true&is_overseas=eq.false");
  await kkr.bid(lot.id, 700);
  await csk.rpc("host_hammer");
  await expect(b.getByTestId("purse")).toHaveText("₹113 Cr left");
  await host(a).getByRole("button", { name: "Undo sale" }).click();
  await host(a).getByRole("button", { name: "Confirm" }).click();
  await expect(b.getByTestId("purse")).toHaveText("₹120 Cr left");
  await expect(b.getByTestId("squad")).toHaveText("Your squad: 0 of 25, 0 overseas");
  await expect(b.getByTestId("lot")).toHaveAttribute("data-status", "paused");
});

test("bidding works on a weak 3G phone", async ({ browser }) => {
  test.slow();
  await csk.rpc("host_set_timer", { p_seconds: 60 });
  await startPlayer("is_capped=eq.true&is_overseas=eq.false");
  const page = await openRoom(browser, "RR", (p) => throttle(p, PROFILES.bad3g));
  await tapBid(page);
  await expect(reason(page)).toContainText("You have the highest bid", { timeout: 4000 });
});

test("the mute choice is remembered", async ({ browser }) => {
  const page = await openRoom(browser, "RR");
  const mute = page.getByRole("button", { name: "Mute sounds" });
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await mute.click();
  await page.reload();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
});
