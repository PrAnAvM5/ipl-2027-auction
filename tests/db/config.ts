export const ADMIN_URL = process.env.DATABASE_URL ?? "postgres://postgres@localhost:54329/postgres";
export const TEMPLATE_DB = "ipl_test_template";
export function dbUrl(name: string): string {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${name}`;
  return u.toString();
}
