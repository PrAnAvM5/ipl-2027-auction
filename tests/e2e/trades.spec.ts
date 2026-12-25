import { expect, type Page, test } from "@playwright/test";
import { authEnabled, serviceRest } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

const id: Record<string, number> = {};
const pid: Record<string, string> = {};
/** RR has Kohli and Abhishek and no money, GT has Patidar, LSG has Rohit. */
async function squads() {
  const db = serviceRest()!;
  for (const p of await db.get("players", "name=in.(Virat Kohli,Rajat Patidar,Abhishek Sharma,Rohit Sharma)&select=id,name")) id[p.name] = p.id;
  for (const p of await db.get("participants", "game_id=eq.1&select=id,franchise_code")) pid[p.franchise_code] = p.id;
  const csk = await ApiTeam.signIn("CSK");
  await csk.rpc("admin_load_results", { p_rows: [
    { player_id: id["Virat Kohli"], team: "RR", price_lakh: 6000 }, { player_id: id["Abhishek Sharma"], team: "RR", price_lakh: 6000 },
    { player_id: id["Rajat Patidar"], team: "GT", price_lakh: 1400 }, { player_id: id["Rohit Sharma"], team: "LSG", price_lakh: 900 },
  ] });
}
const trades = async (p: Page) => { await p.goto("/g/1#trades"); await expect(p.getByRole("heading", { name: "Trades", exact: true })).toBeVisible(); };

test("two players for one plus money: offered, seen by nobody else, accepted, everywhere at once, then reversed", async ({ browser }) => {
  test.slow();
  await squads();
  const rr = await openRoom(browser, "RR");
  const gt = await openRoom(browser, "GT");
  const kkr = await openRoom(browser, "KKR");
  const errors = watchErrors(rr);

  await rr.getByRole("navigation", { name: "Game" }).getByRole("link", { name: "More" }).click();
  await rr.getByRole("link", { name: /^Trades/ }).click();
  await rr.getByRole("button", { name: "New trade" }).click();
  await rr.getByLabel("Trade with").selectOption(pid.GT);
  await expect(rr.getByText("RR has no money left, so only players.")).toBeVisible();
  await rr.getByLabel("Add a player you give").selectOption({ label: "Virat Kohli" });
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr.locator("p[role=alert]")).toContainText("at least one player from each team");
  await rr.getByLabel("Add a player you give").selectOption({ label: "Abhishek Sharma" });
  await rr.getByLabel("Add a player from GT").selectOption({ label: "Rajat Patidar" });
  await rr.getByLabel(/^Money too/).fill("500");
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr.locator("p[role=alert]")).toContainText("GT has only ₹106 Cr left.");
  await rr.getByLabel(/^Money too/).fill("2.5");
  await expect(rr.getByText(/^You give .+ and get/)).toHaveText("You give Abhishek Sharma + Virat Kohli and get Rajat Patidar + ₹2.5 Cr.");
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr.getByRole("region", { name: "Your offers" })).toContainText("Waiting for GT");

  // GT is told on whatever page they are, without reloading. KKR isn't.
  await gt.getByRole("link", { name: /RR offers you a trade/ }).click({ timeout: 5000 });
  await trades(kkr);
  await expect(kkr.getByRole("region", { name: "Agreed trades" })).toContainText("No trades yet.");
  await gt.getByRole("region", { name: "Offers for you" }).getByRole("button", { name: "Accept" }).click();
  await gt.getByRole("button", { name: "Tap again to accept" }).click();
  await expect(gt.getByRole("region", { name: "Agreed trades" })).toContainText("₹2.5 Cr");
  await expect(gt.getByText(/offers you a trade/)).toHaveCount(0);

  for (const p of [rr, kkr]) {
    const done = p.getByRole("region", { name: "Agreed trades" });
    await expect(done).toContainText("Virat Kohli", { timeout: 5000 });
    await expect(done).toContainText(/Agreed on \w{3} \d+ \w{3} \d{4}, \d+:\d\d/);
    await expect(p.getByRole("button", { name: "Reverse this trade" })).toHaveCount(0);
  }
  await kkr.getByRole("link", { name: "Squad", exact: true }).click();
  const teams = kkr.getByRole("region", { name: "Teams" });
  await expect(teams.getByRole("button", { name: /^GT/ })).toContainText("2/25");
  await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("₹2.5");

  const admin = await openRoom(browser, "SRH");
  await trades(admin);
  await admin.getByRole("button", { name: "Reverse this trade" }).click();
  await admin.getByRole("button", { name: "Yes, reverse it" }).click();
  await expect(admin.getByText(/^Reversed by an admin on/)).toBeVisible();
  await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("2/25", { timeout: 5000 });
  await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("₹0");
  expect(errors).toEqual([]);
});

test("one player offered to two teams: the first yes wins; an offer can be ignored or taken back", async ({ browser }) => {
  await squads();
  const api = await ApiTeam.signIn("RR");
  const offer = (to: string, give: string, get: string) => api.rpc("trade_offer", { p_to: pid[to], p_give: [id[give]], p_get: [id[get]] });
  await offer("GT", "Virat Kohli", "Rajat Patidar");
  await offer("LSG", "Virat Kohli", "Rohit Sharma");
  await offer("LSG", "Abhishek Sharma", "Rohit Sharma");
  const lsg = await openRoom(browser, "LSG");
  await lsg.getByRole("link", { name: /You have 2 trade offers/ }).click();
  const gt = await openRoom(browser, "GT");
  await trades(gt);
  await gt.getByRole("button", { name: "Accept" }).click();
  await gt.getByRole("button", { name: "Tap again to accept" }).click();
  await expect(gt.getByRole("status").filter({ hasText: "is agreed" })).toBeVisible();

  const forLsg = lsg.getByRole("region", { name: "Offers for you" });
  await expect(forLsg.getByRole("article")).toHaveCount(1, { timeout: 5000 }); // Kohli is gone
  await forLsg.getByRole("button", { name: "Ignore" }).click();
  await expect(lsg.getByText("Offer ignored. Nothing changed.")).toBeVisible();
  await expect(forLsg).toHaveCount(0);

  await offer("LSG", "Abhishek Sharma", "Rohit Sharma");
  const rr = await openRoom(browser, "RR");
  await trades(rr);
  await rr.getByRole("button", { name: "Take it back" }).click();
  await expect(rr.getByText("You took the offer back.")).toBeVisible();
  await rr.getByText(/^Your closed offers/).click();
  await expect(rr.getByText("LSG ignored this.")).toBeVisible();
});
