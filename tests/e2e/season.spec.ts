import { type Browser, expect, type Page, test } from "@playwright/test";
import { authEnabled, serviceRest, signInAs } from "./support/accounts";
import { ApiTeam, resetLeague } from "./support/league";
import { watchErrors } from "./support/network";
import { openRoom } from "./support/room";

test.skip(!authEnabled(), "needs a local Supabase stack and STAGING_TEST_PASSWORD");
test.beforeEach(resetLeague);
test.afterAll(resetLeague);

const id: Record<string, number> = {};
/** Kohli (RCB) belongs to RR, Patidar (RCB) to GT, Ishan Kishan (SRH) to CSK. */
async function season() {
  for (const p of await serviceRest()!.get("players", "name=in.(Virat Kohli,Rajat Patidar,Ishan Kishan)&select=id,name")) id[p.name] = p.id;
  const csk = await ApiTeam.signIn("CSK");
  await csk.rpc("admin_load_results", { p_rows: [
    { player_id: id["Virat Kohli"], team: "RR", price_lakh: 1800 }, { player_id: id["Rajat Patidar"], team: "GT", price_lakh: 1400 }, { player_id: id["Ishan Kishan"], team: "CSK", price_lakh: 1430 },
  ] });
  return csk;
}
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const play = (date: string) => serviceRest()!.rpc("_import_matches", { p: [{
  cricsheet_id: "e2e1", date, match_no: 1, teams: ["RCB", "SRH"], abandoned: false, unlinked: [{ id: "e2e-unknown", name: "S Joon", team: "SRH" }],
  players: [{ player_id: id["Virat Kohli"], points: 151, breakdown: { runs: 75, boundaries: 54 } }, { player_id: id["Rajat Patidar"], points: 45, breakdown: { runs: 15 } }],
}] });
const tab = (p: Page, name: string) => p.getByRole("link", { name, exact: true }).click();
const row = (p: Page, code: string) => p.getByRole("region", { name: "Leaderboard" }).getByRole("button", { name: new RegExp(`\\b${code}\\b`) });

test("a match from fixture to table: Power Surge, Kill Switch, scores, a correction", async ({ browser }) => {
  await season();
  const admin = await openRoom(browser, "CSK");
  const errors = watchErrors(admin);
  await expect(admin.getByRole("region", { name: "Leaderboard" })).toContainText("everyone starts on 0");
  await admin.goto("/g/1/admin/season");
  const day = inDays(3);
  await admin.getByRole("textbox", { name: "Fixtures" }).fill(`1, ${day}, 7:30 PM, RCB v SRH, Bengaluru\n2, ${inDays(4)}, 7:30 PM, CSK v MI`);
  await admin.getByRole("button", { name: "Save 2 matches" }).click();
  await expect(admin.getByRole("status")).toHaveText("2 matches saved.");
  await expect(admin.getByText("2 coming matches saved.")).toBeVisible();
  await admin.getByRole("button", { name: "Undo the last load" }).click();
  await admin.getByRole("button", { name: "Tap again to confirm" }).click();
  await expect(admin.getByText("No coming matches saved.")).toBeVisible();
  await admin.getByRole("button", { name: "Undo the last load" }).click(); // and back again
  await admin.getByRole("button", { name: "Tap again to confirm" }).click();
  await expect(admin.getByText("2 coming matches saved.")).toBeVisible();
  await admin.goto("/g/1#matches");

  const rr = await openRoom(browser, "RR");
  await tab(rr, "Matches"); // the next match is open already
  await expect(rr.getByText("Your players in this match: Virat Kohli.")).toBeVisible();
  await rr.getByRole("button", { name: "Use" }).first().click();
  await rr.getByRole("button", { name: "Tap to confirm" }).click();
  await expect(rr.getByText("RR Power Surge")).toBeVisible();
  await expect(rr.getByRole("button", { name: "Used here" })).toBeDisabled();

  const gt = await openRoom(browser, "GT");
  await tab(gt, "Matches"); // the next match is open already
  const target = gt.getByLabel("Player for the Kill Switch");
  await expect(target.getByRole("option")).toHaveText(["Choose a rival’s player", "Ishan Kishan (CSK)", "Virat Kohli (RR)"]); // not his own Patidar
  await target.selectOption({ label: "Ishan Kishan (CSK)" });
  await gt.getByRole("button", { name: "Use" }).last().click();
  await gt.getByRole("button", { name: "Tap to confirm" }).click();
  await expect(gt.getByText("GT Kill Switch on Ishan Kishan")).toBeVisible();
  await gt.getByRole("button", { name: /^Chats/ }).click();
  await expect(gt.getByText("Power Surge for RCB v SRH")).toBeVisible();

  await play(day);
  await rr.goto("/g/1");
  await rr.reload();
  await expect(row(rr, "RR")).toContainText("302");
  await expect(row(rr, "RR")).toContainText("4 Power Surges");
  await expect(row(rr, "GT")).toContainText("45");
  await expect(row(rr, "GT")).toContainText("0 Kill Switch");
  await row(rr, "RR").click();
  await expect(rr.getByRole("region", { name: "Leaderboard" })).toContainText("Virat Kohli");
  await tab(rr, "Matches");
  await rr.getByRole("button", { name: "Finished (1)" }).click();
  await expect(rr.getByRole("button", { name: /RCB v SRH.*Final/ })).toBeVisible();
  await rr.getByRole("button", { name: /RCB v SRH/ }).click();
  await expect(rr.getByText("Power Surge, 151 doubled")).toBeVisible();
  await expect(rr.getByRole("button", { name: /^Correct/ })).toHaveCount(0);
  await expect(rr.getByText("Unknown players")).toHaveCount(0);

  await admin.reload();
  await admin.getByRole("button", { name: "Finished (1)" }).click();
  await admin.getByRole("button", { name: /RCB v SRH/ }).click();
  await expect(admin.getByRole("region", { name: "Unknown players" })).toContainText("S Joon (SRH)");
  await admin.getByRole("button", { name: "Correct Virat Kohli" }).click();
  await admin.getByLabel("Dream11 points for Virat Kohli").fill("150");
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByText("Set by an admin to Dream11’s figure (was 151)")).toBeVisible();
  await tab(admin, "Leaderboard");
  await expect(row(admin, "RR")).toContainText("300");
  expect(errors).toEqual([]);
});

