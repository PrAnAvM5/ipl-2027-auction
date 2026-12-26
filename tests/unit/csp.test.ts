import { expect, it } from "vitest";
import { contentSecurityPolicy } from "../../src/lib/csp.ts";

it("lets a page run only its own scripts and talk only to its own database", () => {
  const p = contentSecurityPolicy("abc", "https://x.supabase.co", true);
  expect(p).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
  expect(p).not.toMatch(/script-src[^;]*unsafe/);
  expect(p).toContain("connect-src 'self' https://x.supabase.co wss://x.supabase.co;");
  expect(p).toContain("frame-ancestors 'none'");
  expect(p).toContain("upgrade-insecure-requests");
  expect(contentSecurityPolicy("abc", "http://127.0.0.1:54321", false)).toContain("ws://127.0.0.1:54321;");
});
