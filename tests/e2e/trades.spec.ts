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
/** RR has Kohli and Abhishek and ₹10 Cr, GT has Patidar, LSG has Rohit. */
async function squads() {
  const db = serviceRest()!;
  await db.patch("game_settings", "game_id=eq.1", { min_squad: 1 }); // tiny squads here; resetLeague puts 18 back
  for (const p of await db.get("players", "name=in.(Virat Kohli,Rajat Patidar,Abhishek Sharma,Rohit Sharma)&select=id,name")) id[p.name] = p.id;
  for (const p of await db.get("participants", "game_id=eq.1&select=id,franchise_code")) pid[p.franchise_code] = p.id;
  const csk = await ApiTeam.signIn("CSK");
  await csk.rpc("admin_load_results", { p_rows: [
    { player_id: id["Virat Kohli"], team: "RR", price_lakh: 5000 }, { player_id: id["Abhishek Sharma"], team: "RR", price_lakh: 6000 },
    { player_id: id["Rajat Patidar"], team: "GT", price_lakh: 1400 }, { player_id: id["Rohit Sharma"], team: "LSG", price_lakh: 900 },
  ] });
}
const trades = async (p: Page) => { await p.goto("/g/1#trades"); await expect(p.getByRole("region", { name: "Trades", exact: true })).toBeVisible(); };

/** Opens the album behind an empty place, taps a sticker and goes back to the form. */
const choose = async (p: Page, place: string, name: string) => {
  await p.getByRole("button", { name: place, exact: true }).click();
  await p.getByRole("dialog").getByRole("button", { name, exact: true }).click();
  await p.getByRole("dialog").getByRole("button", { name: /^Done/ }).click();
};

test("two players for one plus money: offered, seen by nobody else, accepted, everywhere at once, then reversed", async ({ browser }) => {
  test.slow();
  await squads();
  const rr = await openRoom(browser, "RR");
  const gt = await openRoom(browser, "GT");
  const kkr = await openRoom(browser, "KKR");
  const errors = watchErrors(rr);

  await rr.getByRole("navigation", { name: "Game" }).getByRole("link", { name: "Squad" }).click();
  await rr.getByRole("link", { name: "Trades", exact: true }).click();
  await rr.getByRole("link", { name: "New trade" }).click();
  await rr.getByRole("group", { name: "Trade with" }).getByRole("button", { name: /^GT/ }).click();
  await choose(rr, "Add a player you give", "Virat Kohli");
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr.locator("p[role=alert]")).toContainText("GT gives nothing yet. Add a player or money.");
  await choose(rr, "Add a player you give", "Abhishek Sharma");
  await choose(rr, "Add a player from GT", "Rajat Patidar");
  await rr.getByLabel(/^Extra money, in crore/).last().fill("500");
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr.locator("p[role=alert]")).toContainText("GT would pay ₹596 Cr and has only ₹106 Cr left.");
  await rr.getByLabel(/^Extra money, in crore/).last().fill("2.5");
  await expect(rr.getByText(/^You give .+ and get/)).toHaveText("You give Abhishek Sharma + Virat Kohli and get Rajat Patidar + ₹2.5 Cr.");
  await expect(rr.getByRole("list", { name: "You after this trade" })).toContainText("1 of 25");
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr.getByRole("region", { name: "Your offers" })).toContainText("Waiting for GT");

  // GT is told on whatever page they are, without reloading. KKR isn't.
  await gt.getByRole("link", { name: /RR offers you a trade/ }).click({ timeout: 5000 });
  await trades(kkr);
  await expect(kkr.getByRole("region", { name: "Agreed trades" })).toContainText("No trades yet.");
  await gt.getByRole("region", { name: "Offers for you" }).getByRole("button", { name: "Accept" }).click();
  await gt.getByRole("button", { name: "Tap again to accept" }).click();
  await expect(gt.getByRole("region", { name: "Agreed trades" })).toContainText("₹96 Cr price difference");
  await expect(gt.getByRole("region", { name: "Agreed trades" })).toContainText("₹2.5 Cr extra");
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
  await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("₹108.5");

  const admin = await openRoom(browser, "SRH");
  await trades(admin);
  await admin.getByRole("button", { name: "Reverse this trade" }).click();
  await admin.getByRole("button", { name: "Yes, reverse it" }).click();
  await expect(admin.getByRole("region", { name: "Reversed trades" }).getByText(/^Reversed by an admin on/)).toBeVisible();
  await expect(admin.getByRole("region", { name: "Agreed trades" })).toContainText("No trades yet.");
  await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("2/25", { timeout: 5000 });
  await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("₹10");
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

