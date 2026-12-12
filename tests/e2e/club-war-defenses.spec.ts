import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  ClubWarClubDefensesRequestSchema,
  ClubWarClubDefensesResponseSchema,
  ClubWarRegisterMemberRequestSchema,
  ClubWarRegisterMemberResponseSchema,
  ClubWarRequestSchema,
  ClubWarResponseSchema,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { NODE, ROSTER, WAR } from "../../src/screens/club-war-bindings";
import { DIALOG } from "../../src/screens/guide-dialog";
import { HOME_CLUB_WAR } from "../../src/screens/home-club-war";
import { CONTENT } from "../../src/screens/roster-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect, reloadToForm } from "../support/connect";

// A club leader manages the club conquest's defenses in the planning phase, as a player does: SET DEFENSES lists the
// player's defenses (a row per defense the war allows, empty ones with EDIT); EDIT on an empty row opens the squad
// select, five characters picked and SET make a defense; a second one is made from the characters left (the first
// one's are not offered); REMOVE (after the confirmation) deletes it. On one of the club's own bases, an empty place's
// ASSIGN lists the defenses that may go there; ASSIGN on one sets it on the base; the base's REMOVE takes it off again.
// Each step is checked against what the server holds. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server whose club wars follow the
// schedule (ARCANE_CLUB_WAR_ALWAYS_ON=0, ARCANE_CLUB_WAR_MIN_MEMBERS=0, ARCANE_CLUB_WAR_HUMAN_OPPONENTS=0) with server-played
// clubs to match against (ARCANE_POPULATION_SEED, e.g. 7) on a fresh
// database whose calendar starts in a war's planning phase (ARCANE_GAME_EPOCH, e.g. 1701806400: a Tuesday noon,
// Pacific), with its admin API on; the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/club-war-defenses";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server in a club war's planning phase, admin API on)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

type Row = { name: string | null; actions: string[]; node: string; units: number };
const texts = async (page: Page) => (await page.evaluate(() => window.__arcaneClubWar))?.texts as Record<string, unknown> | undefined;
const rosterOf = async (page: Page) => (await texts(page))?.roster as { header: string; filter: boolean | null; rows: Row[] } | null;
const nodeOf = async (page: Page) => (await texts(page))?.node as { id: string; rows: Row[] } | null;

/** the squad select: slot 1 opens the picker, the first five characters fill the squad, SET saves it */
async function pickFiveAndSet(page: Page): Promise<void> {
  await ready(page, "squad");
  await tap(page, 0, `${SQUAD.units}/#0`);
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.picker)).toBe(true);
  for (let i = 0; i < 5; i++) await tap(page, 1, `${CONTENT}/#${i}`);
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.picker)).toBe(false);
  await tap(page, 0, SQUAD.setSquad);
}

