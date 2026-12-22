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

test("a test team signs in, lands in the room, and is recognised as admin", async ({ page }) => {
  await signInAs(page, "CSK");
  await expect(page).toHaveURL(/\/room$/);
  await expect(page.getByTestId("franchise")).toHaveText("Chennai Super Kings");
  await expect(page.getByText("Chennai Super Kings, admin")).toBeVisible();
});

test("a non-admin team is not shown as admin", async ({ page }) => {
  await signInAs(page, "KKR");
  await expect(page.getByTestId("franchise")).toHaveText("Kolkata Knight Riders");
  await expect(page.getByText(/, admin/)).toHaveCount(0);
});

test("both admins (CSK and SRH) are admins", async ({ page }) => {
  await signInAs(page, "SRH");
  await expect(page.getByText("Sunrisers Hyderabad, admin")).toBeVisible();
});

test("signing out ends the session and protects the room again", async ({ page }) => {
  await signInAs(page, "RR");
  await expect(page).toHaveURL(/\/room$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/room");
  await expect(page).toHaveURL(/\/login$/);
});

test("signed-out visitors are sent from protected pages to sign-in", async ({ page }) => {
  for (const path of ["/room", "/teams", "/admin", "/"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
});

test("someone whose email isn't on the list sees 'Not on the list'", async ({ page }) => {
  const rest = serviceRest();
  test.skip(!rest, "needs the service key");
  // Unlink RR's participant from its account, as if the admin had entered a different Gmail.
  const [{ user_id }] = await rest!.get("participants", "franchise_code=eq.RR&select=user_id");
  await rest!.patch("participants", "franchise_code=eq.RR", { email: "someone-else@example.com", user_id: null });
  try {
    await signInAs(page, "RR");
    await expect(page.getByRole("heading", { name: "Not on the list" })).toBeVisible();
    await expect(page.getByText("rr@ipl2027.test")).toBeVisible();
    await page.goto("/room");
    await expect(page.getByRole("heading", { name: "Not on the list" })).toBeVisible();
  } finally {
    await rest!.patch("participants", "franchise_code=eq.RR", { email: "rr@ipl2027.test", user_id });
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
  await expect(page.getByTestId("franchise")).toHaveText("Sunrisers Hyderabad", { timeout: 15_000 });
  expect(Date.now() - started).toBeLessThan(15_000);
});
