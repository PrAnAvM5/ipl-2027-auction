/**
 * What a page may load and run. A script needs this request's own random number (nonce), so text that somehow got
 * into a page can never run as code. Data goes only to our own site and our own database.
 */
export function contentSecurityPolicy(nonce: string, databaseUrl: string | undefined, secure: boolean): string {
  const db = databaseUrl ? new URL(databaseUrl) : null;
  const connect = ["'self'", ...(db ? [db.origin, `${db.protocol === "https:" ? "wss" : "ws"}://${db.host}`] : [])];
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'", // team colours are inline styles; styles can't run code
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(secure ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
