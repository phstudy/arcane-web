import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import {
  ChatChannelType,
  ChatMessageResponseSchema,
  ChatMessageSchema,
  ChatMessageType,
  ClubInvitePolicy,
  ClubInviteRequestSchema,
  ClubInviteResponseSchema,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  GetBlockedChatUsersRequestSchema,
  GetBlockedChatUsersResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { POPUP } from "../../src/screens/chat-popup";
import { BLOCKED, SETTINGS } from "../../src/screens/chat-settings-bindings";
import { CHAT, MESSAGE } from "../../src/screens/club-chat-bindings";
import { ACTIONS } from "../../src/screens/clubs-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { SOCIAL_TAB } from "../../src/screens/friends-bindings";
import { HOME_RAIDS } from "../../src/screens/home-raids";
import { HOME_SOCIAL } from "../../src/screens/home-social";
import { SELECT } from "../../src/screens/raids-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// End to end against a running arcane-server (multiplayer, admin UI on loopback): two new accounts raised to level 30
// (Friendly Brawls open), the other player's club joined by the browser's player, an emote granted. The social
// section's CHAT tab lists GLOBAL, BRAWLS INVITES and the club's two channels and opens on GLOBAL; a message typed in
// GLOBAL comes back (the server's echo); in the club channel the clubmate's message arrives, the emote keyboard sends
// an emote, the system channel takes no message. A tap on the clubmate's avatar offers PROFILE / ADD FRIEND / MUTE /
// REPORT; MUTE blocks them on the server, their messages go and the alert text says so; MANAGE lists them, UNMUTE
// empties the list. The club adventures' chat button opens the chat popup on the club channel: a message typed there
// arrives, the close button closes it. Screenshots go to ARCANE_E2E_SHOTS (default test-results/e2e/chat-misc).
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. http://127.0.0.1:19880/play/); the persistent
// Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin, else ARCANE_E2E_CONTENT_ZIP is
// imported first.
const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/chat-misc";
/** an emote item with a picture (the emote keyboard's first) */
const EMOTE = 5224180711975264;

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

const chat = (page: Page) => page.evaluate(() => window.__arcaneClubChat ?? null);

test("chat channels, emotes, a player muted and unmuted, the chat popup", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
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
      const api = await admin(url.origin, "chat-misc-e2e");
      await api.post(`players/${me.id}/level`, { level: 30 });
      await api.post(`players/${them.id}/level`, { level: 30 });
      await api.post(`players/${me.id}/items`, { item_id: EMOTE, delta: 1 });
      const clubName = `Chatters ${them.id.slice(0, 5)}`;
      const club = (await other.call("create_club", create(CreateClubRequestSchema, { name: clubName, settings: { invitePolicy: ClubInvitePolicy.OPEN_INVITE_POLICY, levelRequirement: 1n } }), CreateClubResponseSchema)).club!;
      expect((await conn.call("invite_to_club", create(ClubInviteRequestSchema, { clubId: club.id, playerId: me.id }), ClubInviteResponseSchema)).club?.roster.length).toBe(2);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // --- the CHAT tab: its channels, opened on GLOBAL; a message there comes back
      await tap(page, 0, HOME_SOCIAL);
      await tap(page, 0, SOCIAL_TAB.chat.tab);
      await ready(page, "club-chat");
      await expect.poll(async () => (await chat(page))?.channels).toEqual(["GLOBAL", "BRAWLS INVITES", "CLUB", clubName, `${clubName}<br>[SYSTEM]`]);
      expect(await chat(page)).toMatchObject({ selected: "GLOBAL", canSend: true, challenge: true });
      await tap(page, 1, CHAT.input);
      await type(page, "hello everyone");
      await expect.poll(async () => (await chat(page))?.messages.map((m) => m.text)).toContain("hello everyone");
      await snap(page, "chat_global");

      // --- BRAWLS INVITES takes no message; the club channel: the clubmate's message arrives
      await tap(page, 1, `${CHAT.channels}/#1`);
      await expect.poll(async () => [(await chat(page))?.selected, (await chat(page))?.canSend, (await chat(page))?.challenge]).toEqual(["BRAWLS INVITES", false, false]);
      await tap(page, 1, `${CHAT.channels}/#3`);
      await expect.poll(async () => (await chat(page))?.selected).toBe(clubName);
      await other.call("send_message", create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, message: "hi <b>clubmate", channelType: ChatChannelType.CLUB_CHANNEL, channelName: club.id }), ChatMessageResponseSchema);
      await expect.poll(async () => (await chat(page))?.messages.map((m) => m.text)).toContain("hi <b>clubmate");

      // --- emotes: the keyboard holds the granted emote; tapped, it is sent and shows as an emote
      await tap(page, 1, CHAT.emotes);
      await expect.poll(async () => (await chat(page))?.emotes ?? 0).toBeGreaterThan(0);
      await snap(page, "emote_keyboard");
      await tap(page, 1, `${CHAT.emoteList}/#0`);
      await expect.poll(async () => (await chat(page))?.messages.filter((m) => m.emote).length).toBe(1);
      await snap(page, "emote_sent");

      // --- the clubmate's avatar: their choices; MUTE blocks them (their messages go, the alert says so)
      const texts = (await chat(page))!.messages.map((m) => m.text);
      await tap(page, 1, `${CHAT.feed}/#${texts.length - 1 - texts.indexOf("hi <b>clubmate")}/${MESSAGE.avatarRoot}`);
      await expect.poll(async () => (await chat(page))?.menu).toEqual(["PROFILE", "ADD FRIEND", "MUTE", "REPORT"]);
      await snap(page, "player_menu");
      await tap(page, 3, `${ACTIONS.content}/#2`);
      await expect.poll(async () => (await conn.call("get_blocked_users", create(GetBlockedChatUsersRequestSchema, {}), GetBlockedChatUsersResponseSchema)).players.map((p) => p.id)).toEqual([them.id]);
      await expect.poll(async () => (await chat(page))?.alert).toBe(`${them.username} has been muted.`);
      expect((await chat(page))!.messages.map((m) => m.text)).not.toContain("hi <b>clubmate");
      await snap(page, "muted_alert");

      // --- MANAGE: the muted players; UNMUTE empties the list
      await tap(page, 1, CHAT.manage);
      await expect.poll(async () => (await chat(page))?.blocked).toEqual({ title: "MUTED PLAYERS", players: [them.username], empty: false });
      await snap(page, "manage");
      await tap(page, 3, `${SETTINGS.content}/#0/${BLOCKED.unblock}`);
      await expect.poll(async () => (await chat(page))?.blocked).toEqual({ title: "MUTED PLAYERS", players: [], empty: true });
      await expect.poll(async () => (await conn.call("get_blocked_users", create(GetBlockedChatUsersRequestSchema, {}), GetBlockedChatUsersResponseSchema)).players.length).toBe(0);
      await snap(page, "manage_empty");
      await tap(page, 3, SETTINGS.close);
      await expect.poll(async () => (await chat(page))?.blocked).toBeNull();

      // --- the club's system channel takes no message
      await tap(page, 1, `${CHAT.channels}/#4`);
      await expect.poll(async () => [(await chat(page))?.canSend, (await chat(page))?.challenge]).toEqual([false, false]);
      await snap(page, "system_channel");

      // --- the club adventures' chat button: the chat popup on the club channel
      await tap(page, 2, "Overlay Canvas/Home Button");
      await ready(page, "home");
      await tap(page, 0, HOME_RAIDS.tile);
      await ready(page, "raids");
      await tap(page, 0, SELECT.chat);
      await expect.poll(() => page.evaluate(() => window.__arcaneChatPopup?.header)).toBe(clubName);
      await tap(page, 2, POPUP.input);
      await type(page, "from the popup");
      await expect.poll(() => page.evaluate(() => window.__arcaneChatPopup?.messages.map((m) => m.text))).toContain("from the popup");
      await expect.poll(async () => (await other.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).chatHistory.map((m) => m.message)).toContain("from the popup");
      await snap(page, "chat_popup");
      await tap(page, 2, POPUP.close);
      await expect.poll(() => page.evaluate(() => window.__arcaneChatPopup ?? null)).toBeNull();
      await snap(page, "chat_popup_closed");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
      other.close();
    }
  } finally {
    await context.close();
  }
});
