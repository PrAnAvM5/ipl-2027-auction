import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect, it } from "vitest";
import { isOurJob, REPO } from "../../src/lib/github-job.ts";

const SITE = "https://live.example";
const JOB = { repository: REPO, workflow_ref: `${REPO}/.github/workflows/scores.yml@refs/heads/main` };

it("lets in this repository's scores job on main, and nobody else", async () => {
  const [good, other] = await Promise.all([generateKeyPair("RS256"), generateKeyPair("RS256")]);
  const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(good.publicKey)), alg: "RS256" }] });
  const sign = (claims: object, o: { aud?: string; iss?: string; exp?: string; key?: typeof good.privateKey } = {}) =>
    new SignJWT({ ...JOB, ...claims }).setProtectedHeader({ alg: "RS256" }).setIssuer(o.iss ?? "https://token.actions.githubusercontent.com")
      .setAudience(o.aud ?? SITE).setIssuedAt().setExpirationTime(o.exp ?? "5m").sign(o.key ?? good.privateKey);
  const ask = async (t: string) => isOurJob("scores", `Bearer ${t}`, SITE, keys);
  expect(await ask(await sign({}))).toBe(true);
  expect(await ask(await sign({ repository: "someone/ipl-2027-auction" }))).toBe(false); // a fork
  expect(await ask(await sign({ workflow_ref: `${REPO}/.github/workflows/scores.yml@refs/heads/other` }))).toBe(false);
  expect(await ask(await sign({ workflow_ref: `${REPO}/.github/workflows/ci.yml@refs/heads/main` }))).toBe(false);
  expect(await ask(await sign({}, { aud: "https://staging.example" }))).toBe(false);
  expect(await ask(await sign({}, { iss: "https://evil.example" }))).toBe(false);
  expect(await ask(await sign({}, { exp: "-1m" }))).toBe(false);
  expect(await ask(await sign({}, { key: other.privateKey }))).toBe(false);
  expect(await isOurJob("backup", `Bearer ${await sign({})}`, SITE, keys)).toBe(false); // each job only opens its own door
  expect(await ask("nonsense")).toBe(false);
  expect(await isOurJob("scores", null, SITE, keys)).toBe(false);
});
