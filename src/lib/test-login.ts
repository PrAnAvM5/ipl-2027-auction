import type { AppEnv } from "./env.ts";
import { LEAGUE_TEAMS } from "./franchises.ts";

/**
 * Staging-only test accounts: one per franchise, so two people can run a full
 * auction from a few browser tabs. Never available in production: the production build
 * has NEXT_PUBLIC_APP_ENV=production, and the production database has no such accounts.
 */
export const TEST_EMAIL_DOMAIN = "ipl2027.test";

export function testLoginEnabled(env: AppEnv, password: string | undefined): boolean {
  return env !== "production" && !!password && password.length >= 12;
}

/** "csk" or "CSK" -> "csk@ipl2027.test"; anything that isn't in the league -> null. */
export function testEmail(code: string): string | null {
  const f = LEAGUE_TEAMS.find((t) => t.code === code.trim().toUpperCase());
  return f ? `${f.code.toLowerCase()}@${TEST_EMAIL_DOMAIN}` : null;
}
