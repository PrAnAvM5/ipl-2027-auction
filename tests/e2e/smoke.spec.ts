import { expect, test } from "@playwright/test";
import { PROFILES, throttle, watchErrors } from "./support/network";

test("home page renders on a phone without errors or sideways scrolling", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /IPL 2027\s*Auction/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("still fits on a small 360 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("loads within 5 s on a weak 3G connection", async ({ page }) => {
  await throttle(page, PROFILES.bad3g);
  const started = Date.now();
  await page.goto("/", { waitUntil: "load" });
  await expect(page.getByRole("heading", { name: /IPL 2027\s*Auction/ })).toBeVisible();
  expect(Date.now() - started).toBeLessThan(5000);
});

test("sends security headers", async ({ request }) => {
  const res = await request.get("/");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  expect(res.headers()["x-powered-by"]).toBeUndefined();
  expect(res.headers()["strict-transport-security"]).toContain("max-age=63072000");
  const csp = res.headers()["content-security-policy"];
  expect(csp).toMatch(/script-src 'self' 'nonce-\w+' 'strict-dynamic'/);
  expect((await request.get("/")).headers()["content-security-policy"]).not.toBe(csp); // a new nonce every time
});

test("health endpoint answers, and reaches the database when one is configured", async ({ request }) => {
  const res = await request.get("/api/health");
  const body = await res.json();
  expect(body.ok).toBe(true);
  if (process.env.E2E_EXPECT_DB === "1") {
    expect(body.db).toBe("ok");
    expect(body.health.overdue_lots).toBe(0);
  }
});

test("an address that doesn't exist says so, with a way home", async ({ page }) => {
  await page.goto("/nothing-here");
  await expect(page.getByRole("heading", { name: "This page doesn’t exist" })).toBeVisible();
  await page.getByRole("link", { name: "Go to the home page" }).click();
  await expect(page.getByRole("heading", { name: /IPL 2027\s*Auction/ })).toBeVisible();
});
