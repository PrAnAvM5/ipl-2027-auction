import { type JWTVerifyGetKey, jwtVerify } from "jose";

export const REPO = "PrAnAvM5/ipl-2027-auction";
const ISSUER = "https://token.actions.githubusercontent.com";
export const GITHUB_KEYS = `${ISSUER}/.well-known/jwks`;

/** True only for one workflow of this repository on main, proven by a token that GitHub signed for this site. */
export async function isOurJob(workflow: "scores" | "backup", authorization: string | null, site: string, keys: JWTVerifyGetKey): Promise<boolean> {
  const token = authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, keys, { issuer: ISSUER, audience: site, algorithms: ["RS256"] });
    return payload.repository === REPO && payload.workflow_ref === `${REPO}/.github/workflows/${workflow}.yml@refs/heads/main`;
  } catch {
    return false;
  }
}
