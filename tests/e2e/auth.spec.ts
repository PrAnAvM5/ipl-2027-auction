import { expect, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { PROFILES, throttle, watchErrors } from "./support/network";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");

test("sign-in page offers Google and, off production, the eight test teams", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  const teams = page.getByRole("form", { name: "Test teams" }).getByRole("button");
  await expect(teams).toHaveCount(8);
  expect(errors).toEqual([]);
});

test("the privacy page is open to everyone", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("an admin signs in, sees their game on the home page, opens it, and can manage it", async ({ page }) => {
  await signInAs(page, "SRH");
  await expect(page.getByRole("region", { name: "Your games" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("link", { name: /Game 1/ }).click();
  await expect(page).toHaveURL(/\/g\/1$/);
  await expect(page.getByRole("heading", { name: "Game 1" })).toBeVisible();
  await page.getByRole("link", { name: "More" }).click();
  await expect(page.getByRole("link", { name: /Manage Game 1/ })).toBeVisible();
});

test("a player who isn't an admin can't manage the game, even by typing the address", async ({ page }) => {
  await signInAs(page, "KKR");
  await page.getByRole("link", { name: /Game 1/ }).click();
  await page.getByRole("link", { name: "More" }).click();
  await expect(page.getByRole("link", { name: /^Rulebook/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Manage/ })).toHaveCount(0);
  for (const p of ["admin", "admin/squads", "admin/settings", "admin/season"]) {
    await page.goto(`/g/1/${p}`);
    await expect(page).toHaveURL(/\/g\/1$/);
  }
  await page.goto("/g/2"); // a game they aren't in
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible();
});

test("signing out ends the session and protects the game again", async ({ page }) => {
  await signInAs(page, "RR");
  await page.getByRole("link", { name: /Game 1/ }).click();
  await page.getByRole("link", { name: "More" }).click();
  await page.getByRole("link", { name: /^Your account/ }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/g/1");
  await expect(page).toHaveURL(/\/login$/);
});

test("signed-out visitors are sent from protected pages to sign-in", async ({ page }) => {
  for (const path of ["/g/1", "/g/1/admin", "/"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("someone without a game is told how to get in", async ({ page }) => {
  const rest = serviceRest();
  test.skip(!rest, "needs the service key");
  // Unlink RR's participant from its account, as if the admin had entered a different Gmail.
  const [{ user_id }] = await rest!.get("participants", "game_id=eq.1&franchise_code=eq.RR&select=user_id");
  await rest!.patch("participants", "game_id=eq.1&franchise_code=eq.RR", { email: "someone-else@example.com", user_id: null });
  try {
    await signInAs(page, "RR");
    await expect(page.getByRole("heading", { name: "You’re not in a game yet" })).toBeVisible();
    await expect(page.getByText("You’re signed in as rr@ipl2027.test")).toBeVisible();
    await page.goto("/g/1");
    await expect(page.getByRole("heading", { name: "You’re not in a game yet" })).toBeVisible();
  } finally {
    await rest!.patch("participants", "game_id=eq.1&franchise_code=eq.RR", { email: "rr@ipl2027.test", user_id });
  }
});

test("an unknown team value is rejected with a message, not a crash", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => {
    const b = document.querySelector<HTMLButtonElement>('form[aria-label="Test teams"] button');
    if (b) b.value = "XYZ";
  });
  await page.getByRole("form", { name: "Test teams" }).getByRole("button").first().click();
  await expect(page).toHaveURL(/\/login\?error=test$/);
  await expect(page.getByRole("alert").filter({ hasText: "couldn't sign in" })).toBeVisible();
});

test("signing in still works on a weak 3G connection", async ({ page }) => {
  await throttle(page, PROFILES.bad3g);
  const started = Date.now();
  await signInAs(page, "SRH");
  await expect(page.getByRole("heading", { name: "Your games" })).toBeVisible({ timeout: 15_000 });
  expect(Date.now() - started).toBeLessThan(15_000);
});
