/** Which deployment this build is: decides staging-only features such as test logins. */
export type AppEnv = "local" | "staging" | "production";

/** Settings pasted into dashboards often carry a stray space or line break; ignore it. */
function clean(value: string | undefined): string | undefined {
  const v = value?.trim();
  return v ? v : undefined;
}

export function appEnv(value = process.env.NEXT_PUBLIC_APP_ENV): AppEnv {
  const v = clean(value)?.toLowerCase();
  return v === "staging" || v === "production" ? v : "local";
}

export function supabasePublicConfig(
  rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL,
  rawKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
) {
  const url = clean(rawUrl)?.replace(/\/+$/, "");
  const anonKey = clean(rawKey);
  if (!url || !anonKey) return null;
  return { url, anonKey };
}
