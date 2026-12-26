import { expect, it } from "vitest";
import { newCode, newLock, seal, unlock, unseal } from "../../src/lib/backup/crypto.ts";

it("opens only with the owner's code, and hides everything else", async () => {
  const code = newCode();
  expect(code).toMatch(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
  expect(newCode()).not.toBe(code);
  const lock = await newLock(code);
  expect(lock.publicKey).not.toHaveProperty("d"); // the private half never lies open
  const text = JSON.stringify({ made_at: "x", tables: { note: "₹120 Cr, “secret”".repeat(5000) } });
  const file = JSON.parse(JSON.stringify(await seal(lock, text, "2026-12-26"))); // as it is stored
  expect(JSON.stringify(file)).not.toContain("secret");
  expect(JSON.stringify(file).length).toBeLessThan(text.length / 4);
  expect(await unseal(file, code)).toBe(text);
  expect(await unseal(file, code.toLowerCase().replaceAll("-", " "))).toBe(text); // however it is typed
  expect(await unseal(file, newCode())).toBeNull();
  expect(await unlock(lock, code)).not.toBeNull();
  await expect(unseal({ ...file, data: file.data.replace(/^./, (c: string) => (c === "A" ? "B" : "A")) }, code)).rejects.toThrow();
  await expect(unseal({ app: "x" } as never, code)).rejects.toThrow("not a backup");
});
