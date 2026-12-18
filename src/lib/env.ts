/** Which deployment this build is: decides staging-only features such as test logins. */
export type AppEnv = "local" | "staging" | "production";

export function appEnv(value = process.env.NEXT_PUBLIC_APP_ENV): AppEnv {
  return value === "staging" || value === "production" ? value : "local";
}

export function supabasePublicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url, anonKey };
}
