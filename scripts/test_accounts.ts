/**
 * Creates (or resets the password of) one sign-in account per franchise: <code>@ipl2027.test.
 * Used by CI's end-to-end tests and by the staging reset. Needs the service-role key, so it
 * only ever runs from CI or a developer machine, never from the app.
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... STAGING_TEST_PASSWORD=... node scripts/test_accounts.ts
 */
import { createClient } from "@supabase/supabase-js";
import { FRANCHISES } from "../src/lib/franchises.ts";
import { TEST_EMAIL_DOMAIN } from "../src/lib/test-login.ts";

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.STAGING_TEST_PASSWORD;
if (!url || !serviceKey || !password || password.length < 12) {
  console.error("Need SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and STAGING_TEST_PASSWORD (12+ characters).");
  process.exit(1);
}
if (url.includes("wixkzukpcdazuaocyfyn")) {
  console.error("Refusing to create test accounts in the production project.");
  process.exit(1);
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: list, error: listError } = await admin.auth.admin.listUsers({ perPage: 1000 });
if (listError) throw listError;
const existing = new Map(list.users.map((u) => [u.email?.toLowerCase(), u.id]));

for (const f of FRANCHISES) {
  const email = `${f.code.toLowerCase()}@${TEST_EMAIL_DOMAIN}`;
  const id = existing.get(email);
  const { error } = id
    ? await admin.auth.admin.updateUserById(id, { password, email_confirm: true })
    : await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`${email}: ${error.message}`);
  console.log(`${id ? "updated" : "created"} ${email}`);
}
