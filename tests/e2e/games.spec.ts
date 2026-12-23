import { type Browser, expect, type Page, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

const newPhone = async (browser: Browser) => (await browser.newContext()).newPage();
const inBar = (p: Page, name: string | RegExp) => p.getByRole("navigation", { name: "Game" }).getByRole("link", { name });
async function twice(p: Page, name: string | RegExp) {
  await p.getByRole("button", { name }).click();
  await p.getByRole("button", { name: "Tap again to confirm" }).click();
}

test("Game 2 from empty to its first friend: teams, invite link, sign in, ask, let in", async ({ browser }) => {
  const admin = await newPhone(browser);
  const errors = watchErrors(admin);
  await signInAs(admin, "CSK");
  const games = admin.getByRole("region", { name: "Your games" });
  await expect(games.getByRole("listitem")).toHaveCount(2);
  await expect(games).toContainText("Empty, no teams yet");
  await games.getByRole("link", { name: /Game 2/ }).click();
  await expect(admin.getByText("You run this game")).toBeVisible();
  await expect(admin.getByText("Nothing has been auctioned yet.")).toBeVisible();
  await admin.getByRole("link", { name: "Set up the auctions" }).click();
  for (const t of ["Gujarat Titans", "Rajasthan Royals"]) {
    await admin.getByLabel("Team to add").selectOption({ label: t });
    await admin.getByRole("button", { name: "Add team" }).click();
  }
  await expect(admin.getByRole("heading", { name: "Teams (2)" })).toBeVisible();
  await admin.getByRole("button", { name: "Make an invite link" }).click();
  await expect(admin.getByLabel("Invite link", { exact: true }).and(admin.locator("input"))).toHaveValue(/\/join\/[0-9a-f]{32}$/);
  const link = await admin.locator("input[aria-label='Invite link']").inputValue();

  // The friend opens the link signed out, signs in, and is brought back to it.
  const friend = await newPhone(browser);
  await friend.goto(link);
  await expect(friend).toHaveURL(/\/login$/);
  await friend.getByRole("form", { name: "Test teams" }).getByRole("button", { name: "KKR", exact: true }).click();
  await expect(friend.getByRole("heading", { name: "Join Game 2" })).toBeVisible();
  await friend.getByRole("button", { name: "Ask to join" }).click();
  await expect(friend.getByRole("alert").filter({ hasText: "Type your name" })).toBeVisible();
  await friend.getByLabel("Your name").fill("Arjun");
  await friend.getByLabel("Your team").selectOption({ label: "Gujarat Titans" });
  await friend.getByRole("button", { name: "Ask to join" }).click();
  await expect(friend.getByRole("heading", { name: "You asked to join Game 2" })).toBeVisible();
  await friend.goto("/g/2"); // not yet
  await expect(friend.getByText("You asked to join Game 2 as GT.")).toBeVisible();

  await admin.goto("/");
  await admin.getByRole("link", { name: "1 person wants to join" }).click();
  await admin.getByRole("button", { name: "Let Arjun in" }).click();
  await expect(admin.getByRole("status")).toHaveText("Arjun now has GT.");
  await friend.goto("/");
  await friend.getByRole("link", { name: /Game 2/ }).click();
  await expect(friend.getByText("Gujarat Titans")).toBeVisible();
  await friend.goto(link); // a member just goes to the game
  await expect(friend).toHaveURL(/\/g\/2$/);
  expect(errors).toEqual([]);
});

test("a marquee auction with RTM on three phones, then the main room, then the recap", async ({ browser }) => {
  test.slow();
  const db = serviceRest()!;
  // Game 2: KKR's account plays as GT, RR's as RCB. CSK runs it without a team.
  const users = Object.fromEntries((await db.get("participants", "game_id=eq.1&select=franchise_code,user_id")).map((p: { franchise_code: string; user_id: string }) => [p.franchise_code, p.user_id]));
  const csk = await ApiTeam.signIn("CSK");
  const [pant] = await db.get("players", "name=eq.Rishabh Pant&select=ipl_team");
  for (const code of [pant.ipl_team, "RCB"]) await csk.rpc("admin_add_team", { p_code: code }, 2);
  await db.patch("participants", `game_id=eq.2&franchise_code=eq.${pant.ipl_team}`, { user_id: users.KKR });
  await db.patch("participants", "game_id=eq.2&franchise_code=eq.RCB", { user_id: users.RR });

  const host = await newPhone(browser);
  await signInAs(host, "CSK");
  await host.goto("/g/2/admin");
  await host.getByLabel("Team for retentions").selectOption({ label: pant.ipl_team });
  await twice(host, /retains nobody, 6 RTM/);
  await expect(host.getByRole("status")).toHaveText(`Saved for ${pant.ipl_team}.`);
  const marquee = host.getByRole("group", { name: "Marquee auction" });
  await marquee.getByLabel("Marquee players").fill("1. Rishabh Pant\n2. Nobody Atall");
  await expect(marquee).toContainText("isn’t in the IPL 2027 list");
  await marquee.getByLabel("Marquee players").fill("1. Rishabh Pant");
  await marquee.getByRole("button", { name: "Use these 1 players" }).click();
  const main = host.getByRole("group", { name: "Main auction" });
  await main.getByRole("button", { name: "Make the sets" }).click();
  await expect(main).toContainText("248 of 248 players still to come");
  await marquee.getByRole("button", { name: "Open room" }).click();
  await expect(marquee).toContainText("Open");

  const old = await openRoom(browser, "KKR", undefined, 2); // Pant's IPL team, holds the RTM
  const buyer = await openRoom(browser, "RR", undefined, 2);
  await host.goto("/g/2");
  await expect(old.getByRole("heading", { name: "Marquee auction" })).toBeVisible();
  await host.getByRole("button", { name: "Start Rishabh Pant" }).click();
  await expect(buyer.getByTestId("quick-bid")).toBeVisible();
  await buyer.waitForTimeout(400);
  await buyer.getByTestId("quick-bid").click();
  await expect(old.getByTestId("leader")).toHaveText("Royal Challengers Bengaluru");
  await host.getByRole("button", { name: "Sold" }).click();
  await host.getByRole("button", { name: "Confirm" }).click();

  await expect(buyer.getByTestId("rtm-wait")).toContainText(`${pant.ipl_team} can use RTM`);
  await old.getByRole("button", { name: "Use RTM" }).click();
  await expect(old.getByTestId("rtm-wait")).toContainText("RCB may raise the price once");
  const final = buyer.getByLabel("Your final price in crore");
  await final.fill("1");
  await buyer.getByRole("button", { name: "Raise" }).click();
  await expect(buyer.locator("p[role=alert]")).toContainText("Type more than ₹2 Cr");
  await final.fill("7.5");
  await buyer.getByRole("button", { name: "Raise" }).click();
  await old.getByRole("button", { name: "Match ₹7.5 Cr" }).click();
  for (const p of [old, buyer, host]) await expect(p.getByTestId("sold")).toContainText(/Sold to/);
  await expect(old.getByTestId("squad")).toHaveText(/^Your squad: 1 of 25/);

  // Same people, other game: nothing happened there.
  await old.goto("/g/1");
  await expect(old.getByRole("heading", { name: "Main auction" })).toBeVisible();
  await expect(old.getByTestId("squad")).toHaveText(/^Your squad: 0 of 25/);

  await host.goto("/g/2/admin");
  await host.getByRole("group", { name: "Main auction" }).getByRole("button", { name: "Open room" }).click();
  await expect(buyer.getByRole("heading", { name: "Main auction" })).toBeVisible();
  await host.getByRole("group", { name: "Main auction" }).getByRole("button", { name: "Close room" }).click();
  const recap = buyer.getByRole("region", { name: "Auction" });
  await expect(recap).toContainText("Closed for now, 248 left", { timeout: 20_000 });
  await expect(recap.getByRole("listitem").filter({ hasText: "Rishabh Pant" }).first()).toContainText("₹7.5 Cr");
  await twice(host, "Start the season");
  await expect(host.getByRole("status")).toHaveText("The season has started.");
});

test("the two chats are separate, per game", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "RR"), openRoom(browser, "GT")]);
  await inBar(a, "More").click();
  await a.getByRole("button", { name: "Main chat" }).click();
  const chat = a.getByRole("dialog", { name: "Main chat" });
  await chat.getByLabel("Message", { exact: true }).fill("see you all on Saturday");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(inBar(b, "More, 1 new messages")).toBeVisible({ timeout: 3000 });
  await b.getByRole("button", { name: "Auction chat", exact: true }).click(); // not here
  await expect(b.getByRole("dialog", { name: "Auction chat" })).toContainText("Messages disappear after 6 hours");
  await expect(b.getByRole("log")).not.toContainText("Saturday");
  await b.getByRole("button", { name: "Close" }).click();
  await inBar(b, /^More/).click();
  await b.getByRole("button", { name: "Main chat, 1 new" }).click();
  await expect(b.getByRole("log")).toContainText("see you all on Saturday");
});

