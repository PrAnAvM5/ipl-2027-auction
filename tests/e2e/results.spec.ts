import { expect, test } from "@playwright/test";
import { authEnabled, serviceRest } from "./support/accounts";
import { resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

test("an admin pastes the auction result, fixes a mistake, saves, and everyone sees the squads", async ({ browser }) => {
  await serviceRest()!.patch("auction_state", "game_id=eq.1", { open_room: null }); // held somewhere else
  const other = await openRoom(browser, "KKR");
  const page = await openRoom(browser, "SRH"); // the second admin
  const errors = watchErrors(page);
  await page.goto("/g/1/admin");
  await page.getByRole("navigation", { name: "Manage" }).getByRole("link", { name: "Squads" }).click();

  // 18 players for RR so that team stays in, two for CSK, one line wrong.
  const rr = await serviceRest()!.get("players", "is_overseas=eq.false&name=not.in.(Suryakumar Yadav,Ruturaj Gaikwad)&select=name&order=id&limit=18");
  const good = ["Player\tTeam\tPrice\tHow", "Suryakumar Yadav\tCSK\t14.5\tMarquee", "R Gaikwad\tCSK\t12.5\tMarquee", ...rr.map((p: { name: string }) => `${p.name}\tRR\t1.5\t`)];
  const box = page.getByLabel("Squads", { exact: true });
  await box.fill([...good, "Nobody Atall\tRR\t1"].join("\n"));
  await expect(page.getByRole("region", { name: "Problems" })).toContainText("Line 22");
  await expect(page.getByRole("button", { name: "Save squads", exact: true })).toHaveCount(0);
  await box.fill(good.join("\n"));
  await expect(page.getByRole("region", { name: "Check these names" })).toContainText("R Gaikwad read as Ruturaj Gaikwad");
  await expect(page.getByRole("row", { name: /^CSK/ })).toContainText("₹93");
  await page.getByRole("button", { name: "Save squads", exact: true }).click();
  await page.getByRole("button", { name: "Tap again to save" }).click();

  await expect(page).toHaveURL(/\/g\/1#squad$/);
  for (const p of [page, other]) {
    if (p === other) await p.reload();
    await p.getByRole("link", { name: "Leaderboard" }).click();
    await expect(p.getByRole("region", { name: "Leaderboard" })).toContainText("everyone starts on 0");
    await p.getByRole("link", { name: "Squad", exact: true }).click();
    const teams = p.getByRole("region", { name: "Teams" });
    await expect(teams.getByRole("button", { name: /^RR/ })).toContainText("18/25");
    await expect(teams.getByRole("button", { name: /^RR/ }).locator("[data-low]")).toHaveCount(0);
    await expect(teams.getByRole("button", { name: /^CSK/ }).locator("[data-low]")).toHaveText("2"); // red: too few to play
    await expect(p.getByText(/fewer than 18|You need 18/)).toHaveCount(0);
    await teams.getByRole("button", { name: /^CSK/ }).click();
    await expect(teams).toContainText("Suryakumar Yadav");
    await expect(teams.getByRole("listitem").filter({ hasText: "Suryakumar Yadav" }).last()).toContainText(/MI.*₹14.5 CrMarquee/);
    // Only the players of one IPL team, for whoever thinks about a Power Surge.
    await teams.getByRole("button", { name: /from MI$/ }).click();
    await expect(teams).toContainText("Suryakumar Yadav");
    await expect(teams).not.toContainText("Ruturaj Gaikwad");
    await teams.getByRole("button", { name: /from MI$/ }).click();
    await expect(teams).toContainText("Ruturaj Gaikwad");
  }
  await page.goto("/g/1/admin");
  await other.getByRole("link", { name: /^Auction/ }).click(); // the finished auction, as a recap
  const recap = other.getByRole("region", { name: "Auction", exact: true });
  await expect(recap.getByRole("listitem").filter({ hasText: "Suryakumar Yadav" }).first()).toContainText("₹14.5 Cr");
  await expect(recap.getByLabel("Team")).toHaveCount(0); // the long list only opens on request
  await recap.getByRole("button", { name: "See every sale (20)" }).click();
  await recap.getByLabel("Team").selectOption({ label: "Chennai Super Kings" });
  await expect(recap).toContainText("Marquee");
  await other.goto("/g/1#players");
  await other.getByLabel("Status").selectOption("sold");
  await expect(other.getByText("20 players")).toBeVisible();
  await other.getByLabel("Status").selectOption("unsold"); // held elsewhere, so everyone else went unsold
  await expect(other.getByText("229 players")).toBeVisible();
  expect(errors).toEqual([]);
});
