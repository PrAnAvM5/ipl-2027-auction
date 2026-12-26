// Opens a backup with the owner's code and puts it back over the whole database.
// Usage: DB_URL=... BACKUP_CODE=... node --experimental-strip-types scripts/backup/restore.ts backup.json
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BackupFile, unseal } from "../../src/lib/backup/crypto.ts";

const { DB_URL, BACKUP_CODE } = process.env;
if (!DB_URL || !BACKUP_CODE || !process.argv[2]) throw new Error("DB_URL, BACKUP_CODE and a file are needed");
const text = await unseal(JSON.parse(readFileSync(process.argv[2], "utf8")) as BackupFile, BACKUP_CODE);
if (text === null) throw new Error("BACKUP_CODE doesn't open this backup.");
const dir = mkdtempSync(join(tmpdir(), "restore-"));
try {
  writeFileSync(join(dir, "data.json"), text);
  writeFileSync(join(dir, "run.sql"), `\\set p \`cat ${join(dir, "data.json")}\`\nset session_replication_role = replica;\nselect _restore_backup(:'p'::jsonb);\nset session_replication_role = origin;\nselect health_check();\n`);
  console.log(execFileSync("psql", [DB_URL, "-X", "-q", "-At", "-1", "-v", "ON_ERROR_STOP=1", "-f", join(dir, "run.sql")], { encoding: "utf8", maxBuffer: 1 << 26 }).trim());
} finally {
  rmSync(dir, { recursive: true, force: true });
}
