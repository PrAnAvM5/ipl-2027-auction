import { describe, expect, it } from "vitest";
import { appEnv, supabasePublicConfig } from "../../src/lib/env.ts";

describe("app environment", () => {
  it.each([
    ["staging", "staging"],
    ["staging\n", "staging"],
    ["  Production ", "production"],
    [undefined, "local"],
    ["", "local"],
    ["prod", "local"],
  ])("%j -> %s", (raw, expected) => expect(appEnv(raw)).toBe(expected));
});

describe("Supabase settings", () => {
  it("trims pasted whitespace and a trailing slash", () => {
    expect(supabasePublicConfig(" https://x.supabase.co/\n", "sb_publishable_abc\n")).toEqual({
      url: "https://x.supabase.co",
      anonKey: "sb_publishable_abc",
    });
  });
  it("is null when either value is missing or blank", () => {
    expect(supabasePublicConfig("https://x.supabase.co", "  ")).toBeNull();
    expect(supabasePublicConfig(undefined, "k")).toBeNull();
  });
});
