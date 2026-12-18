// Fails the deploy before building if the app's public settings are missing or malformed,
// so a bad value can never reach the live site as a silently broken build.
const { NEXT_PUBLIC_APP_ENV: env, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key } = process.env;
const problems = [];
if (!["staging", "production"].includes(env ?? "")) problems.push(`NEXT_PUBLIC_APP_ENV is "${env}", expected staging or production`);
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url ?? "")) problems.push("SUPABASE_URL is not https://<project>.supabase.co");
if (!/^(sb_publishable_[A-Za-z0-9_-]{10,}|eyJ[A-Za-z0-9_.-]{20,})$/.test(key ?? "")) problems.push("SUPABASE_ANON_KEY is not a publishable key");
if (problems.length) {
  for (const p of problems) console.log(`::error::${p}`);
  process.exit(1);
}
console.log(`Public config OK: ${env}, ${url}`);
