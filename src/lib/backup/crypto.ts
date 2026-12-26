/**
 * Backups are locked with the owner's public key, so making one needs no secret. Opening one needs the owner's code:
 * it unlocks the private key that travels, locked, inside every backup. The same file works in the browser and in Node.
 */
export interface Lock {
  publicKey: JsonWebKey;
  /** The private key, locked with the code. */
  locked: string;
  salt: string;
  iv: string;
}
export interface BackupFile {
  app: "IPL 2027 Auction backup";
  version: 1;
  made_at: string;
  lock: Lock;
  key: string;
  iv: string;
  data: string;
}

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // nothing that looks like something else
const RSA = { name: "RSA-OAEP", hash: "SHA-256" };
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const to64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const plainCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
const stream = async (data: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(through)).arrayBuffer());

/** 24 letters and digits in groups of four: about 118 bits, far beyond guessing. */
export function newCode(): string {
  let code = "";
  while (code.length < 24) for (const b of bytes(32)) if (b < LETTERS.length * 8 && code.length < 24) code += LETTERS[b % LETTERS.length];
  return code.match(/.{4}/g)!.join("-");
}

async function codeKey(code: string, salt: Uint8Array<ArrayBuffer>) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(plainCode(code)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 200_000 }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function newLock(code: string): Promise<Lock> {
  const pair = await crypto.subtle.generateKey({ ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) }, true, ["encrypt", "decrypt"]);
  const [salt, iv] = [bytes(16), bytes(12)];
  const secret = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const locked = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await codeKey(code, salt), secret);
  return { publicKey: await crypto.subtle.exportKey("jwk", pair.publicKey), locked: to64(new Uint8Array(locked)), salt: to64(salt), iv: to64(iv) };
}

export async function seal(lock: Lock, text: string, madeAt: string): Promise<BackupFile> {
  const publicKey = await crypto.subtle.importKey("jwk", lock.publicKey, RSA, false, ["encrypt"]);
  const [raw, iv] = [bytes(32), bytes(12)];
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const small = await stream(new TextEncoder().encode(text), new CompressionStream("gzip"));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, small);
  return { app: "IPL 2027 Auction backup", version: 1, made_at: madeAt, lock, key: to64(new Uint8Array(await crypto.subtle.encrypt(RSA, publicKey, raw))), iv: to64(iv), data: to64(new Uint8Array(data)) };
}

/** The private key, or null when the code is wrong. */
export async function unlock(lock: Lock, code: string): Promise<CryptoKey | null> {
  try {
    const secret = await crypto.subtle.decrypt({ name: "AES-GCM", iv: from64(lock.iv) }, await codeKey(code, from64(lock.salt)), from64(lock.locked));
    return await crypto.subtle.importKey("pkcs8", secret, RSA, false, ["decrypt"]);
  } catch {
    return null;
  }
}

/** The text of a backup, or null when the code is wrong. Throws when the file is damaged. */
export async function unseal(file: BackupFile, code: string): Promise<string | null> {
  if (file?.app !== "IPL 2027 Auction backup" || file.version !== 1) throw new Error("not a backup");
  const secret = await unlock(file.lock, code);
  if (!secret) return null;
  const raw = await crypto.subtle.decrypt(RSA, secret, from64(file.key));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const small = await crypto.subtle.decrypt({ name: "AES-GCM", iv: from64(file.iv) }, key, from64(file.data));
  return new TextDecoder().decode(await stream(new Uint8Array(small), new DecompressionStream("gzip")));
}
