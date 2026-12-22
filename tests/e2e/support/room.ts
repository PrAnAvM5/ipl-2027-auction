import { type Browser, type Page, expect } from "@playwright/test";
import { signInAs } from "./accounts";

/** Opens the room for a team on its own phone and waits until live updates are flowing. */
export async function openRoom(browser: Browser, team: string, prepare?: (page: Page) => Promise<unknown>) {
  const page = await (await browser.newContext()).newPage();
  await prepare?.(page);
  await signInAs(page, team);
  await expect(page.getByTestId("connection")).toHaveText("Live", { timeout: 20_000 });
  return page;
}
