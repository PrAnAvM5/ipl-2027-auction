import { describe, expect, it } from "vitest";
import { testEmail, testLoginEnabled } from "../../src/lib/test-login.ts";

describe("test logins", () => {
  const pw = "a-long-test-password";
  it("are never enabled in production, whatever the password", () => {
    expect(testLoginEnabled("production", pw)).toBe(false);
  });
  it("are enabled on staging and locally with a long enough password", () => {
    expect(testLoginEnabled("staging", pw)).toBe(true);
    expect(testLoginEnabled("local", pw)).toBe(true);
  });
  it("are off without a password or with a short one", () => {
    expect(testLoginEnabled("staging", undefined)).toBe(false);
    expect(testLoginEnabled("staging", "short")).toBe(false);
  });
  it("map franchise codes to test emails and reject anything else", () => {
    expect(testEmail("CSK")).toBe("csk@ipl2027.test");
    expect(testEmail(" pbks ")).toBe("pbks@ipl2027.test");
    expect(testEmail("XYZ")).toBeNull();
    expect(testEmail("MI")).toBeNull(); // not playing this year
    expect(testEmail("")).toBeNull();
    expect(testEmail("csk@evil.com")).toBeNull();
  });
});