test("a club leader makes, removes, sets and takes off defenses in the planning phase", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(15 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  const conn = new Connection(url.origin);
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
    await conn.call("create_club", create(CreateClubRequestSchema, { name: `Keepers ${Date.now() % 100000}` }), CreateClubResponseSchema);
    // ten level-35 characters: two defenses of five
    const api = await admin(url.origin, "club-war-defenses-e2e");
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const playable = ((await api.get("units")) as { units: { id: number }[] }).units.map((u) => u.id);
    const own = me.unitInventory.map((u) => Number(u.definitionId)).filter((id) => playable.includes(id));
    await api.post(`players/${me.id}/level`, { level: 35 });
    await api.post(`players/${me.id}/units`, { units: [...own, ...playable.filter((id) => !own.includes(id))].slice(0, 10), rarity: 3, level: 35, gear_tier: 3 });
    // on the schedule the server registers nobody by itself: the leader registers, as the war's REGISTER does
    await conn.call("club_war_register_member", create(ClubWarRegisterMemberRequestSchema, {}), ClubWarRegisterMemberResponseSchema);
    const war = (await conn.call("club_war", create(ClubWarRequestSchema, {}), ClubWarResponseSchema)).war!;
    const mine = async () => (await conn.call("club_war_club_defenses", create(ClubWarClubDefensesRequestSchema, {}), ClubWarClubDefensesResponseSchema)).defenses.filter((d) => d.profile?.id === me.id && !d.dead);
    expect(war.registeredPlayerIds).toContain(me.id);
    expect(await mine()).toEqual([]);
    await reloadToForm(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 0, HOME_CLUB_WAR.tile);
    await ready(page, "club-war");
    await expect.poll(async () => ((await texts(page))?.bases as string[] | undefined)?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
    await snap(page, "war_planning");

    // --- SET DEFENSES: a row per defense the war allows, each empty one with EDIT
    await tap(page, 0, WAR.roster);
    await expect.poll(async () => (await texts(page))?.popup).toBe("roster");
    const r0 = (await rosterOf(page))!;
    expect(r0.header).toMatch(/\(0\/\d+\)/);
    expect(r0.rows.length).toBeGreaterThan(1);
    expect(r0.rows.every((r) => r.name === null && r.actions.join() === "edit")).toBe(true);
    expect(r0.filter).toBe(false);
    await snap(page, "roster_empty");

    // EDIT on an empty row: the squad select; five characters and SET make the defense
    await tap(page, 3, `${ROSTER.content}/#0/Button Area/Edit Button`);
    await pickFiveAndSet(page);
    await ready(page, "club-war");
    await expect.poll(async () => (await mine()).length).toBe(1);
    await expect.poll(async () => (await rosterOf(page))?.rows[0]).toEqual({ name: me.username, units: 5, battle: false, actions: ["edit", "remove"], node: "" });
    await snap(page, "roster_one");

    // a second one from the characters left: the first one's are not offered
    await tap(page, 3, `${ROSTER.content}/#1/Button Area/Edit Button`);
    await pickFiveAndSet(page);
    await ready(page, "club-war");
    await expect.poll(async () => (await mine()).length).toBe(2);
    const [a, b] = await mine();
    expect(a!.units.some((u) => b!.units.some((v) => v.definitionId === u.definitionId))).toBe(false);
    await expect.poll(async () => (await rosterOf(page))?.header).toMatch(/\(2\/\d+\)/);
    await snap(page, "roster_two");

    // REMOVE: the confirmation, then the defense is gone
    const removed = (await rosterOf(page))!.rows[1]!;
    expect(removed.actions).toEqual(["edit", "remove"]);
    await tap(page, 3, `${ROSTER.content}/#1/Button Area/Remove Button`);
    await expect.poll(async () => (await texts(page))?.dialog ?? null).not.toBeNull();
    await snap(page, "remove_asked");
    // the dialog stands over the war's views (the topmost tree that draws it)
    const dialogTree = await page.evaluate((p) => [...Array(16).keys()].reverse().find((t) => window.__arcaneLocate?.(t, p)?.onScreen) ?? -1, DIALOG.confirm);
    await tap(page, dialogTree, DIALOG.confirm);
    await expect.poll(async () => (await mine()).length).toBe(1);
    await expect.poll(async () => (await rosterOf(page))?.rows[1]).toEqual({ name: null, units: 0, battle: false, actions: ["edit"], node: "" });
    const kept = (await mine())[0]!;
    await snap(page, "roster_removed");
    await page.mouse.click(8, 400); // outside the window: closed
    await expect.poll(async () => (await texts(page))?.popup ?? null).toBeNull();

    // --- one of the club's own bases (not the home base): its empty places take a defense
    const team = Number(war.clubs.find((c) => c.club?.id === me.clubId)?.gdTeamId ?? 0n);
    const w = (await page.evaluate(() => window.__arcaneClubWar))!;
    // away from the view's buttons along the edges (they take the tap first)
    const onScreen = (id: string) => w.bases.find((x) => x.id === id && x.x > 320 && x.x < 1000 && x.y > 150 && x.y < 620);
    const base = war.nodes.find((n) => Number(n.ownerTeamId) === team && /\d$/.test(n.gdNodeId) && onScreen(n.gdNodeId))?.gdNodeId;
    expect(base, "one of the club's own bases on screen").toBeTruthy();
    await tap(page, 0, `${WAR.overlays}/${base}/Button`);
    await expect.poll(async () => (await texts(page))?.popup).toBe("node");
    const n0 = (await nodeOf(page))!;
    expect(n0.rows.length).toBeGreaterThan(0);
    expect(n0.rows.every((r) => r.name === null && r.actions.join() === "assign")).toBe(true);
    await snap(page, "base_empty");
    await tap(page, 2, `${NODE.content}/#0/Button Area/Assign Button`);
    await expect.poll(async () => (await texts(page))?.popup).toBe("roster");
    const pick = (await rosterOf(page))!;
    expect(pick.filter).toBe(true); // a leader picks among the club's defenses
    expect(pick.rows.map((r) => r.actions)).toEqual([["assign"]]);
    await snap(page, "assign_list");
    await tap(page, 3, `${ROSTER.content}/#0/Button Area/Assign Button`);
    await expect.poll(async () => (await texts(page))?.popup).toBe("node");
    await expect.poll(async () => (await mine())[0]?.gdNodeId).toBe(base);
    await expect.poll(async () => (await nodeOf(page))?.rows[0]).toEqual({ name: me.username, units: 5, battle: false, actions: ["remove"], node: "" });
    await snap(page, "base_set");

    // the base's REMOVE takes it off again
    await tap(page, 2, `${NODE.content}/#0/Button Area/Remove Button`);
    await expect.poll(async () => (await mine())[0]?.gdNodeId).toBe("");
    await expect.poll(async () => (await nodeOf(page))?.rows[0]).toEqual({ name: null, units: 0, battle: false, actions: ["assign"], node: "" });
    expect((await mine())[0]!.id).toBe(kept.id);
    await snap(page, "base_cleared");
    expect(errors).toEqual([]);
  } finally {
    conn.close();
    await context.close();
  }
});
