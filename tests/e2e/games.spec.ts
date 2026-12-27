import { type Browser, expect, type Page, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { resetLeague } from "./support/league";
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

test("Game 2 to its first friend without any setup: invite link, sign in, ask, let in", async ({ browser }) => {
  const admin = await newPhone(browser);
  const errors = watchErrors(admin);
  await signInAs(admin, "CSK");
  const games = admin.getByRole("region", { name: "Your games" });
  await expect(games.getByRole("listitem")).toHaveCount(2);
  await expect(games).toContainText("New, nobody has joined yet");
  await games.getByRole("link", { name: /Game 2/ }).click();
  await expect(admin.getByText("You run this game")).toBeVisible();
  await inBar(admin, "More").click();
  await admin.getByRole("link", { name: /Manage Game 2/ }).click();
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

  // The admin sees it inside the game too, and an open home page catches up when they come back to it.
  const home = await admin.context().newPage();
  await home.goto("/");
  await expect(home.getByRole("link", { name: "1 person wants to join" })).toBeVisible();
  await admin.goto("/g/2");
  await admin.getByRole("link", { name: /Arjun wants to join as GT/ }).click();
  await admin.getByRole("button", { name: "Let Arjun in" }).click();
  await expect(admin.getByRole("status")).toHaveText("Arjun now has GT.");
  await home.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // coming back to the page
  await expect(home.getByRole("link", { name: "1 person wants to join" })).toHaveCount(0);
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
  const [pant] = await db.get("players", "name=eq.Rishabh Pant&select=ipl_team");
  await db.patch("participants", `game_id=eq.2&franchise_code=eq.${pant.ipl_team}`, { user_id: users.KKR });
  await db.patch("participants", "game_id=eq.2&franchise_code=eq.RCB", { user_id: users.RR });

  const host = await newPhone(browser);
  await signInAs(host, "CSK");
  await host.goto("/g/2/admin/settings");
  const list = host.getByLabel("Marquee players");
  await list.fill("Rishabh Pant\nNobody Atall");
  await expect(host.getByText("isn’t in the IPL 2027 list")).toBeVisible();
  await list.fill("Rishabh Pant");
  await host.getByRole("button", { name: "Save the marquee list" }).click();
  await expect(host.getByRole("status")).toHaveText("The marquee list has 1 players.");
  await host.goto("/g/2");
  await host.getByRole("button", { name: "Start with the marquee set" }).click();
  await expect(host.getByRole("heading", { name: "Marquee set" })).toBeVisible();

  const old = await openRoom(browser, "KKR", undefined, 2); // Pant's IPL team, holds the RTM
  const buyer = await openRoom(browser, "RR", undefined, 2);
  await expect(old.getByRole("heading", { name: "Marquee set" })).toBeVisible();
  await host.getByRole("button", { name: "Start Rishabh Pant" }).click();
  await expect(buyer.getByTestId("quick-bid")).toBeVisible();
  await buyer.waitForTimeout(400);
  await buyer.getByTestId("quick-bid").click();
  await expect(old.getByTestId("leader")).toHaveText("Royal Challengers Bengaluru");
  await host.getByRole("button", { name: "Sold" }).click();
  await host.getByRole("button", { name: "Confirm" }).click();

  await expect(buyer.getByTestId("rtm-wait")).toContainText(`${pant.ipl_team} can use RTM`);
  await old.getByRole("button", { name: "Take him back" }).click();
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

  // Pant was the whole marquee set, so the main sets are next.
  await host.getByRole("button", { name: "Start Set 1" }).click();
  await expect(buyer.getByRole("heading", { name: "Main auction" })).toBeVisible();
  await host.getByRole("button", { name: "Auction options" }).click();
  const saved = host.waitForEvent("download");
  await host.getByRole("button", { name: "Save squads to a file" }).click();
  const file = await (await saved).path();

  // Clearing needs the word, and can be taken back.
  await host.getByRole("button", { name: "Clear the auction" }).click();
  const form = host.getByRole("form", { name: "Clear the auction" });
  await form.getByRole("button", { name: "Clear the auction" }).click();
  await expect(host.getByRole("status").filter({ hasText: "Type YES" })).toBeVisible();
  await form.getByLabel("Type YES to confirm").fill("yes");
  await form.getByRole("button", { name: "Clear the auction" }).click();
  await expect(buyer.getByText("Nothing has been auctioned yet.")).toBeVisible();
  await host.goto("/g/2/admin/squads");
  await twice(host, "Undo the last clear");
  await expect(host.getByRole("status")).toHaveText("The earlier squads are back.");
  await host.getByRole("navigation", { name: "Manage" }).getByRole("link", { name: "Teams" }).click();
  await expect(host.getByRole("listitem").filter({ hasText: pant.ipl_team }).first()).toContainText("1 player");

  // The saved file can be loaded again as it is.
  await host.getByRole("navigation", { name: "Manage" }).getByRole("link", { name: "Squads" }).click();
  await host.getByLabel("Squad file").setInputFiles(file);
  await expect(host.getByRole("row", { name: new RegExp(`^${pant.ipl_team}`) })).toContainText("₹112.5");
  await host.getByRole("button", { name: "Save squads", exact: true }).click();
  await host.getByRole("button", { name: "Tap again to save" }).click();
  await expect(host).toHaveURL(/#squad$/);
});

test("retentions from an AI's answer, then changed by hand", async ({ browser }) => {
  const page = await newPhone(browser);
  await signInAs(page, "CSK");
  await page.goto("/g/2/admin/squads");
  const box = page.getByLabel("Squads", { exact: true });
  await box.fill('Here you go:\n```json\n{"teams":{"CSK":{"players":[{"name":"Sanju Samson","type":"retained"},{"name":"Nobody Atall","type":"retained"}]}}}\n```');
  await expect(page.getByRole("region", { name: "Problems" })).toContainText("CSK, Nobody Atall: not in the IPL 2027 list");
  await box.fill('```json\n{"teams":{"CSK":{"players":[{"name":"Sanju Samson","type":"retained"},{"name":"Shivam Dube","type":"retained","price":12.5}]}}}\n```');
  await expect(page.getByRole("row", { name: /^CSK/ })).toContainText("₹89.5");
  await page.getByRole("button", { name: "Save squads", exact: true }).click();
  await page.getByRole("button", { name: "Tap again to save" }).click();
  await expect(page.getByRole("region", { name: "Teams" }).getByRole("button", { name: /^CSK/ })).toContainText("2/25");

  await page.goto("/g/2/admin");
  await page.getByRole("button", { name: "Change CSK" }).click();
  const keep = page.getByRole("group", { name: "CSK retentions" });
  await expect(keep.getByLabel("Price for Shivam Dube in crore")).toHaveValue("12.5");
  await keep.getByRole("button", { name: "Remove Sanju Samson" }).click();
  await keep.getByLabel("Price for Shivam Dube in crore").fill("");
  await keep.getByRole("button", { name: "Save retentions" }).click();
  await expect(page.getByRole("status")).toHaveText("CSK’s retentions are saved.");
  await expect(keep).toContainText("1 retained for ₹18 Cr, 5 RTM cards, for at most 4 capped and 2 uncapped players.");
});

test("in a new game everyone keeps their own players, and its owner can delete it by name", async ({ browser }) => {
  const page = await newPhone(browser);
  await signInAs(page, "CSK");
  await page.goto("/");
  await page.getByRole("button", { name: "Create a game" }).click();
  await page.getByLabel("Name").fill("Practice");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page).toHaveURL(/\/g\/\d+\/admin$/);
  const home = page.url().replace("/admin", "");
  await page.goto(home);
  await page.getByRole("combobox", { name: "Your team" }).selectOption({ label: "Chennai Super Kings" });
  await page.getByRole("button", { name: "Play as this team" }).click();
  const own = page.getByRole("region", { name: "Your retentions" });
  const add = own.getByLabel("Add a retained player to CSK");
  for (const name of ["Sanju Samson", "Shivam Dube"]) await add.first().selectOption(await add.first().locator("option", { hasText: name }).getAttribute("value")); // last season's figures follow the name
  await expect(own.getByRole("textbox")).toHaveCount(0); // the prices are fixed
  await own.getByRole("button", { name: "Save retentions" }).click();
  await expect(own.getByRole("status")).toHaveText("Your retentions are saved.");
  await expect(own).toContainText("2 retained for ₹32 Cr, 4 RTM cards, for at most 3 capped and 2 uncapped players.");

  await page.goto(`${home}/admin/settings`);
  const colours = await page.getByRole("group", { name: "Colour" }).getByRole("button").evaluateAll((all) => all.map((b) => getComputedStyle(b).backgroundColor));
  expect(new Set(colours).size).toBe(5); // each shows its own colour
  await page.getByRole("button", { name: "Delete Practice" }).click();
  const sure = page.getByRole("button", { name: "Delete for good" });
  await page.getByLabel("Type Practice to confirm").fill("Prac");
  await expect(sure).toBeDisabled();
  await page.getByLabel("Type Practice to confirm").fill("practice");
  await sure.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Create a game" })).toBeVisible();
  await expect(page.getByText("Practice")).toHaveCount(0);
  expect(await serviceRest()!.get("games", "name=eq.Practice&select=id")).toEqual([]);
});

test("an admin without a team can chat, and picks a team to bid", async ({ browser }) => {
  const page = await newPhone(browser);
  const errors = watchErrors(page);
  await signInAs(page, "CSK");
  await page.goto("/g/2");
  await page.getByRole("button", { name: "Go straight to Set 1" }).click();
  await page.getByRole("button", { name: /Tap again$/ }).click();
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await page.getByLabel("Message", { exact: true }).fill("starting now");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("log")).toContainText("starting now");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("combobox", { name: "Your team" }).selectOption({ label: "Chennai Super Kings" });
  await page.getByRole("button", { name: "Play as this team" }).click();
  await expect(page.getByRole("region", { name: "Pick your team" })).toHaveCount(0);
  await page.getByRole("button", { name: /^Start / }).click();
  await page.waitForTimeout(500);
  await page.getByTestId("quick-bid").click();
  await expect(page.getByTestId("leader")).toHaveText("Chennai Super Kings (you)");
  expect(errors).toEqual([]);
});