test("when a player's points are missing, everyone sees whose, and the admin can fill them in", async ({ browser }) => {
  await season();
  await serviceRest()!.rpc("_import_matches", { p: [{
    cricsheet_id: "e2e2", date: inDays(-1), match_no: 1, teams: ["RCB", "SRH"], abandoned: false, headcount: { RCB: 12, SRH: 12 },
    unlinked: [{ id: "e2e-odd", name: "V Kohli", team: "RCB", maybe: [id["Virat Kohli"]] }], players: [{ player_id: id["Rajat Patidar"], points: 45, breakdown: { runs: 15 } }],
  }] });
  const friend = await openRoom(browser, "GT");
  await expect(friend.getByRole("note")).toContainText("RR: Virat Kohli’s points are missing in Match 1, RCB v SRH.");
  await tab(friend, "Matches");
  await friend.getByRole("button", { name: /RCB v SRH.*Incomplete/ }).click();
  await expect(friend.getByRole("note", { name: "Points missing" })).toContainText("Virat Kohli");
  await expect(friend.getByRole("button", { name: "Enter his points" })).toHaveCount(0);
  const admin = await openRoom(browser, "CSK");
  await tab(admin, "Matches");
  await admin.getByLabel("Filter").selectOption("check");
  await admin.getByRole("button", { name: /RCB v SRH/ }).click();
  await admin.getByRole("button", { name: "Enter his points" }).click();
  await admin.getByLabel("Dream11 points for Virat Kohli").fill("61");
  await admin.getByRole("button", { name: "Save" }).click();
  await expect(admin.getByRole("note", { name: "Points missing" })).toHaveCount(0);
  await tab(admin, "Leaderboard");
  await expect(row(admin, "RR")).toContainText("61");
  await admin.goto("/g/1/admin/season");
  await expect(admin.getByRole("region", { name: "Match points" })).toContainText("hasn’t run yet");
});

