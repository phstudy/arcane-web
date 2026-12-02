import { mkdirSync } from "node:fs";
import { create, fromBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  DynamicMessageType,
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  ModifySocialPvpInviteRequestSchema,
  ModifySocialPvpInviteResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SocialPvpInviteActions,
  SocialPvpInviteStatusDynamicMessageSchema,
  SocialPvpSquadUpdateDynamicMessageSchema,
  SocialPvpSquadUpdateRequestSchema,
  SocialPvpSquadUpdateResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { FRIENDS, ROW } from "../../src/screens/friends-bindings";
import { DIALOG } from "../../src/screens/guide-dialog";
import { BRAWL_MODE } from "../../src/screens/brawl-mode";
import { HOME_BATTLE, HUD_BACK } from "../../src/screens/home-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { BRAWL_LOBBY } from "../../src/screens/social-pvp";
import { SQUAD } from "../../src/screens/squad-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// Friendly brawls end to end between two live players, as they use them: the page's player (A) and a second account
// (B) on its own connection, made friends over the protocol, both raised past the friendly brawl unlock. A taps
// BATTLE, FRIENDLY BRAWLS (the friendly brawl mode), its tile (the friendly brawl list) and challenges B: the squad
// select opens under the brawl lobby, waiting for B. BATTLE then says the challenge waits for B to accept. B rejects: A's squad select says so in the OK dialog, whose OK
// goes back to the friendly brawl list. B challenges A: the invite banner shows over A's screen, its DISMISS closes
// it (the tap does not reach the list under it). B challenges again and A takes it from the banner's ACCEPT: the
// lobby opens, accepted. B's squad, sent as B picks it, shows in A's opponent row (B's name, B's units). A unleashes
// (UNLEASH, then the dialog's button): A's squad select shows A's units raised to their best with the bolster effects on
// their slots, and B gets A's squad marked unleashed. A leaves the lobby and resumes the challenge long after its
// countdown ended: the lobby says it ran out. Steps are screenshotted to ARCANE_E2E_SHOTS (default
// test-results/e2e/brawls).
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on an arcane-server with a battle server (friends are live
// players only then; without one every friend is played by the server and accepts at once); the persistent Chromium
// profile (ARCANE_E2E_PROFILE) has the content set imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/brawls";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server with a battle server)");

const locate = (page: Page, tree: number, path: string) => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p) ?? null, [tree, path] as const);

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(async () => (await locate(page, tree, path))?.onScreen ?? false, { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await locate(page, tree, path))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

/** the challenges pushed to a connection (B learns A's challenge id from the invite) */
function invitesOf(conn: Connection): string[] {
  const ids: string[] = [];
  conn.onPush((m) => {
    if (m.type !== DynamicMessageType.SOCIAL_PVP_INVITE_STATUS_UPDATE_DYNAMIC_MESSAGE) return;
    const st = fromBinary(SocialPvpInviteStatusDynamicMessageSchema, m.payload);
    if (st.status === SocialPvpInviteActions.CHALLENGE_INVITE) ids.push(st.challengeId);
  });
  return ids;
}

test("friendly brawls between two players: waiting, rejected, the invite banner, the friend's squad, unleashed", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  // the page's clocks under the test's hand (Date and the monotonic clock the server time runs on): moved on below
  await page.clock.install();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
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
    const api = await admin(url.origin, "brawls-e2e");
    await a.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    const me = (await a.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await api.level(me.id, 30);
    // B: a second live player, a friend of A
    await b.login(crypto.randomUUID());
    await b.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const friend = (await b.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await api.level(friend.id, 30);
    const invites = invitesOf(b);
    await b.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id: me.id }), FriendsListModifyResponseSchema);
    await a.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST, id: friend.id }), FriendsListModifyResponseSchema);
    a.close();
    await page.goto(url.href);
    await skipTutorialFirst(page); // the guide steps the new level opened
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // --- BATTLE, FRIENDLY BRAWLS: the friendly brawl mode; its tile opens the friendly brawl list: B's row, CHALLENGE
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.social);
    await ready(page, "brawl-mode");
    await snap(page, "brawl_mode");
    await tap(page, 0, BRAWL_MODE.enter);
    await ready(page, "friends");
    await expect.poll(() => page.evaluate((name) => window.__arcaneFriends?.rows.findIndex((r) => r.name === name) ?? -1, friend.username)).toBeGreaterThanOrEqual(0);
    const row = await page.evaluate((name) => window.__arcaneFriends!.rows.findIndex((r) => r.name === name), friend.username);
    await snap(page, "brawls");
    await tap(page, 1, `${FRIENDS.content}/#${row}/${ROW.challenge}`);
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.state)).toBe("sent");
    expect((await page.evaluate(() => window.__arcaneBrawlLobby!)).name).toBe(friend.username);
    await expect.poll(() => invites.length).toBe(1);
    await snap(page, "lobby_waiting");

    // BATTLE before B accepted: the challenge waits for B
    await page.evaluate(() => delete window.__arcaneRefusal);
    await tap(page, 0, SQUAD.battle);
    await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? "")).toContain(friend.username);
    await snap(page, "battle_waiting");

    // --- B rejects: the OK dialog says so; OK goes back to the friendly brawl list
    await b.call("modify_social_pvp_invite", create(ModifySocialPvpInviteRequestSchema, { opponentId: me.id, challengeId: invites[0]!, action: SocialPvpInviteActions.CHALLENGE_REJECTED }), ModifySocialPvpInviteResponseSchema);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.dialog?.text ?? "")).not.toBe("");
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.state)).toBe("invalid");
    await snap(page, "rejected");
    await tap(page, (await page.evaluate(() => window.__arcaneSquad!.dialog!.tree))!, DIALOG.confirm);
    await ready(page, "friends");
    await expect.poll(() => page.evaluate((name) => window.__arcaneFriends?.rows.some((r) => r.name === name) ?? false, friend.username)).toBe(true);
    await snap(page, "back_to_brawls");

    // --- B challenges A: the banner over A's screen; DISMISS closes it. B again: ACCEPT opens the lobby, accepted
    const challengeA = async () =>
      (await b.call("modify_social_pvp_invite", create(ModifySocialPvpInviteRequestSchema, { opponentId: me.id, action: SocialPvpInviteActions.CHALLENGE_INVITE }), ModifySocialPvpInviteResponseSchema)).challengeId;
    const banner = () => page.evaluate(() => window.__arcaneBrawlInvite ?? null);
    await challengeA();
    await expect.poll(async () => (await banner())?.dismiss ?? null).not.toBeNull();
    expect((await banner())!.shown).toBe(friend.username);
    await snap(page, "invite_banner");
    const dismiss = (await banner())!.dismiss!;
    await page.mouse.click(dismiss.x, dismiss.y);
    await expect.poll(async () => (await banner())?.shown ?? null).toBeNull();
    await ready(page, "friends"); // the tap went to the banner, not to the list under it
    const challengeId = await challengeA();
    await expect.poll(async () => (await banner())?.accept ?? null).not.toBeNull();
    const acceptAt = (await banner())!.accept!;
    await page.mouse.click(acceptAt.x, acceptAt.y);
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.state)).toBe("accepted");
    expect((await page.evaluate(() => window.__arcaneBrawlLobby!)).name).toBe(friend.username);
    expect((await page.evaluate(() => window.__arcaneBrawlLobby!)).opponent).toBeNull();
    await snap(page, "accepted_from_banner");

    const bUnits = (await b.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.unitInventory.slice(0, 3).map((u) => u.definitionId);
    expect(bUnits.length).toBeGreaterThan(0);
    await b.call("social_pvp_squad_update", create(SocialPvpSquadUpdateRequestSchema, { challengeId, units: bUnits, leaderUnit: bUnits[0]! }), SocialPvpSquadUpdateResponseSchema);
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.opponent)).toEqual({ name: friend.username, units: bUnits.length, rank: null, bolstered: false }); // a friend's row shows no rank
    await snap(page, "opponent_squad");

    // --- A unleashes: the dialog, then A's units shown at their best; B gets A's squad marked unleashed
    const bolstered: boolean[] = [];
    b.onPush((m) => m.type === DynamicMessageType.SOCIAL_PVP_PLAYER_SQUAD_UPDATE_DYNAMIC_MESSAGE && bolstered.push(fromBinary(SocialPvpSquadUpdateDynamicMessageSchema, m.payload).isBolsterApplied));
    const levelsBefore = (await page.evaluate(() => window.__arcaneSquad!.units)).filter((l) => l !== null);
    expect(levelsBefore.length).toBeGreaterThan(0);
    await tap(page, 1, BRAWL_LOBBY.unleash);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.dialog?.text ?? "")).not.toBe("");
    await snap(page, "unleash_asked");
    await tap(page, (await page.evaluate(() => window.__arcaneSquad!.dialog!.tree))!, DIALOG.confirm);
    await expect.poll(() => bolstered.includes(true)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad!.units.filter((l) => l !== null))).not.toEqual(levelsBefore);
    // each slot with a unit carries the view's two bolster effects on the stage
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad!.stageEffects)).toBe(2 * levelsBefore.length);
    expect((await page.evaluate(() => window.__arcaneBrawlLobby!)).unleash).toBe(true);
    await snap(page, "unleashed");

    // --- the lobby left while the countdown runs, then resumed long after it ended (the page's clock moved past the
    // match timeout): the lobby says the challenge ran out at once, and its OK goes back to the brawl list
    await tap(page, 3, HUD_BACK); // the squad select's header: under it the lobby view (tree 1) and the picker (2)
    await ready(page, "friends");
    await page.clock.fastForward(10 * 60_000);
    const again = await page.evaluate((name) => window.__arcaneFriends!.rows.findIndex((r) => r.name === name), friend.username);
    await tap(page, 1, `${FRIENDS.content}/#${again}/${ROW.challengeResume}`);
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.dialog?.text ?? "")).not.toBe("");
    await snap(page, "resumed_ran_out");
    await tap(page, (await page.evaluate(() => window.__arcaneSquad!.dialog!.tree))!, DIALOG.confirm);
    await ready(page, "friends");
    expect(errors).toEqual([]);
  } finally {
    a.close();
    b.close();
    await context.close();
  }
});

