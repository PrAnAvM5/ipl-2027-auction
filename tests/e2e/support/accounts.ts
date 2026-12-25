import type { Page } from "@playwright/test";

/** Signs in through the staging test-team buttons, the same way a tester would. */
export async function signInAs(page: Page, team: string) {
  await page.goto("/login");
  await page.getByRole("form", { name: "Test teams" }).getByRole("button", { name: team, exact: true }).click();
}

/** Direct access to the local database's REST API with the service key, for test setup only. */
export function serviceRest() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" };
  return {
    async get(table: string, query: string) {
      const res = await fetch(`${url}/rest/v1/${table}?${query}`, { headers });
      if (!res.ok) throw new Error(`${table} GET ${res.status}: ${await res.text()}`);
      return res.json();
    },
    async remove(table: string, filter: string) {
      const res = await fetch(`${url}/rest/v1/${table}?${filter}`, { method: "DELETE", headers });
      if (!res.ok) throw new Error(`${table} DELETE ${res.status}: ${await res.text()}`);
    },
    async rpc(fn: string, body: object) {
      const res = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { ...headers, Prefer: "" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${fn} ${res.status}: ${await res.text()}`);
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    },
    /** Does nothing if the account is still there. */
    async addUser(email: string, password: string) {
      const res = await fetch(`${url}/auth/v1/admin/users`, { method: "POST", headers, body: JSON.stringify({ email, password, email_confirm: true }) });
      if (!res.ok && res.status !== 422) throw new Error(`add user ${res.status}: ${await res.text()}`);
    },
    async patch(table: string, filter: string, body: object) {
      const res = await fetch(`${url}/rest/v1/${table}?${filter}`, { method: "PATCH", headers, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${table} PATCH ${res.status}: ${await res.text()}`);
    },
  };
}

export const authEnabled = () => !!process.env.STAGING_TEST_PASSWORD && !!process.env.NEXT_PUBLIC_SUPABASE_URL;
