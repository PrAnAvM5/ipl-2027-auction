import { expect, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

test("the admin plans the sets, everyone sees them before and during the auction, and they are played as shown", async ({ browser }) => {
  test.slow();
  await serviceRest()!.patch("auction_state", "game_id=eq.1", { open_room: null });
  const [admin, friend] = [await openRoom(browser, "CSK"), await openRoom(browser, "KKR")];
  const errors = watchErrors(friend);
  await friend.getByRole("button", { name: "Sets" }).click();
  const sheet = friend.getByRole("dialog", { name: "Sets" });
  await expect(sheet).toContainText("The main auction’s sets aren’t made yet.");
  await expect(sheet.getByRole("listitem")).toHaveCount(31); // the marquee list
  await expect(friend.getByRole("region", { name: "Main auction sets" })).toHaveCount(0); // admins only

  const plan = admin.getByRole("region", { name: "Main auction sets" });
  await plan.getByLabel("Sets").selectOption("4");
  await plan.getByRole("button", { name: "Make the sets" }).click();
  await expect(plan.getByRole("status")).toHaveText("4 sets are ready. Everyone can see them now.");
  const tabs = sheet.getByRole("navigation", { name: "Sets" }).getByRole("button");
  await expect(tabs).toHaveText(["Marquee", "Set 1", "Set 2", "Set 3", "Set 4"], { timeout: 5000 }); // without reopening
  await tabs.nth(1).click();
  await expect(sheet.getByRole("listitem")).toHaveCount(55);
  const first = await sheet.getByRole("listitem").first().locator("b").first().innerText();
  await sheet.getByRole("button", { name: "Close" }).click();

  await admin.getByRole("button", { name: "Open the main auction" }).click();
  await admin.getByRole("button", { name: `Start ${first}` }).click();
  await expect(plan).toHaveCount(0); // locked
  await expect(friend.getByTestId("player")).toHaveText(first);
  await friend.getByTestId("quick-bid").click();
  await friend.getByRole("button", { name: "Sets" }).click();
  await expect(sheet).toContainText("KKR (you) leads at"); // the live player stays on top
  await expect(sheet.getByRole("listitem").first()).toContainText("On now");
  await admin.getByRole("button", { name: "Sold", exact: true }).click();
  await admin.getByRole("button", { name: "Confirm" }).click();
  await expect(sheet.getByRole("listitem").first()).toContainText("KKR ₹", { timeout: 5000 });
  await expect(sheet).toContainText("54 to come, 1 sold");
  await sheet.getByRole("button", { name: "Close" }).click();

  await friend.getByRole("button", { name: "Teams" }).click();
  const teams = friend.getByRole("dialog", { name: "Teams" });
  await teams.getByRole("button", { name: /^KKR/ }).click();
  await expect(teams).toContainText(first);
  await expect(teams.getByRole("button", { name: /^KKR/ })).toContainText("1/25");
  expect(errors).toEqual([]);
});

test("a friend rates the app, and only the platform owner reads it", async ({ browser }) => {
  await serviceRest()!.remove("app_reviews", "stars=gt.0");
  const open = async (team: string) => {
    const page = await (await browser.newContext()).newPage();
    await signInAs(page, team);
    await expect(page.getByText("Bid hard, trade smart, have fun.")).toBeVisible();
    await page.getByRole("link", { name: "Settings" }).click();
    return page.getByRole("region", { name: "Reviews" });
  };
  const friend = await open("KKR");
  await friend.getByRole("button", { name: "Send my review" }).click();
  await expect(friend.getByRole("alert")).toHaveText("Tap a star first.");
  await friend.getByLabel("4 stars").check();
  await friend.getByLabel("Anything to add?").fill("Love the auction room");
  await friend.getByRole("button", { name: "Send my review" }).click();
  await expect(friend.getByRole("status")).toContainText("Thank you!");
  const owner = await open("CSK");
  await expect(owner).toContainText("4.0 out of 5, from 1 review");
  await expect(owner).toContainText("Love the auction room");
  await expect(await open("SRH")).not.toContainText("Love the auction room");
});
