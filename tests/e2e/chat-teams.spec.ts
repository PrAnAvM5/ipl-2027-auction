import { type Page, type WebSocketRoute, expect, test } from "@playwright/test";
import { authEnabled, serviceRest } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { PROFILES, throttle, watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");

let csk: ApiTeam;
let kkr: ApiTeam;
test.beforeAll(async () => {
  [csk, kkr] = await Promise.all(["CSK", "KKR"].map((c) => ApiTeam.signIn(c)));
});
test.beforeEach(async () => {
  await resetLeague();
  await csk.rpc("admin_build_sets", { p_set_size: 26, p_seed: "e2e" });
});

const chat = (page: Page) => page.getByRole("dialog", { name: "Auction chat" });
const log = (page: Page) => page.getByRole("log", { name: "Messages" });
async function openChat(page: Page) {
  await page.getByRole("button", { name: /^Chats/ }).click();
  await expect(chat(page)).toBeVisible();
}
async function say(page: Page, text: string) {
  await chat(page).getByLabel("Message", { exact: true }).fill(text);
  await chat(page).getByRole("button", { name: "Send" }).click();
}

test("messages arrive on the other phone within a second, with an unread count until opened", async ({ browser }) => {
  const [a, b] = await Promise.all([openRoom(browser, "RR"), openRoom(browser, "GT")]);
  await openChat(a);
  await say(a, "Rinku is mine");
  await expect(b.getByRole("button", { name: "Chats, 1 new" })).toBeVisible({ timeout: 1000 });
  await say(a, "don't even try");
  await expect(b.getByRole("button", { name: "Chats, 2 new" })).toBeVisible({ timeout: 1000 });
  await openChat(b);
  await expect(log(b)).toContainText("Rinku is mine");
  await expect(log(a).getByText("Rinku is mine")).toHaveCount(1); // the sender sees it once
  await chat(b).getByRole("button", { name: "Close" }).click();
  await expect(b.getByRole("button", { name: "Chats", exact: true })).toBeVisible();
  await b.reload();
  await expect(b.getByRole("button", { name: "Chats", exact: true })).toBeVisible(); // still read after a refresh
});

test("sales show up in the chat, and an undone sale disappears", async ({ browser }) => {
  const page = await openRoom(browser, "RR");
  await openChat(page);
  const lot = await csk.rpc("host_start_lot");
  await expect(chat(page)).toContainText(/No bids yet/); // the live player stays visible above the chat
  await kkr.bid(lot.id, 700);
  await expect(chat(page)).toContainText("KKR leads at ₹7 Cr");
  await csk.rpc("host_hammer");
  await expect(log(page)).toContainText("sold to KKR for ₹7 Cr");
  await csk.rpc("admin_undo_last");
  await expect(log(page)).not.toContainText("sold to KKR");
});

test("a green dot shows who is online, in the auction, the squads and the chats", async ({ browser }) => {
  // PBKS plays in no other test, so no window of it is still open somewhere.
  const rr = await openRoom(browser, "RR");
  const pbks = await openRoom(browser, "PBKS");
  await rr.goto("/g/1#squad");
  const dot = (code: string) => rr.getByRole("region", { name: "Teams" }).getByRole("button", { name: new RegExp(`^${code}`) }).getByTitle("Online now");
  await expect(dot("PBKS")).toBeVisible({ timeout: 15_000 });
  await openChat(rr);
  await expect(rr.getByRole("navigation", { name: "Chats" }).getByRole("button", { name: "PBKS" }).getByTitle("Online now")).toBeVisible();
  await rr.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await pbks.context().close();
  await expect(dot("PBKS")).toHaveCount(0, { timeout: 45_000 });
});

test("text that looks like code is shown as text, and empty messages are not sent", async ({ browser }) => {
  const page = await openRoom(browser, "RR");
  const errors = watchErrors(page);
  await openChat(page);
  await say(page, "   ");
  await say(page, "<img src=x onerror=alert(1)> <b>hi</b>");
  await expect(log(page)).toContainText("<img src=x onerror=alert(1)> <b>hi</b>");
  expect(await log(page).locator("img").count()).toBe(0);
  expect(await serviceRest()!.get("chat_messages", "select=id")).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("a phone that was cut off gets the messages it missed, and a failed send keeps the text", async ({ browser }) => {
  let blocked = false;
  const lines = new Set<WebSocketRoute>();
  const page = await openRoom(browser, "RR", (p) =>
    p.routeWebSocket(/realtime/, (ws) => {
      if (blocked) return void ws.close();
      ws.connectToServer();
      lines.add(ws);
    }),
  );
  await openChat(page);
  blocked = true;
  for (const ws of lines) await ws.close();
  await kkr.rpc("send_chat", { p_body: "my net dropped", p_room: "auction" });
  await expect(log(page)).toContainText("my net dropped", { timeout: 6000 });

  await page.route("**/rpc/send_chat", (r) => r.abort());
  await say(page, "will this send?");
  await expect(chat(page).getByRole("alert")).toContainText("Not sent");
  await expect(chat(page).getByLabel("Message", { exact: true })).toHaveValue("will this send?");
  await page.unroute("**/rpc/send_chat");
  await chat(page).getByRole("button", { name: "Send" }).click();
  await expect(log(page)).toContainText("will this send?");
});

test("teams: purses update live, a squad opens, and bidding still works from there", async ({ browser }) => {
  const page = await openRoom(browser, "RR");
  await page.getByRole("link", { name: "Squad" }).click();
  const teams = page.getByRole("region", { name: "Teams" });
  await expect(teams.getByRole("button")).toHaveCount(8);
  await expect(teams.getByRole("button").first()).toContainText("RR (you)");
  const row = teams.getByRole("button", { name: /^KKR/ });
  await row.click();
  await expect(teams).toContainText("No players yet.");

  const lot = await csk.rpc("host_start_lot");
  await expect(page.getByRole("link", { name: "Back to the auction" })).toContainText("No bids yet");
  await kkr.bid(lot.id, 700);
  await expect(page.getByTestId("quick-bid")).toContainText("₹7.5 Cr"); // the bid button is here too
  await csk.rpc("host_hammer");
  await expect(teams.getByRole("button", { name: "Chat with KKR" })).toBeVisible();
  await expect(teams.getByRole("link", { name: "Offer a trade" })).toHaveCount(0); // not during an auction
  await expect(row).toContainText("₹113");
  await expect(row).toContainText("1/25");
  await expect(teams.getByRole("listitem").filter({ hasText: "₹7" }).last()).toBeVisible();
  await page.goBack(); // the phone's back button returns to the auction
  await expect(page.getByTestId("lot")).toBeVisible();
});

test("players: search and filters, and the list follows the auction", async ({ browser }) => {
  const page = await openRoom(browser, "RR");
  await page.getByRole("link", { name: "Squad" }).click();
  await page.getByRole("link", { name: "Players", exact: true }).click();
  await expect(page.getByText("249 players")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByLabel("Search players").fill("stokes");
  await expect(page.getByText("1 player", { exact: true })).toBeVisible();
  await page.getByLabel("Search players").fill("");
  await page.getByRole("button", { name: "Wicketkeepers" }).click();
  await expect(page.getByText("249 players")).toHaveCount(0);
  await page.getByRole("button", { name: "Wicketkeepers" }).click(); // tap again for everyone
  await expect(page.getByText("249 players")).toBeVisible();

  const lot = await csk.rpc("host_start_lot");
  const up = (await csk.rpc("room_state")).player.name;
  await page.getByLabel("Search players").fill(up); // the list is long and drawn in pieces
  await expect(page.getByText("On now")).toHaveCount(1);
  await page.getByLabel("Search players").fill("");
  await expect(page.getByText("249 players")).toBeVisible();
  await expect(async () => { // scrolling down brings everyone
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(page.getByRole("region", { name: "Players" }).getByRole("listitem")).toHaveCount(249, { timeout: 200 });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByText("On now")).toHaveCount(1);
  await kkr.bid(lot.id, 700);
  await csk.rpc("host_hammer");
  await page.getByLabel("Status").selectOption("sold");
  await expect(page.getByText("1 player", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Players" })).toContainText("Sold to KKR ₹7 Cr");
});

test("chat works on a weak 3G phone", async ({ browser }) => {
  test.slow();
  const page = await openRoom(browser, "RR", (p) => throttle(p, PROFILES.bad3g));
  await openChat(page);
  await say(page, "slow net here");
  await expect(log(page)).toContainText("slow net here", { timeout: 4000 });
  await kkr.rpc("send_chat", { p_body: "same", p_room: "auction" });
  await expect(log(page)).toContainText("same", { timeout: 2500 });
});