/** Plays the started battle on auto to its result; returns what the battle screen shows. */
async function playOnAuto(page: Page) {
  await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
  await expect.poll(() => page.evaluate(() => (window.__arcaneBattle?.models ?? 0) > 0 || window.__arcaneBattle?.phase === "failed"), { timeout: 120_000 }).toBe(true);
  await turnAutoOn(page);
  await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 15 * 60_000, intervals: [2_000] }).toMatch(/^(result|failed)$/);
  const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
  expect(battle.phase, battle.notice).toBe("result");
  return battle;
}

// A friendly brawl against a server-played friend, to its result: on a single-player arcane-server with its battle
// server and its population (ARCANE_PROFILE=single ARCANE_POPULATION_SEED=<a seed>: a new account has server-played
// friends) the friend accepts at once and sends their
// squad with the answer, so the lobby opens counting down with the friend's squad in the opponent row. BATTLE plays the
// brawl; a live friend (B, on its own connection) challenges the player during it: the banner view's in-battle
// indicator shows instead of the banner, and the challenge is used up. The brawl plays on auto; the brawl's own result
// views show both players (the winner's shield on the winner) over the victory or defeat view; CONTINUE goes back to
// the friendly brawl list. (The friend-online banner has no end-to-end step: the server tells friends only when a
// player comes back after five minutes offline in real time; unit and real-view tests cover it.)
test("a friendly brawl against a server-played friend, to its result views", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(20 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 50;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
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
    await a.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    const me = (await a.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const api = await admin(url.origin, "brawls-e2e");
    await api.level(me.id, 30);
    const friends = (await a.call("friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema)).friends;
    if (!friends.length) throw new Error("this test needs a single-player arcane-server with its population (ARCANE_PROFILE=single ARCANE_POPULATION_SEED=<a seed>): a new account there has server-played friends");
    // B: a live friend who challenges the player during the brawl
    await b.login(crypto.randomUUID());
    await b.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const live = (await b.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await api.level(live.id, 30);
    await b.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id: me.id }), FriendsListModifyResponseSchema);
    await a.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST, id: live.id }), FriendsListModifyResponseSchema);
    a.close();
    await page.goto(url.href);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.social);
    await ready(page, "brawl-mode");
    await tap(page, 0, BRAWL_MODE.enter);
    await ready(page, "friends");
    await expect.poll(() => page.evaluate(() => window.__arcaneFriends?.rows.length ?? 0)).toBeGreaterThan(0);
    // a server-played friend's row (not B's)
    const row = await page.evaluate((liveName) => window.__arcaneFriends!.rows.findIndex((r) => r.brawl.length > 0 && r.name !== liveName), live.username);
    const name = await page.evaluate((i) => window.__arcaneFriends!.rows[i]!.name, row);
    await tap(page, 1, `${FRIENDS.content}/#${row}/${ROW.challenge}`);
    await ready(page, "squad");
    // accepted on the spot, the friend's squad sent with the answer
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.state)).toBe("accepted");
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.opponent?.name ?? null)).toBe(name);
    await snap(page, "server_friend_lobby");

    await tap(page, 0, SQUAD.battle);
    // --- B challenges the player once the battle is under way (past its wipe): the in-battle indicator, not the banner
    await expect.poll(() => page.evaluate(() => (window.__arcaneBattle?.phase === "battle" && window.__arcaneBattle.wipe === "gone") || window.__arcaneBattle?.phase === "failed"), { timeout: 300_000 }).toBe(true);
    await b.call("modify_social_pvp_invite", create(ModifySocialPvpInviteRequestSchema, { opponentId: me.id, action: SocialPvpInviteActions.CHALLENGE_INVITE }), ModifySocialPvpInviteResponseSchema);
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlInvite?.kind ?? null)).toBe("inBattle");
    expect((await page.evaluate(() => window.__arcaneBrawlInvite!)).shown).toBe(live.username);
    await snap(page, "in_battle_invite");
    // it opens, holds and closes; the challenge is used up (no banner after the battle)
    await expect.poll(() => page.evaluate(() => window.__arcaneBrawlInvite ?? null), { timeout: 30_000 }).toMatchObject({ kind: null, waiting: 0 });
    const battle = await playOnAuto(page);
    await snap(page, "brawl_result");
    const result = battle.result as unknown as { names: string[]; winners: boolean[]; view: string };
    expect(result.view).toBe("result");
    expect(result.names).toEqual([me.username, name]);
    expect(result.winners[0]).toBe(!result.winners[1]);
    await tapContinue(page);
    await ready(page, "friends");
    await snap(page, "after_result");
    expect(await page.evaluate(() => window.__arcaneBrawlInvite?.kind ?? null)).toBeNull();
  } finally {
    a.close();
    b.close();
    await context.close();
  }
});
