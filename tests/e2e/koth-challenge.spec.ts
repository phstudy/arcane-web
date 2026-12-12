import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SetPlayerSquadSelectionRequestSchema,
  SetPlayerSquadSelectionResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { ACTIONS } from "../../src/screens/friends";
import { FRIENDS, ROW, SOCIAL_TAB } from "../../src/screens/friends-bindings";
import { HOME_SOCIAL } from "../../src/screens/home-social";
import { PROFILE, PROFILE_SQUAD, PROFILE_SQUADS } from "../../src/screens/profile-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { admin } from "./admin";
import { tapContinue } from "./battle-continue";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";
import { pressConnect } from "../support/connect";

// A tournament challenge from a friend's profile, as a player makes it: friend B keeps a tournament defense of three
// characters. The page's player (A) opens the friends, B's row, PROFILE: B's profile shows the defense's item (its
// three characters, its power) with CHALLENGE, and no arena or attack item. CHALLENGE opens the squad select with B's
// squad in the opponent row (B's name, three characters, no rank); BATTLE starts the challenge
// (koth_challenge_battle_start on the wire), A's raised squad wins on auto, the standard victory view shows, and
// nothing is reported to the server (no tournament result request); CONTINUE goes back to B's profile.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on an arcane-server with a battle server (friends are live
// players then) and its admin API on; the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set
// imported for that origin. Steps are screenshotted to ARCANE_E2E_SHOTS (default test-results/e2e/koth-challenge).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? `${process.env.ARCANE_E2E_SHOTS_ROOT ?? "test-results/e2e"}/koth-challenge`;
const KOTH_DEFENSE = 9;
const KOTH = 8;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server with a battle server)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const playerOf = async (c: Connection): Promise<Player> => (await c.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
const keepSquad = (c: Connection, gameMode: number, unitIds: bigint[]) =>
  c.call("set_squad_selection", create(SetPlayerSquadSelectionRequestSchema, { squadSelection: { gameMode, slot: 0n, unitIds, spellIds: [], leaderUnitId: unitIds[0]! } }), SetPlayerSquadSelectionResponseSchema);

test("CHALLENGE on a friend's profile fights their tournament defense and comes back to the profile", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const sent: string[] = [];
  page.on("request", (r) => sent.push(r.url()));
  page.on("websocket", (ws) => ws.on("framesent", (f) => sent.push(Buffer.from(f.payload).toString("latin1"))));
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  const a = new Connection(url.origin);
  const b = new Connection(url.origin);
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    const api = await admin(url.origin, "koth-challenge-e2e");
    await a.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    const me = await playerOf(a);
    await api.level(me.id, 30);
    // A's characters raised far above B's, so the challenge is won; A's tournament attack squad is kept
    const mine = me.unitInventory.map((u) => u.definitionId);
    await api.post(`players/${me.id}/units`, { units: mine.map(Number), rarity: 5, level: 30, gear_tier: 6 });
    await keepSquad(a, KOTH, mine.slice(0, 5));
    await b.login(crypto.randomUUID());
    await b.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const friend = await playerOf(b);
    await api.level(friend.id, 30);
    // B's tournament defense: three characters
    const defense = friend.unitInventory.slice(0, 3).map((u) => u.definitionId);
    expect(defense).toHaveLength(3);
    await keepSquad(b, KOTH_DEFENSE, defense);
    await b.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id: me.id }), FriendsListModifyResponseSchema);
    await a.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST, id: friend.id }), FriendsListModifyResponseSchema);
    a.close();

    await page.goto(url.href);
    await skipTutorialFirst(page); // the guide steps the new level opened
    await pressConnect(page);
    await ready(page, "home");

    // the friends: B's row → PROFILE
    await tap(page, 0, HOME_SOCIAL);
    await expect(page.locator('.screen.clubs[data-ready="true"], .screen.club-hub[data-ready="true"]')).toBeVisible({ timeout: 120_000 });
    await tap(page, 0, SOCIAL_TAB.friends.tab);
    await ready(page, "friends");
    await expect.poll(() => page.evaluate((n) => window.__arcaneFriends?.rows.findIndex((r) => r.name === n) ?? -1, friend.username)).toBeGreaterThanOrEqual(0);
    const row = await page.evaluate((n) => window.__arcaneFriends!.rows.findIndex((r) => r.name === n), friend.username);
    await tap(page, 1, `${FRIENDS.content}/#${row}/${ROW.name}`);
    await expect.poll(() => page.evaluate(() => window.__arcaneFriends!.options)).toEqual(["action", "negative"]);
    await tap(page, 3, ACTIONS.action);
    await ready(page, "profile");
    await expect.poll(() => page.evaluate(() => window.__arcaneProfile?.name ?? "")).toBe(friend.username);
    // B's defense item only: three characters, its power, CHALLENGE
    const squads = (await page.evaluate(() => window.__arcaneProfile!.squads))!;
    expect(squads).toEqual([{ mode: KOTH_DEFENSE, power: expect.stringMatching(/^DECK POWER: \d+$/), units: 3, challenge: true }]);
    const challenge = `${PROFILE_SQUADS[2]!}/${PROFILE_SQUAD.challenge}`;
    // the item stands below the profile and the showcase: scrolled into view as a player does
    const middle = await page.evaluate((p) => window.__arcaneLocate!(0, p), PROFILE.content);
    await page.mouse.move(middle!.x, 360);
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 300);
        return page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, challenge);
      }, { message: "CHALLENGE scrolled into view" })
      .toBe(true);
    await snap("friend_profile");
    await tap(page, 0, challenge);

    // the challenge's squad select: B's squad in the opponent row, no rank
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneChallenge ?? null)).toEqual({ name: friend.username, units: 3, rank: null, bolstered: false });
    await snap("challenge_squad");
    await tap(page, 0, SQUAD.battle);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
    expect(await page.evaluate(() => window.__arcaneBattle?.notice ?? "")).toBe("");
    expect(sent.some((s) => s.includes("koth_challenge_battle_start"))).toBe(true);
    await snap("challenge_battle");
    await turnAutoOn(page);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.hud?.auto)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000, intervals: [2_000] }).toMatch(/^(result|failed)$/);
    const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
    expect(battle.phase, battle.notice).toBe("result");
    expect(battle.result!.won, "the raised squad wins the challenge").toBe(true);
    await snap("challenge_result");
    // the challenge reports nothing: no tournament result goes out
    expect(sent.some((s) => s.includes("koth_battle_result"))).toBe(false);

    // CONTINUE: back on B's profile
    await tapContinue(page);
    await ready(page, "profile");
    await expect.poll(() => page.evaluate(() => window.__arcaneProfile?.name ?? "")).toBe(friend.username);
    await snap("back_on_profile");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    a.close();
    b.close();
  }
});