test("the rulebook opens, and an admin can change it", async ({ browser }) => {
  const page = await openRoom(browser, "SRH");
  await inBar(page, "More").click();
  await page.getByRole("link", { name: /^Rulebook/ }).click();
  const book = page.getByRole("region", { name: "Rulebook" });
  await expect(book.getByRole("heading", { name: "Kill Switch" })).toBeVisible();
  const [{ rulebook }] = await serviceRest()!.get("games", "id=eq.1&select=rulebook");
  try {
    await page.goto("/g/1/admin#rulebook");
    await page.getByLabel("Rulebook text").fill("## Only rule\n- Be nice");
    await page.getByRole("button", { name: "Save the rulebook" }).click();
    await expect(page.getByRole("status")).toHaveText("Rulebook saved.");
    await page.goto("/g/1#rulebook");
    await expect(book.getByRole("listitem")).toHaveText("Be nice");
  } finally {
    await serviceRest()!.patch("games", "id=eq.1", { rulebook });
  }
});

test("no page of a game is wider than a phone", async ({ browser }) => {
  const page = await openRoom(browser, "CSK");
  for (const path of ["/", "/g/1#leaderboard", "/g/1#matches", "/g/1#auction", "/g/1#squad", "/g/1#more", "/g/1#rulebook", "/g/1/admin", "/g/2/admin"]) {
    await page.goto(path);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
