import { expect, test } from "@playwright/test";
import { authEnabled, signInAs } from "./support/accounts";
import { ApiTeam } from "./support/league";

test.skip(!authEnabled(), "needs the local Supabase");

test("only the owner finds the bots page, and it says what is missing", async ({ browser }) => {
  const friend = await (await browser.newContext()).newPage();
  await signInAs(friend, "RR");
  await expect(friend.getByText("Bot matches")).toHaveCount(0);
  expect((await friend.goto("/bots"))!.status()).toBe(404);

  const page = await (await browser.newContext()).newPage();
  await signInAs(page, "CSK");
  await page.getByRole("link", { name: "Start a bot match" }).click();
  await page.getByLabel("Mumbai Indians").selectOption("me");
  await expect(page.getByText("You are MI.")).toBeVisible();
  await page.getByRole("button", { name: "Start the bots" }).click();
  await expect(page.getByRole("heading", { name: "One key is missing" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Runs" })).toHaveCount(0); // nothing is left half started
});

test("a bot game shows its bar to the owner, and is deleted with two taps", async ({ browser }) => {
  const csk = await ApiTeam.signIn("CSK");
  const run = await csk.rpc("bots_start", { p: { games: 1, me: "CSK", teams: [{ code: "CSK", style: "random" }, { code: "GT", style: "steady" }], spend: 50, chance: 50, mischief: 0, speed: "fast", until: "auction", season: 2026, seed: 3 } });
  await csk.rpc("bots_note", { p_run: run, p_note: "Not started: this is a test." });
  const page = await (await browser.newContext()).newPage();
  await signInAs(page, "CSK");
  await page.getByRole("link", { name: new RegExp(`Bots ${run}`) }).click();
  await expect(page.getByRole("region", { name: "Bot match" })).toBeVisible();
  await page.getByRole("region", { name: "Bot match" }).getByRole("link", { name: "Report" }).click();
  const card = page.getByRole("article", { name: `Run ${run}` });
  await expect(card.getByText("Not started: this is a test.")).toBeVisible();
  await card.getByRole("button", { name: "Delete" }).click();
  await card.getByRole("button", { name: "Tap again to delete" }).click();
  await expect(card).toHaveCount(0);
});
