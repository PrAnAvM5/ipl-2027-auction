import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { authEnabled, signInAs } from "./support/accounts";
import { watchErrors } from "./support/network";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");

test("the owner turns on backups, downloads one, and only his code opens it", async ({ page, request }) => {
  await signInAs(page, "CSK");
  await page.goto("/settings");
  const errors = watchErrors(page);
  const part = page.getByRole("region", { name: "Backups" });
  // Off the first time; a second run in the same database makes a new code.
  const setUp = part.getByRole("button", { name: "Set up backups" });
  await expect(setUp.or(part.getByText("Check your code or open a backup"))).toBeVisible();
  if (await setUp.isVisible()) await setUp.click();
  else { await part.getByText("Check your code or open a backup").click(); await part.getByRole("button", { name: "Make a new code" }).click(); }
  const code = await part.getByLabel("Your backup code").innerText();
  await expect(part.getByRole("button", { name: "Turn on backups" })).toBeDisabled();
  await part.getByLabel("I have saved the code").check();
  await part.getByRole("button", { name: "Turn on backups" }).click();
  await expect(part.getByRole("status")).toContainText("Backups are on.");

  const saved = page.waitForEvent("download");
  await part.getByRole("button", { name: "Download a backup now" }).click();
  const file = (await (await saved).path())!;
  const text = readFileSync(file, "utf8");
  expect(text).not.toMatch(/participants|ipl2027\.test|Virat/);
  await expect(part).toContainText("Last backup:");
  await part.getByText("Check your code or open a backup").click();
  await part.getByLabel("Your code").fill("AAAA-BBBB-CCCC-DDDD-EEEE-FFFF");
  await part.getByLabel("Backup file").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await part.getByRole("button", { name: "Open the backup" }).click();
  await expect(part.getByRole("alert")).toHaveText("This code doesn’t open this backup.");
  await part.getByLabel("Your code").fill(code.toLowerCase());
  const opened = page.waitForEvent("download");
  await part.getByRole("button", { name: "Open the backup" }).click();
  expect(JSON.parse(readFileSync((await (await opened).path())!, "utf8")).tables.players).toHaveLength(249);
  await expect(part.getByRole("status")).toContainText("Opened: 2 games");
  expect(errors).toEqual([]);

  // CI restores exactly this file afterwards.
  mkdirSync("test-results-backup", { recursive: true });
  writeFileSync("test-results-backup/backup.json", text);
  writeFileSync("test-results-backup/code.txt", code);
  expect((await request.post("/api/backup", { headers: { Authorization: "Bearer made-up" } })).status()).toBe(401); // signed out
});

test("a co-admin sees nothing of backups and can't get one", async ({ page }) => {
  await signInAs(page, "SRH");
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Rate the app" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Backups" })).toHaveCount(0);
  expect((await page.request.post("/api/backup")).status()).toBe(401);
});
