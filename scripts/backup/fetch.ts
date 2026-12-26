// Asks the live site for tonight's backup, which arrives already locked, and writes it to a file.
import { writeFileSync } from "node:fs";

const { SITE_URL, ACTIONS_ID_TOKEN_REQUEST_URL: at, ACTIONS_ID_TOKEN_REQUEST_TOKEN: pass } = process.env;
const site = SITE_URL?.replace(/\/+$/, "");
if (!site || !at || !pass) throw new Error("SITE_URL and a GitHub token (id-token: write) are needed");
const signed = await fetch(`${at}&audience=${encodeURIComponent(site)}`, { headers: { Authorization: `Bearer ${pass}` } });
const { value } = (await signed.json()) as { value: string };
const res = await fetch(`${site}/api/backup`, { method: "POST", headers: { Authorization: `Bearer ${value}` }, signal: AbortSignal.timeout(60_000) });
if (res.status === 404) console.log("::notice::The released version has no backups yet. Nothing to do.");
else if (res.status === 409) console.log("::warning::Backups are off. Turn them on in the app: Settings, Backups.");
else if (!res.ok) throw new Error(`The site answered ${res.status}`);
else {
  const text = await res.text();
  const file = JSON.parse(text) as { app?: string; data?: string; made_at?: string };
  if (file.app !== "IPL 2027 Auction backup" || !file.data) throw new Error("That isn't a locked backup, so it is not kept.");
  writeFileSync("backup.json", text);
  console.log(`Backup of ${file.made_at}, ${Math.round(text.length / 1024)} KB, locked.`);
}