test("two teams chat in private and go from there to a trade", async ({ browser }) => {
  await squads();
  const [rr, gt, admin] = await Promise.all(["RR", "GT", "CSK"].map((t) => openRoom(browser, t)));
  await rr.getByRole("link", { name: "Squad", exact: true }).click();
  await rr.getByRole("button", { name: /^GT/ }).click();
  await rr.getByRole("button", { name: "Chat with GT" }).click();
  const box = (p: Page) => p.getByLabel("Message", { exact: true });
  await box(rr).fill("Kohli for Patidar?");
  await rr.getByRole("button", { name: "Send" }).click();
  await expect(rr.getByRole("log")).toContainText("Kohli for Patidar?");

  await gt.getByRole("button", { name: "Chats, 1 new" }).click({ timeout: 4000 });
  await expect(gt.getByRole("dialog", { name: /^RR, / }).getByRole("log")).toContainText("Kohli for Patidar?");
  await box(gt).fill("Send it");
  await gt.getByRole("button", { name: "Send" }).click();
  await expect(rr.getByRole("log")).toContainText("Send it", { timeout: 4000 });
  await gt.getByRole("button", { name: "Close" }).click();
  await expect(gt.getByRole("button", { name: "Chats", exact: true })).toBeVisible(); // read
  await expect(admin.getByRole("button", { name: "Chats", exact: true })).toBeVisible();
  await admin.getByRole("button", { name: "Chats", exact: true }).click();
  for (const code of ["RR", "GT"]) {
    await admin.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: code, exact: true }).click();
    await expect(admin.getByText("No messages yet.")).toBeVisible();
  }

  await rr.getByRole("dialog").getByRole("link", { name: "Offer a trade" }).click();
  await expect(rr.getByRole("dialog")).toHaveCount(0);
  await expect(rr.getByRole("button", { name: /^GT/, pressed: true })).toBeVisible();
  await choose(rr, "Add a player you give", "Virat Kohli");
  await choose(rr, "Add a player from GT", "Rajat Patidar");
  await rr.getByRole("button", { name: "Send the offer" }).click();
  await expect(rr).toHaveURL(/#trades$/);
  await expect(rr.getByRole("region", { name: "Your offers" })).toContainText("Waiting for GT");
  await gt.getByRole("button", { name: /^Chats/ }).click();
  await gt.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: /^RR/ }).click();
  await gt.getByRole("link", { name: "See their offer" }).click({ timeout: 5000 });
  await expect(gt.getByRole("region", { name: "Offers for you" })).toContainText("Virat Kohli");
});

test("an injured player is replaced at the same price once an admin agrees", async ({ browser }) => {
  await squads();
  const [rr, kkr, admin] = await Promise.all(["RR", "KKR", "SRH"].map((t) => openRoom(browser, t)));
  await rr.getByRole("link", { name: "Squad", exact: true }).click();
  await rr.getByRole("link", { name: "Replace an injured player" }).click();
  await rr.getByRole("button", { name: "Choose the injured player" }).click();
  await rr.getByRole("dialog").getByRole("button", { name: "Virat Kohli" }).click();
  await rr.getByRole("button", { name: "Choose the new player" }).click();
  await rr.getByLabel("Search a name").fill("patidar");
  await expect(rr.getByText("No player with that name here.")).toBeVisible(); // he has a team
  await rr.getByLabel("Search a name").fill("kishan");
  await rr.getByRole("dialog").getByRole("button", { name: "Ishan Kishan" }).click();
  await expect(rr.getByText("at the same price, ₹50 Cr")).toBeVisible();
  await rr.getByRole("button", { name: "Ask an admin" }).click();
  await expect(rr.getByRole("region", { name: "Injury requests" })).toContainText("Waiting for an admin");

  await admin.getByRole("link", { name: /RR has an injured player to replace/ }).click({ timeout: 5000 });
  await trades(kkr);
  await expect(kkr.getByText("Ishan Kishan")).toHaveCount(0);
  await admin.getByRole("button", { name: "Approve" }).click();
  await admin.getByRole("button", { name: "Tap again to approve" }).click();
  for (const p of [rr, kkr, admin]) await expect(p.getByRole("region", { name: "Injury replacements" })).toContainText(/Approved on \w{3} \d+/, { timeout: 5000 });
  await kkr.getByRole("link", { name: "Teams", exact: true }).click();
  await kkr.getByRole("button", { name: /^RR/ }).click();
  await expect(kkr.getByRole("region", { name: "Teams" })).toContainText("Replacement");

  await admin.getByRole("button", { name: "Reverse this replacement" }).click();
  await admin.getByRole("button", { name: "Yes, reverse it" }).click();
  await expect(admin.getByText(/^Reversed by an admin on/)).toBeVisible();
});

