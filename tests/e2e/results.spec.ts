import { expect, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

test("an admin pastes the auction result, fixes a mistake, saves, and everyone sees the squads", async ({ browser }) => {
  const other = await openRoom(browser, "KKR");
  await expect(other.getByRole("link", { name: "Load auction result" })).toHaveCount(0);
  const page = await openRoom(browser, "SRH"); // the second admin
  const errors = watchErrors(page);
  await page.getByRole("link", { name: "Load auction result" }).click();

  // 18 players for RR so that team stays in, two for CSK, one line wrong.
  const rr = await serviceRest()!.get("players", "is_overseas=eq.false&name=not.in.(Suryakumar Yadav,Ruturaj Gaikwad)&select=name&order=id&limit=18");
  const good = ["Player\tTeam\tPrice\tHow", "Suryakumar Yadav\tCSK\t14.5\tMarquee", "R Gaikwad\tCSK\t12.5\tMarquee", ...rr.map((p: { name: string }) => `${p.name}\tRR\t1.5\t`)];
  const box = page.getByLabel("Auction result");
  await box.fill([...good, "Nobody Atall\tRR\t1"].join("\n"));
  await expect(page.getByRole("region", { name: "Problems" })).toContainText("Line 22");
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await box.fill(good.join("\n"));
  await expect(page.getByRole("region", { name: "Check these names" })).toContainText("R Gaikwad read as Ruturaj Gaikwad");
  await expect(page.getByRole("row", { name: /^CSK/ })).toContainText("₹93");
  await page.getByRole("button", { name: "Save 20 players" }).click();
  await page.getByRole("button", { name: "Tap again to save" }).click();

  await expect(page).toHaveURL(/\/room$/);
  for (const p of [page, other]) {
    if (p === other) await p.reload();
    await expect(p.getByRole("region", { name: "Table" })).toContainText("everyone starts on 0");
    await expect(p.getByRole("link", { name: "Auction", exact: true })).toHaveCount(0);
    await expect(p.getByTestId("quick-bid")).toHaveCount(0);
    await p.getByRole("link", { name: "Squads" }).click();
    const teams = p.getByRole("region", { name: "Teams" });
    await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("18/25");
    await expect(teams.getByRole("button", { name: /^RR/ })).not.toContainText("short of");
    await expect(teams.getByRole("button", { name: /^CSK/ })).toContainText("16 short of 18")
    await teams.getByRole("button", { name: /^CSK/ }).click();
    await expect(teams).toContainText("Suryakumar Yadav");
    await expect(teams).toContainText("Marquee set");
    await expect(teams).toContainText("₹14.5");
  }
  await other.getByRole("link", { name: "Players" }).click();
  await other.getByLabel("Status").selectOption("sold");
  await expect(other.getByText("20 players")).toBeVisible();
  expect(errors).toEqual([]);
});

test("someone who isn't an admin can't open the page", async ({ page }) => {
  await signInAs(page, "KKR");
  await expect(page).toHaveURL(/\/room$/);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/room$/);
});
