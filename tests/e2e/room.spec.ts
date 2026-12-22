import { type Browser, type Page, type WebSocketRoute, expect, test } from "@playwright/test";
import { authEnabled, signInAs } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { PROFILES, throttle, watchErrors } from "./support/network";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");

let host: ApiTeam;
let kkr: ApiTeam;
let gt: ApiTeam;

test.beforeAll(async () => {
  [host, kkr, gt] = await Promise.all(["CSK", "KKR", "GT"].map((c) => ApiTeam.signIn(c)));
});
test.beforeEach(async () => {
  await resetLeague();
  await host.rpc("admin_build_sets", { p_set_size: 26, p_seed: "e2e" });
});

/** Opens the room for a team on its own phone and waits until live updates are flowing. */
async function openRoom(browser: Browser, team: string, prepare?: (page: Page) => Promise<unknown>) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await prepare?.(page);
  await signInAs(page, team);
  await expect(page.getByTestId("connection")).toHaveText("Live", { timeout: 20_000 });
  return page;
}
const price = (page: Page) => page.getByTestId("price");
const leader = (page: Page) => page.getByTestId("leader");

test("before the first lot, players see who is up next", async ({ browser }) => {
  const page = await openRoom(browser, "DC");
  const errors = watchErrors(page);
  await expect(page.getByRole("heading", { name: "Waiting for the host" })).toBeVisible();
  await expect(page.getByLabel("Up next").getByRole("listitem")).toHaveCount(2);
  await expect(page.getByTestId("squad")).toHaveText("Your squad: 0 of 25, 0 overseas");
  await expect(page.getByTestId("purse")).toHaveText("₹120 Cr left");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("a started lot and each bid appear on every phone within a second, without refreshing", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "DC"), openRoom(browser, "KKR")]);
  const lot = await host.rpc("host_start_lot");
  for (const p of [a, b]) await expect(p.getByTestId("lot")).toHaveAttribute("data-status", "live");
  await expect(a.getByTestId("player")).toHaveText((await b.getByTestId("player").textContent())!);

  await gt.bid(lot.id, lot.base_lakh + 500);
  await Promise.all([a, b].map((p) => expect(leader(p)).toHaveText("Gujarat Titans", { timeout: 1000 })));
  await kkr.bid(lot.id, lot.base_lakh + 1000);
  await Promise.all([a, b].map((p) => expect(leader(p)).toContainText("Kolkata Knight Riders", { timeout: 1000 })));
  await expect(leader(b)).toContainText("(you)");
  expect(await price(a).textContent()).toBe(await price(b).textContent());
  await expect(a.getByLabel("Earlier bids").getByRole("listitem")).toHaveCount(1);
});

test("the countdown matches on two phones even when one phone's clock is 7 minutes wrong", async ({ browser }) => {
  const wrongClock = (page: Page) =>
    page.addInitScript(() => {
      const real = Date.now.bind(Date);
      Date.now = () => real() + 7 * 60_000;
    });
  const [a, b] = await Promise.all([openRoom(browser, "DC"), openRoom(browser, "KKR", wrongClock)]);
  await host.rpc("host_start_lot");
  for (const p of [a, b]) await expect(p.getByTestId("seconds")).toHaveText(/^\d+$/);
  await a.waitForTimeout(2000);
  const [x, y] = await Promise.all([a, b].map(async (p) => Number(await p.getByTestId("seconds").textContent())));
  expect(x).toBeGreaterThan(20);
  expect(Math.abs(x - y)).toBeLessThanOrEqual(1);
});

test("when time runs out the lot is sold on its own, and everyone sees it", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "DC"), openRoom(browser, "KKR")]);
  const lot = await host.rpc("host_start_lot");
  await host.rpc("host_set_timer", { p_seconds: 10 });
  await kkr.bid(lot.id, lot.base_lakh);
  for (const p of [a, b]) {
    await expect(p.getByTestId("sold")).toContainText("Kolkata Knight Riders", { timeout: 15_000 });
  }
  await expect(b.getByTestId("sold")).toContainText("(you)");
  await expect(b.getByTestId("squad")).toHaveText(/^Your squad: 1 of 25/);
  await expect(b.getByTestId("purse")).not.toHaveText("₹120 Cr left");
});

test("a lot nobody bids on ends as unsold", async ({ browser }) => {
  const page = await openRoom(browser, "DC");
  await host.rpc("host_start_lot");
  await host.rpc("host_hammer");
  await expect(page.getByTestId("lot")).toHaveAttribute("data-status", "unsold");
  await expect(page.getByText("Unsold", { exact: true })).toBeVisible();
});

test("pausing freezes the countdown; undo takes the last bid back", async ({ browser }) => {
  const page = await openRoom(browser, "DC");
  const lot = await host.rpc("host_start_lot");
  await kkr.bid(lot.id, lot.base_lakh);
  await gt.bid(lot.id, lot.base_lakh + 500);
  await expect(leader(page)).toHaveText("Gujarat Titans");
  await host.rpc("host_pause");
  await expect(page.getByText("paused", { exact: true })).toBeVisible();
  await expect(page.getByTestId("seconds")).toHaveText(/^\d+$/);
  const before = await page.getByTestId("seconds").textContent();
  await page.waitForTimeout(2500);
  expect(await page.getByTestId("seconds").textContent()).toBe(before);

  await host.rpc("admin_undo_last"); // takes back GT's bid; pausing isn't a step that needs undoing
  await expect(leader(page)).toHaveText("Kolkata Knight Riders");
});

test("a phone that loses its live connection catches up by itself", async ({ browser }) => {
  // The test sits between the phone and the live server, so it can cut the line.
  let blocked = false;
  const open = new Set<WebSocketRoute>();
  const page = await openRoom(browser, "DC", (p) =>
    p.routeWebSocket(/realtime/, (ws) => {
      if (blocked) return void ws.close();
      ws.connectToServer();
      open.add(ws);
    }),
  );
  const lot = await host.rpc("host_start_lot");
  await expect(page.getByTestId("lot")).toHaveAttribute("data-status", "live");

  blocked = true;
  for (const ws of open) await ws.close();
  await expect(page.getByTestId("connection")).toHaveText("Reconnecting…", { timeout: 10_000 });
  await kkr.bid(lot.id, lot.base_lakh);
  // Still shown while the live line is down, because the phone asks for changes itself.
  await expect(leader(page)).toHaveText("Kolkata Knight Riders", { timeout: 6000 });

  blocked = false;
  await expect(page.getByTestId("connection")).toHaveText("Live", { timeout: 25_000 });
  await gt.bid(lot.id, lot.base_lakh + 500);
  await expect(leader(page)).toHaveText("Gujarat Titans", { timeout: 1500 });
});

test("bids still arrive in about two seconds on a weak 3G phone", async ({ browser }) => {
  test.slow();
  const page = await openRoom(browser, "DC", (p) => throttle(p, PROFILES.bad3g));
  const lot = await host.rpc("host_start_lot");
  await expect(page.getByTestId("lot")).toHaveAttribute("data-status", "live", { timeout: 4000 });
  await kkr.bid(lot.id, lot.base_lakh);
  await expect(leader(page)).toHaveText("Kolkata Knight Riders", { timeout: 2000 });
});
