import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import {
  ChatChannelType,
  ChatMessageResponseSchema,
  ChatMessageSchema,
  ChatMessageType,
  ClubInviteRequestSchema,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  ClubInviteResponseSchema,
  ClubRequestSchema,
  ClubResponseSchema,
  ClubRole,
  ClubSupportRequestType,
  PlayerRequestSchema,
  PlayerResponseSchema,
  RequestClubSupportRequestSchema,
  RequestClubSupportResponseSchema,
  SocialPvpOpenChallengeRequestSchema,
  SocialPvpOpenChallengeResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { CHAT, MESSAGE } from "../../src/screens/club-chat-bindings";
import { REQ, REQUESTS } from "../../src/screens/club-requests-bindings";
import { ACTIONS, FORM, HUB, LIST, MEMBER } from "../../src/screens/clubs-bindings";
import { POPUP } from "../../src/screens/collection-bindings";
import { MANAGE } from "../../src/screens/club-invite-manage";
import { INVITE_POPUP, INVITE_ROW, INVITES } from "../../src/screens/club-invites";
import { anonIdKey } from "../../src/screens/connect";
import { SOCIAL_TAB } from "../../src/screens/friends-bindings";
import { HOME_QUESTS } from "../../src/screens/home-quests";
import { HOME_SOCIAL } from "../../src/screens/home-social";
import { QuestTab, TABS } from "../../src/screens/quests-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { DIALOG } from "../../src/screens/guide-dialog";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// End to end against a running arcane-server (multiplayer, admin UI on loopback): a new account (raised to level 30
// through the admin API: clubs open at 4, Friendly Brawls at 27) opens the club house: the social section's CLUB tab shows the
// club list; it creates a club with the club form (name and description typed, policy, required level), lands in its
// lobby, and a second account (the test's own connection) joins it. The lobby's roster shows both; the leader promotes
// the member (co-leader on the server), demotes them, sends them a gift (SEND A GIFT: the store at the friend gift pack), edits the club's description in the settings popup. The member
// asks for club support, the leader fulfils it in REQUESTS. The member writes in the club chat and the leader sees it
// arrive (the server's push), then answers from the message field (stored on the server); both post an open Friendly
// Brawls challenge (SEND BRAWLS INVITE in the browser), the posts show CHALLENGE, and tapping the clubmate's
// challenges them through the post: the friendly brawl lobby opens on the clubmate (back returns to the chat). The quest
// screen's CLUB tab shows the club quests. The leader kicks the member, then leaves (LEAVE twice: what it costs is said first) and the
// club list shows again. Screenshots go to ARCANE_E2E_SHOTS (default test-results/e2e/clubs).
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. http://127.0.0.1:18880/play/); the persistent
// Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin, else ARCANE_E2E_CONTENT_ZIP is
// imported first.
const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/clubs";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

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

async function type(page: Page, text: string): Promise<void> {
  await page.locator(".view-input").fill(text);
  await page.locator(".view-input").press("Enter");
}

test("a club created, joined by another player, its members promoted and kicked, its requests, chat and quests, then left", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(30 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const other = new Connection(url.origin);
    await other.login(crypto.randomUUID());
    const playerOf = async (c: Connection): Promise<Player> => (await c.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      await other.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const me = await playerOf(conn);
      const them = await playerOf(other);
      const api = await admin(url.origin, "clubs-e2e");
      await api.post(`players/${me.id}/level`, { level: 30 });
      await api.post(`players/${them.id}/level`, { level: 30 });
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await snap(page, "home");

      // --- the club house: the CLUB tab without a club is the club list
      await tap(page, 0, HOME_SOCIAL);
      await ready(page, "clubs");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.create)).toBe(true);
      await snap(page, "club_list");

      // --- the list's filter popup: the policies and the club types, ALL / DEFAULT checked; OPEN checked, then the
      // outside closes it and the list is asked for again so filtered
      await tap(page, 1, LIST.filter);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.filter ?? null)).toMatchObject({ filter: -1, sort: -1 });
      expect((await page.evaluate(() => window.__arcaneClubList!.filter!)).filters.length).toBe(4);
      await snap(page, "club_list_filter");
      await tap(page, 7, `${POPUP.filters}/Viewport/Content/#0`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.filter?.filter ?? null)).toBe(0);
      await page.mouse.click(5, 5);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.filter ?? null)).toBeNull();
      await snap(page, "club_list_filtered");

      // --- CREATE CLUB: the form, name and description typed, by request, required level 2
      await tap(page, 1, LIST.create);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.form?.policy)).toBe(1);
      await tap(page, 3, FORM.create); // empty: the form says what is missing
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.form?.errors)).toEqual(["name", "description"]);
      const name = `Club ${String(Date.now()).slice(-6)}`;
      await tap(page, 3, FORM.name);
      await type(page, name);
      await tap(page, 3, FORM.description);
      await type(page, "We battle every day");
      await tap(page, 3, FORM.byRequest);
      await tap(page, 3, FORM.plus);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.form)).toMatchObject({ name, description: "We battle every day", policy: 2, level: "2" });
      await snap(page, "create_form");
      await tap(page, 3, FORM.create);
      await ready(page, "club-hub");
      await expect.poll(async () => (await playerOf(conn)).clubRole).toBe(ClubRole.LEADER_ROLE);
      const clubId = (await playerOf(conn)).clubId;
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.name)).toBe(name);
      expect(await page.evaluate(() => window.__arcaneClubHub!)).toMatchObject({ description: "We battle every day", level: "2", members: "1 / 50", settings: true });
      await snap(page, "club_hub");

      // --- another player asks to join the BY REQUEST club (its leader is active: the request waits, no club yet); the
      // leader's invitation of the player who asked accepts the request; the lobby (CLUB tab again) lists both
      const asked = await other.call("invite_to_club", create(ClubInviteRequestSchema, { clubId, playerId: them.id }), ClubInviteResponseSchema);
      expect(asked.club).toBeUndefined();
      const joined = await conn.call("invite_to_club", create(ClubInviteRequestSchema, { clubId, playerId: them.id }), ClubInviteResponseSchema);
      expect(joined.club?.roster.length).toBe(2);
      await tap(page, 0, SOCIAL_TAB.chat.tab);
      await ready(page, "club-chat");
      await tap(page, 0, SOCIAL_TAB.club.tab);
      await ready(page, "club-hub");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.roster.map((r) => r.role))).toEqual(["Leader", "Member"]);

      // --- the roster's sort popup: the sort column alone, DEFAULT (by role) checked; JOIN DATE sorts as it is tapped
      // and the heading names it; DEFAULT again, then the outside closes the popup
      expect(await page.evaluate(() => window.__arcaneClubHub?.sort)).toBe("CLUB_SORT_ROLE");
      await tap(page, 1, HUB.sort);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.sortPopup?.sort ?? null)).toBe(-1);
      await snap(page, "roster_sort");
      await tap(page, 6, `${POPUP.sorts}/Viewport/Content/#3`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.sort)).toBe("CLUB_SORT_JOIN_DATE");
      await tap(page, 6, POPUP.default);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.sort)).toBe("CLUB_SORT_ROLE");
      await page.mouse.click(5, 5);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.sortPopup ?? null)).toBeNull();
      // --- INVITES (the leader): the club's join requests popup (nobody asked: the empty label); its close button closes it
      await tap(page, 1, HUB.invites);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.joinRequests ?? null)).toEqual({ rows: [], empty: true });
      await snap(page, "join_requests");
      await tap(page, 7, MANAGE.close);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.joinRequests ?? null)).toBeNull();

      // --- the member's choices: profile, promote, kick, gift; PROMOTE makes a co-leader, DEMOTE a member again
      await tap(page, 1, `${HUB.content}/#1/${MEMBER.bg}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.choices)).toEqual(["PLAYER PROFILE", "PROMOTE", "KICK", "SEND A GIFT"]);
      await snap(page, "member_choices");
      await tap(page, 5, `${ACTIONS.content}/#1`);
      const roleOf = async (id: string) => (await conn.call("get_club", create(ClubRequestSchema, { id: clubId }), ClubResponseSchema)).club!.roster.find((r) => r.player?.id === id)?.player?.clubRole;
      await expect.poll(() => roleOf(them.id)).toBe(ClubRole.CO_LEADER_ROLE);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.roster.map((r) => r.role))).toEqual(["Leader", "Co-Leader"]);
      await tap(page, 1, `${HUB.content}/#1/${MEMBER.bg}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.choices)).toEqual(["PLAYER PROFILE", "PROMOTE", "DEMOTE", "KICK", "SEND A GIFT"]);
      await tap(page, 5, `${ACTIONS.content}/#2`);
      await expect.poll(() => roleOf(them.id)).toBe(ClubRole.MEMBER_ROLE);
      // SEND A GIFT: the store at the friend gift pack; back to the lobby
      await tap(page, 1, `${HUB.content}/#1/${MEMBER.bg}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.choices)).toEqual(["PLAYER PROFILE", "PROMOTE", "KICK", "SEND A GIFT"]);
      await tap(page, 5, `${ACTIONS.content}/#3`);
      await ready(page, "store");
      await expect.poll(() => page.evaluate(() => window.__arcaneStore?.gifts.includes(true) ?? false)).toBe(true);
      await snap(page, "member_gift_store");
      await tap(page, 2, HUD_BACK);
      await ready(page, "club-hub");

      // --- the club's settings (its avatar is the settings button): a new description
      await tap(page, 1, HUB.settings);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.settingsForm?.submit)).toBe(false);
      await tap(page, 3, FORM.description);
      await type(page, "Battles and friends");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.settingsForm?.submit)).toBe(true);
      await snap(page, "settings");
      await tap(page, 3, FORM.ok);
      await expect.poll(async () => (await conn.call("get_club", create(ClubRequestSchema, { id: clubId }), ClubResponseSchema)).club!.settings?.description).toBe("Battles and friends");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.description)).toBe("Battles and friends");

      // --- REQUESTS: the member asks for energy, the leader fulfils it
      await other.call("request_club_support", create(RequestClubSupportRequestSchema, { supportRequestType: ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY }), RequestClubSupportResponseSchema);
      await tap(page, 0, SOCIAL_TAB.requests.tab);
      await ready(page, "club-requests");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubRequests?.rows.map((r) => [r.kind, r.buttons]))).toEqual([["support", ["fulfill"]]]);
      await snap(page, "requests");
      await tap(page, 1, `${REQUESTS.content}/#0/${REQ.fulfill}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubRequests?.empty)).toBe(true);

      // --- CHAT: the club's channel chosen (the chat opens on GLOBAL); the member's message arrives (pushed); the
      // leader answers from the field
      await tap(page, 0, SOCIAL_TAB.chat.tab);
      await ready(page, "club-chat");
      const listed = await page.evaluate(() => window.__arcaneClubChat!.channels);
      // the club's own lines (the member's joining) in its system channel, in the player's language, written from their
      // text keys (the server sends them on the club's system channel)
      const system = listed.findIndex((label) => label.includes("[SYSTEM]"));
      expect(system, JSON.stringify(listed)).toBeGreaterThanOrEqual(0);
      await tap(page, 1, `${CHAT.channels}/#${system}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.selected)).toBe(listed[system]);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.messages.map((m) => m.text) ?? [])).toContainEqual(expect.stringContaining(`${them.username} joined the Club!`));
      // the club's channel: the players' messages
      await tap(page, 1, `${CHAT.channels}/#${listed.indexOf(name)}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.selected)).toBe(name);
      await other.call("send_message", create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, message: "hello leader", channelType: ChatChannelType.CLUB_CHANNEL, channelName: clubId }), ChatMessageResponseSchema);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.messages.map((m) => m.text))).toContain("hello leader");
      await tap(page, 1, CHAT.input);
      await type(page, "welcome!");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.messages.map((m) => m.text))).toContain("welcome!");
      await expect.poll(async () => (await other.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).chatHistory.map((m) => m.message)).toContain("welcome!");
      // SEND BRAWLS INVITE posts an open challenge (the post arrives as a push); the clubmate's post shows CHALLENGE, and
      // tapping it challenges them through the post: the brawl lobby on the clubmate
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.challenge)).toBe(true);
      await tap(page, 1, CHAT.challenge);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.messages.filter((m) => m.challenge).length)).toBe(1);
      await other.call("send_social_pvp_open_challenge", create(SocialPvpOpenChallengeRequestSchema, { channelNames: [clubId] }), SocialPvpOpenChallengeResponseSchema);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubChat?.messages.filter((m) => m.challenge).map((m) => m.text.toUpperCase()))).toEqual([
        `${me.username} IS LOOKING FOR FRIENDLY BRAWLS.`.toUpperCase(),
        `${them.username} IS LOOKING FOR FRIENDLY BRAWLS.`.toUpperCase(),
      ]);
      await snap(page, "chat_posts");
      const posts = await page.evaluate(() => window.__arcaneClubChat!.messages.map((m) => m.challenge));
      await tap(page, 1, `${CHAT.feed}/#${posts.length - 1 - posts.lastIndexOf(true)}/${MESSAGE.challenge}`); // the feed holds the newest first
      await ready(page, "squad");
      await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby?.name)).toBe(them.username);
      await snap(page, "chat_challenge_lobby");
      await tap(page, 3, HUD_BACK); // the squad select's header (after the lobby view)
      await ready(page, "club-chat");
      await snap(page, "chat");

      // --- club quests: the quest screen's CLUB tab
      await tap(page, 2, "Overlay Canvas/Home Button");
      await ready(page, "home");
      await tap(page, 0, HOME_QUESTS.tile);
      await ready(page, "quests");
      await tap(page, 0, TABS[QuestTab.Club]);
      await ready(page, "club-quests");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubQuests?.club)).toBe(name);
      expect((await page.evaluate(() => window.__arcaneClubQuests!)).rows.length).toBeGreaterThan(0);
      await snap(page, "club_quests");

      // --- kick the member, then leave (LEAVE asks in the confirm dialog, its button leaves): the club list again
      await tap(page, 2, "Overlay Canvas/Home Button");
      await ready(page, "home");
      await tap(page, 0, HOME_SOCIAL);
      await ready(page, "club-hub");
      await tap(page, 1, `${HUB.content}/#1/${MEMBER.bg}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.choices?.length)).toBe(4);
      await tap(page, 5, `${ACTIONS.content}/#2`);
      await expect.poll(async () => (await playerOf(other)).clubId).toBe("");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.roster.length)).toBe(1);
      await tap(page, 1, HUB.leave);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubHub?.dialog ?? "")).not.toBe("");
      await snap(page, "leave_question");
      await tap(page, 8, DIALOG.confirm); // the dialog over the hub's eight views
      await ready(page, "clubs");
      await expect.poll(async () => (await playerOf(conn)).clubId).toBe("");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubList?.create)).not.toBeUndefined();
      await snap(page, "left");

      // --- an invite from another club: the other player founds a club and invites the player; the INVITES tab lists
      // it, VIEW INVITE opens its popup (the club and the inviter named), DECLINE turns it down and the row goes
      const theirs = `Owls ${Date.now() % 100000}`;
      await other.call("create_club", create(CreateClubRequestSchema, { name: theirs }), CreateClubResponseSchema);
      await other.call("invite_to_club", create(ClubInviteRequestSchema, { playerId: me.id }), ClubInviteResponseSchema);
      await tap(page, 0, SOCIAL_TAB.invites.tab);
      await ready(page, "club-invites");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubInvites?.clubs ?? [])).toContain(theirs);
      const row = (await page.evaluate(() => window.__arcaneClubInvites!.clubs)).indexOf(theirs);
      await tap(page, 1, `${INVITES.content}/#${row}/${INVITE_ROW.viewInvite}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubInvites?.popup ?? null)).toContain(theirs);
      await snap(page, "invite_popup");
      await tap(page, 3, INVITE_POPUP.decline);
      await expect.poll(() => page.evaluate(() => window.__arcaneClubInvites?.clubs ?? [])).not.toContain(theirs);
      expect(await page.evaluate(() => window.__arcaneClubInvites?.popup ?? null)).toBeNull();
      await snap(page, "invite_declined");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
      other.close();
    }
  } finally {
    await context.close();
  }
});