test("cards are closed in the last hour, and an abandoned match gives them back", async ({ browser }) => {
  const csk = await season();
  await csk.rpc("admin_load_fixtures", { p_rows: [{ match_no: 1, home: "RCB", away: "SRH", starts_at: new Date(Date.now() + 2 * 3_600_000).toISOString() }] });
  const rr = await ApiTeam.signIn("RR");
  const [m] = await rr.rpc("match_list");
  await rr.rpc("declare_power", { p_match_id: m.id, p_kind: "surge" });
  await csk.rpc("admin_load_fixtures", { p_rows: [{ match_no: 1, home: "RCB", away: "SRH", starts_at: new Date(Date.now() + 50 * 60_000).toISOString() }] });

  const page = await openRoom(browser, "CSK"); // only the platform owner can do this
  await tab(page, "Matches");
  await page.getByRole("button", { name: /RCB v SRH/ }).click();
  await expect(page.getByText("Power Surge and Kill Switch are closed.")).toBeVisible();
  await page.getByRole("button", { name: "Mark as officially abandoned" }).click();
  await page.getByRole("button", { name: "Tap again to confirm" }).click();
  await expect(page.getByText("Officially abandoned.")).toBeVisible();
  await tab(page, "Leaderboard");
  await expect(row(page, "RR")).toContainText("5 Power Surges");
});

test("friends see the team forecast; only CSK sees the players", async ({ browser }) => {
  await season();
  const teams = ["CSK", "GT", "KKR", "LSG", "PBKS", "RCB", "RR", "SRH"];
  const file = JSON.stringify({
    scenarios: { base: { leaderboard: teams.map((team, i) => ({ team, mean: 9000 + i, p10: 8000, p90: 10000, p_first: i === 4 ? 0.34 : 0.09 })) } },
    players: [{ team: "RR", player: "Virat Kohli", mean: 777, p10: 400, p90: 1100, injury_risk: { prob_miss_start: 0.35, matches_missed: 3 } }],
  });
  const csk = await openRoom(browser, "CSK");
  await csk.goto("/g/1/admin/season");
  await csk.getByLabel("Forecast file").setInputFiles({ name: "wrong.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(csk.getByRole("region", { name: "Forecast" }).getByRole("alert")).toContainText("no team and player projections");
  await csk.getByLabel("Forecast text").fill(file); // pasting works too
  await csk.getByRole("button", { name: "Save the forecast (8 teams, 1 players)" }).click();
  await expect(csk.getByRole("status")).toHaveText("Forecast saved: 8 teams, 1 players.");
  // What the app saves can be loaded again.
  const saved = csk.waitForEvent("download");
  await csk.getByRole("button", { name: "Save forecast to a file" }).click();
  await csk.getByLabel("Forecast file").setInputFiles(await (await saved).path());
  await expect(csk.getByRole("button", { name: "Save the forecast (8 teams, 1 players)" })).toBeVisible();
  await csk.goto("/g/1");
  await expect(csk.getByText("34%", { exact: true })).toBeVisible();
  const top = async (text: string) => (await csk.getByText(text).first().boundingBox())!.y;
  expect(await top("Pre-season forecast")).toBeLessThan(await top("everyone starts on 0")); // decision 48: before the first match the forecast is on top
  await expect(csk.getByText("35% chance of missing 3 matches")).toBeHidden(); // only when asked for
  await csk.getByText("Player forecast").click();
  await csk.getByLabel("Player forecast").getByLabel("Team").selectOption("RR");
  await expect(csk.getByText("35% chance of missing 3 matches")).toBeVisible();

  const sent = await friendSees(browser, "SRH");
  expect(sent).not.toContain("Kohli");
  const page = await openRoom(browser, "KKR");
  await expect(page.getByText("34%", { exact: true })).toBeVisible();
  await expect(page.getByText("Player forecast")).toHaveCount(0);
  await page.goto("/g/1/admin/season");
  await expect(page).toHaveURL(/\/g\/1$/);
});

/** Everything the server sends a team about the forecast, not just what the page shows. */
async function friendSees(browser: Browser, team: string) {
  const page = await (await browser.newContext()).newPage();
  await signInAs(page, team);
  const asked: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/rpc/") && r.method() === "POST") asked.push(r.url().split("/rpc/")[1]); });
  const body = await (await page.goto("/g/1"))!.text(); // the forecast comes with the page
  await expect(page.getByText("Pre-season forecast")).toBeVisible();
  await expect(page.getByText("Live", { exact: true })).toBeAttached();
  await expect.poll(() => asked).toContain("room_state"); // one look at what may have happened just before the live connection began
  expect(asked.filter((f) => f !== "admin_game")).toEqual(["room_state"]); // everything else came along (this team is a co-admin)
  expect(body).toContain("PBKS");
  await page.goto("/g/1/admin/season");
  await expect(page).toHaveURL(/\/g\/1\/admin$/); // an admin, but not the platform owner
  await expect(page.getByRole("navigation", { name: "Manage" }).getByRole("link")).toHaveText(["Teams", "Squads", "Settings"]);
  return body;
}
