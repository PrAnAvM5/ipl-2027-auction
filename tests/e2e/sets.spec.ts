import { expect, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

test("one auction: planned on one page, seen by everyone in one list, marquee first and then on to Set 1", async ({ browser }) => {
  test.slow();
  const db = serviceRest()!;
  await db.patch("auction_state", "game_id=eq.1", { open_room: null });
  const two = await db.get("players", "is_marquee=eq.true&select=id,name&order=id&limit=2");
  const [admin, friend] = [await openRoom(browser, "CSK"), await openRoom(browser, "KKR")];
  const errors = watchErrors(friend);
  await admin.goto("/g/1/admin/settings");
  await admin.getByLabel("Marquee players").fill(two.map((p: { name: string }) => p.name).join("\n"));
  await admin.getByRole("button", { name: "Save the marquee list" }).click();
  await expect(admin.getByRole("status")).toHaveText("The marquee list has 2 players.");
  await admin.goto("/g/1#auction");
  const setup = admin.getByRole("region", { name: "Auction setup" });
  await expect(setup).toContainText("2 players, played first");
  await expect(setup).toContainText("247 players, dealt at random");
  await expect(friend.getByRole("region", { name: "Auction setup" })).toHaveCount(0); // admins only

  await friend.getByRole("button", { name: "Sets" }).click();
  const sheet = friend.getByRole("dialog", { name: "Sets" });
  const jump = sheet.getByRole("navigation", { name: "Sets" }).getByRole("button");
  await expect(jump).toHaveText(["Marquee", "Set 1", "Set 2", "Set 3", "Set 4", "Set 5"], { timeout: 5000 });
  await expect(sheet.getByRole("listitem")).toHaveCount(249); // everyone, in one list
  await setup.getByLabel("Number of main sets").selectOption("4");
  await setup.getByRole("button", { name: "Make 4" }).click();
  await expect(jump).toHaveCount(5, { timeout: 5000 }); // without reopening
  await jump.last().click();
  await expect(sheet.getByRole("region", { name: "Set 4" }).getByRole("listitem").first()).toBeInViewport();
  const main = await sheet.getByRole("region", { name: "Set 1" }).getByRole("listitem").first().locator("b").innerText();
  await sheet.getByRole("button", { name: "Close" }).click();

  await admin.getByRole("button", { name: "Start with the marquee set" }).click();
  const step = admin.getByRole("region", { name: "Next step" });
  for (const last of [false, true]) {
    await admin.getByRole("button", { name: /^Start / }).first().click();
    const up = await friend.getByTestId("player").innerText();
    await expect(friend.getByTestId("lot")).toHaveAttribute("data-status", "live");
    if (!last) {
      // The main sets can still change now.
      await admin.getByRole("button", { name: "Auction options" }).click();
      await admin.getByRole("button", { name: "Shuffle" }).click();
      await expect(admin.getByText("4 main sets are ready, freshly shuffled.")).toBeVisible();
      await friend.getByTestId("quick-bid").click();
      await friend.getByRole("button", { name: "Sets" }).click();
      const row = sheet.getByRole("region", { name: "Marquee set" }).getByRole("listitem").filter({ hasText: up });
      await expect(row).toContainText("On now");
      await expect(row).toContainText("KKR ₹");
      await expect(row).toBeInViewport();
      await expect(sheet).toContainText("KKR (you) leads at"); // the live player stays on top too
    }
    await admin.getByRole("button", { name: last ? "Unsold" : "Sold", exact: true }).click();
    await admin.getByRole("button", { name: "Confirm" }).click();
    if (!last) {
      await expect(sheet.getByRole("region", { name: "Marquee set" })).toContainText("1 to come, 1 sold", { timeout: 5000 });
      await sheet.getByRole("button", { name: "Close" }).click();
      await expect(step.getByRole("button", { name: "Done with the marquee set? Go to Set 1" })).toBeVisible();
    }
  }
  await expect(step).toContainText("The marquee set is finished.");
  await step.getByRole("button", { name: "Start Set 1" }).click();
  await expect(friend.getByRole("heading", { name: "Main auction" })).toBeVisible();
  await admin.getByRole("button", { name: /^Start / }).click();
  await expect(friend.getByTestId("player")).not.toHaveText(""); // shuffled since, so not necessarily who was first before
  expect(main).toBeTruthy();
  await expect(admin.getByRole("button", { name: "Shuffle" })).toHaveCount(0); // locked

  await friend.getByRole("button", { name: "Teams" }).click();
  const teams = friend.getByRole("dialog", { name: "Teams" });
  await expect(teams.getByRole("button", { name: /^KKR/ })).toContainText("1/25");
  // Finishing early leaves the rest unsold and opens the trades.
  await admin.getByRole("button", { name: "Pause" }).click();
  await expect(admin.getByRole("button", { name: "Resume" })).toBeVisible();
  await expect(step).toHaveCount(0); // a pause asks for nothing
  // The options are still open from before.
  await admin.getByRole("region", { name: "Auction options" }).getByRole("button", { name: "Finish the auction" }).click();
  await admin.getByRole("button", { name: /go unsold\. Tap again/ }).click();
  await friend.goto("/g/1#trades");
  await expect(friend.getByRole("link", { name: "New trade" })).toBeVisible({ timeout: 5000 });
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
