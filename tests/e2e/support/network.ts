import type { Page } from "@playwright/test";

/** Network profiles for "does it still work on a bad connection" tests. */
export const PROFILES = {
  /** Typical Indian 4G on a busy evening. */
  slow4g: { latency: 150, downloadKbps: 4000, uploadKbps: 1500 },
  /** Weak signal: long delay, little bandwidth. */
  bad3g: { latency: 400, downloadKbps: 750, uploadKbps: 250 },
} as const;

export type Profile = (typeof PROFILES)[keyof typeof PROFILES];

/** Adds delay and caps bandwidth for one page, using Chrome's own network emulation. */
export async function throttle(page: Page, p: Profile) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: p.latency,
    downloadThroughput: (p.downloadKbps * 1024) / 8,
    uploadThroughput: (p.uploadKbps * 1024) / 8,
  });
  return {
    offline: (offline: boolean) =>
      cdp.send("Network.emulateNetworkConditions", {
        offline,
        latency: p.latency,
        downloadThroughput: (p.downloadKbps * 1024) / 8,
        uploadThroughput: (p.uploadKbps * 1024) / 8,
      }),
  };
}

/** Collects console errors and uncaught exceptions so a test can assert there were none. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}
