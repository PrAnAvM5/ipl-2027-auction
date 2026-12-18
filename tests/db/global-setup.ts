// Builds a template database once: Supabase stubs + every migration.
// Each test then clones it, so tests are isolated and fast.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { ADMIN_URL, TEMPLATE_DB, dbUrl } from "./config";

export default async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`drop database if exists ${TEMPLATE_DB} with (force)`);
  await admin.query(`create database ${TEMPLATE_DB}`);
  await admin.end();

  const db = new pg.Client({ connectionString: dbUrl(TEMPLATE_DB) });
  await db.connect();
  const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();
  const files = ["supabase/tests/supabase_stubs.sql", ...migrations.map((f) => join("supabase/migrations", f))];
  for (const f of files) {
    try {
      await db.query(readFileSync(f, "utf8"));
    } catch (e) {
      throw new Error(`Failed applying ${f}: ${(e as Error).message}`);
    }
  }
  await db.end();
}
