import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  ModifySocialPvpInviteRequestSchema,
  ModifySocialPvpInviteResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  SocialPvpInviteActions,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { BRAWL_MODE } from "../../src/screens/brawl-mode";
import { HOME_BATTLE, HUD_BACK } from "../../src/screens/home-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// A friend's challenge the player missed, as the player sees it: friend B challenges the page's player (A) and
// withdraws the challenge before A answers. A opens BATTLE, FRIENDLY BRAWLS and the friendly brawl list: B's row
// carries the missed-challenge badge. Leaving the list (back) tells the server the missed challenges were seen
// (reset_missed_social_pvp_invites with B, on the wire); the list opened again shows no badge, and the server's
// friends list for A says B's missed challenges are 0.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on an arcane-server with a battle server (friends are live
// players then) and its admin API on; the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set
// imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;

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

/** the challenges from `friendId` the connection's player missed, as the server's friends list says */
const missedOf = async (c: Connection, friendId: string) =>
  (await c.call("friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema)).friends.find((f) => f.profile?.id === friendId)?.socialPvpStats?.invitesMissed ?? -1;

const badgeOf = (page: Page, name: string) => page.evaluate((n) => window.__arcaneFriends?.rows.find((r) => r.name === n)?.brawlBadge ?? null, name);

test("a friend's withdrawn challenge badges the friend's brawl row until the list is left", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(6 * 60_000);
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  let resets = 0;
  page.on("websocket", (ws) => ws.on("framesent", (f) => void (Buffer.from(f.payload).includes("reset_missed_social_pvp_invites") && resets++)));
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  const a = new Connection(url.origin);
  const b = new Connection(url.origin);
  let anon = "";
  let friendId = "";
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    const api = await admin(url.origin, "missed-invites-e2e");
    anon = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    await a.login(anon);
    const me = (await a.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await api.level(me.id, 30);
    await b.login(crypto.randomUUID());
    await b.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const friend = (await b.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    friendId = friend.id;
    await api.level(friend.id, 30);
    await b.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id: me.id }), FriendsListModifyResponseSchema);
    await a.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST, id: friend.id }), FriendsListModifyResponseSchema);
    // B challenges A and withdraws it before A answers: A missed it
    const challengeId = (await b.call("modify_social_pvp_invite", create(ModifySocialPvpInviteRequestSchema, { opponentId: me.id, action: SocialPvpInviteActions.CHALLENGE_INVITE }), ModifySocialPvpInviteResponseSchema)).challengeId;
    await b.call("modify_social_pvp_invite", create(ModifySocialPvpInviteRequestSchema, { opponentId: me.id, challengeId, action: SocialPvpInviteActions.CHALLENGE_CANCELED }), ModifySocialPvpInviteResponseSchema);
    expect(await missedOf(a, friend.id)).toBe(1);
    a.close();

    await page.goto(url.href);
    await skipTutorialFirst(page); // the guide steps the new level opened
    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.social);
    await ready(page, "brawl-mode");
    await tap(page, 0, BRAWL_MODE.enter);
    await ready(page, "friends");
    await expect.poll(() => badgeOf(page, friend.username)).toBe(true);
    expect(resets).toBe(0);

    // back: the missed challenge is reported seen; the list again shows no badge
    await tap(page, 2, HUD_BACK); // the friends screen: its header is its third view
    await ready(page, "brawl-mode");
    expect(resets).toBe(1);
    await tap(page, 0, BRAWL_MODE.enter);
    await ready(page, "friends");
    await expect.poll(() => badgeOf(page, friend.username)).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    b.close();
  }
  // the server holds it seen
  const check = new Connection(url.origin);
  try {
    await check.login(anon);
    expect(await missedOf(check, friendId)).toBe(0);
  } finally {
    check.close();
  }
});