test("match scores can't be sent to the site by anyone but the scores job", async ({ request }) => {
  for (const headers of [{}, { Authorization: "Bearer made-up" }] as Record<string, string>[]) {
    expect((await request.get("/api/scores", { headers })).status()).toBe(401);
    expect((await request.post("/api/scores", { headers, data: [] })).status()).toBe(401);
  }
});

test("a trade of two players settles the price difference, extra money comes on top, and nobody needs 18 players for it", async ({ browser }) => {
  await squads();
  await serviceRest()!.patch("game_settings", "game_id=eq.1", { min_squad: 18 });
  const lsg = await openRoom(browser, "LSG");
  await lsg.goto("/g/1#trades/GT");
  await choose(lsg, "Add a player you give", "Rohit Sharma");
  await choose(lsg, "Add a player from GT", "Rajat Patidar");
  await expect(lsg.getByText("Price difference: LSG pays ₹5 Cr")).toBeVisible();
  await lsg.getByLabel(/^Extra money, in crore/).first().fill("1");
  await expect(lsg.getByText("With the extra money: LSG pays ₹6 Cr in all")).toBeVisible();
  await lsg.getByRole("button", { name: "Send the offer" }).click();
  await expect(lsg.getByRole("region", { name: "Your offers" })).toContainText("₹5 Cr price difference");
  await expect(lsg.getByRole("region", { name: "Your offers" })).toContainText("₹1 Cr extra");
  const [offer] = await serviceRest()!.get("trades", "select=id");
  await (await ApiTeam.signIn("GT")).rpc("trade_answer", { p_id: offer.id, p_accept: true });
  await lsg.goto("/g/1#squad");
  await expect(lsg.getByRole("region", { name: "Teams" }).getByRole("button", { name: /^LSG/ })).toContainText("₹105", { timeout: 5000 }); // 120 - 9 - 6
});

test("money alone buys a player, and a disqualified team's players are free at once", async ({ browser }) => {
  test.slow();
  await squads();
  const lsg = await openRoom(browser, "LSG");
  await trades(lsg);
  await lsg.getByRole("link", { name: "New trade" }).click();
  await lsg.getByRole("group", { name: "Trade with" }).getByRole("button", { name: /^RR/ }).click();
  await lsg.getByLabel(/^Money, in crore/).first().fill("8");
  await choose(lsg, "Add a player from RR", "Virat Kohli");
  await expect(lsg.getByText(/^You give .+ and get/)).toHaveText("You give ₹8 Cr and get Virat Kohli.");
  await lsg.getByRole("button", { name: "Send the offer" }).click();
  await expect(lsg.getByRole("region", { name: "Your offers" })).toContainText("₹8 Cr");
  const [offer] = await serviceRest()!.get("trades", "select=id");
  await (await ApiTeam.signIn("RR")).rpc("trade_answer", { p_id: offer.id, p_accept: true });
  await expect(lsg.getByRole("region", { name: "Agreed trades" })).toContainText("₹8 Cr", { timeout: 5000 });

  const admin = await openRoom(browser, "CSK");
  await admin.goto("/g/1/admin");
  await admin.getByRole("button", { name: "Change GT" }).click();
  await admin.getByRole("button", { name: "Disqualify GT" }).click();
  await admin.getByRole("button", { name: /^Tap again/ }).click();
  await expect(admin.getByText("GT is out. Its players are unsold now.")).toBeVisible();
  await lsg.getByRole("link", { name: "Squad", exact: true }).first().click();
  await expect(lsg.getByRole("region", { name: "Teams" }).getByRole("button", { name: /^GT/ })).toContainText("Out of the game", { timeout: 5000 });
  await lsg.getByRole("link", { name: "Leaderboard" }).click();
  await expect(lsg.getByRole("region", { name: "Leaderboard" }).getByRole("button", { name: /GT/ })).toContainText("Out of the game");
  await admin.getByRole("button", { name: "Bring GT back" }).click();
  await admin.getByRole("button", { name: "Tap again to confirm" }).click();
  await expect(admin.getByText("GT is back with its players.")).toBeVisible();
});