test("the two chats are separate, per game", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "RR"), openRoom(browser, "GT")]);
  await a.getByRole("button", { name: "Chats", exact: true }).click(); // the auction is on, so that chat comes first
  await a.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "Everyone" }).click();
  const chat = a.getByRole("dialog", { name: "Main chat" });
  await chat.getByLabel("Message", { exact: true }).fill("see you all on Saturday");
  await chat.getByRole("button", { name: "Send" }).click();
  await b.getByRole("button", { name: "Chats, 1 new" }).click({ timeout: 3000 }); // opens where the news is
  await expect(b.getByRole("dialog", { name: "Main chat" }).getByRole("log")).toContainText("see you all on Saturday");
  await b.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "Auction" }).click(); // not here
  await expect(b.getByRole("dialog", { name: "Auction chat" })).toContainText("Messages disappear after 6 hours");
  await expect(b.getByRole("log")).not.toContainText("Saturday");
});

test("the rulebook opens, and an admin can change it", async ({ browser }) => {
  const page = await openRoom(browser, "SRH");
  await inBar(page, "More").click();
  await page.getByRole("link", { name: /^Rulebook/ }).click();
  const book = page.getByRole("region", { name: "Rulebook" });
  await expect(book.getByRole("heading", { name: "Kill Switch" })).toBeVisible();
  const [{ rulebook }] = await serviceRest()!.get("games", "id=eq.1&select=rulebook");
  try {
    await page.goto("/g/1/admin/settings");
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
  for (const path of ["/", "/settings", "/g/1#leaderboard", "/g/1#matches", "/g/1#auction", "/g/1#squad", "/g/1#more", "/g/1#rulebook", "/g/1#trades", "/g/1#players", "/privacy", "/g/1/admin", "/g/1/admin/season", "/g/2/admin", "/g/2/admin/squads", "/g/2/admin/settings", "/g/2#auction", "/g/2#squad"]) {
    await page.goto(path);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});

test("leaving needs a yes, and an account can be deleted for good", async ({ browser }) => {
  const db = serviceRest()!;
  const [me] = await db.get("participants", "game_id=eq.1&franchise_code=eq.KKR&select=id,email,display_name");
  const page = await openRoom(browser, "KKR");
  const admin = await newPhone(browser);
  await signInAs(admin, "CSK");
  try {
    await inBar(page, "More").click();
    await page.getByRole("button", { name: "Leave this game" }).click();
    await page.getByRole("button", { name: "Tap again to ask" }).click();
    await expect(page.getByText("You keep KKR until an admin says yes.")).toBeVisible();
    await admin.goto("/");
    await admin.getByRole("link", { name: "1 person wants to leave" }).click();
    await admin.getByRole("button", { name: `Keep ${me.display_name}` }).click();
    await expect(admin.getByRole("status")).toContainText("stays in the game");

    await page.goto("/");
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByText(`Signed in as ${me.email}`)).toBeVisible();
    await page.getByRole("button", { name: "Delete my account" }).click();
    await page.getByRole("button", { name: "Delete for good" }).click();
    await expect(page.getByRole("region", { name: "Delete account" }).getByRole("alert")).toHaveText("Type DELETE to confirm.");
    await page.getByLabel("Type DELETE to confirm").fill("delete");
    await page.getByRole("button", { name: "Delete for good" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await expect.poll(async () => (await db.get("participants", `id=eq.${me.id}&select=user_id,email,display_name`))[0]).toEqual({ user_id: null, email: null, display_name: "Nobody yet" });
  } finally {
    // Give the test team its account back.
    await db.patch("participants", `id=eq.${me.id}`, { email: me.email, display_name: me.display_name, leave_asked_at: null });
    await db.addUser(me.email, process.env.STAGING_TEST_PASSWORD!);
  }
});
