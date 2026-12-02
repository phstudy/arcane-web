import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { EV, GROUP } from "../../src/screens/events-bindings";
import { ACTIONS } from "../../src/screens/friends";
import { FRIENDS, ROW, SOCIAL_TAB } from "../../src/screens/friends-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { HOME_PROFILE, HOME_SOCIAL, HUD_SETTINGS } from "../../src/screens/home-social";
import { BOARD_TAB, LC } from "../../src/screens/leaderboard-bindings";
import { EDIT, PROFILE } from "../../src/screens/profile-bindings";
import { LINK, SETTINGS } from "../../src/screens/settings-bindings";
import { skipTutorialFirst } from "./new-account";
import { TIME_SETTINGS } from "../../src/screens/time-settings";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// Friends, the profile, the settings and a leaderboard contest end to end, as a player uses them: a new account on a
// running arcane-server (single-player profile: server-played friends and a server-played population) opens the
// friends from the club house, claims and sends free gifts (GIFT tapped twice: one gift), opens a friend's profile,
// renames itself from its own profile, opens the running leaderboard contest from the limited time events and
// switches its boards, and switches the language in the settings (the home screen comes back in it). Steps are
// screenshotted to ARCANE_E2E_SHOTS (default test-results/e2e/social-settings).
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. http://127.0.0.1:18590/play/), started
// with SERVER_SETUP: the single-player profile and a fresh database at a pinned game date (a Wednesday: the Monday
// leaderboard contest runs all day), so the run never depends on the real date (tools/e2e-server.sh takes both as
// variables; so does the lab script's start). The spec stops naming them when the server is not so (no server-played
// friends, no running contest). The content set comes from ensureContent: the profile's, imported again from
// ARCANE_E2E_CONTENT_ZIP when its Japanese is not the server's (it would show in English).
const GAME_EPOCH = "2024-01-03";
const SERVER_SETUP = `ARCANE_PROFILE=single ARCANE_GAME_EPOCH=${GAME_EPOCH} ARCANE_POPULATION_SEED=<a seed> and a fresh database`;

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/social-settings";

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

const coins = (p: Player, id: bigint) => p.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
const FRIEND_COIN = 1033093911628411n;

test("friends' gifts, a friend's profile, a rename, a leaderboard contest and a language switch", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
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
    const { english } = await ensureContent(page);
    expect(english, `the language switch needs the server's Japanese: set ARCANE_E2E_CONTENT_ZIP to the server's content set (it is imported again)`).not.toContain("Japanese");
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      // the server as this spec needs it, else stop at once naming the setup: a new account has server-played friends
      // only on a single-player server (its date shows in the running contest, checked where the contest opens: the
      // wire carries real time, not the game calendar)
      const seeded = await conn.call("friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema);
      if (!seeded.friends.length) throw new Error(`this spec needs a single-player arcane-server (${SERVER_SETUP}): a new account there has server-played friends; this server gave it none`);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await snap(page, "home");

      // --- friends: the club house opens the social section (its CLUB tab), the FRIENDS tab the friends; claim a gift,
      // send one (GIFT twice: one gift), then GIFT ALL
      await tap(page, 0, HOME_SOCIAL);
      await expect(page.locator('.screen.clubs[data-ready="true"], .screen.club-hub[data-ready="true"]')).toBeVisible({ timeout: 120_000 });
      await tap(page, 0, SOCIAL_TAB.friends.tab);
      await ready(page, "friends");
      await expect.poll(() => page.evaluate(() => window.__arcaneFriends?.rows.length ?? 0)).toBeGreaterThan(0);
      const friends = (await page.evaluate(() => window.__arcaneFriends!))!;
      expect(friends.count).toMatch(/^\d+ \/ 50$/);
      await snap(page, "friends");
      const coinsBefore = coins(await server(), FRIEND_COIN);
      const claimRow = friends.rows.findIndex((r) => r.buttons.includes("claim"));
      if (claimRow >= 0) {
        await tap(page, 1, `${FRIENDS.content}/#${claimRow}/${ROW.claim}`);
        await expect.poll(async () => coins(await server(), FRIEND_COIN)).toBe(coinsBefore + 1n);
        await expect.poll(() => page.evaluate(() => window.__arcaneFriends!.coins)).toMatch(new RegExp(`^${coinsBefore + 1n} / `));
      }
      const giftRow = (await page.evaluate(() => window.__arcaneFriends!.rows)).findIndex((r) => r.buttons.includes("gift"));
      expect(giftRow).toBeGreaterThanOrEqual(0);
      const giftAt = (await locate(page, 1, `${FRIENDS.content}/#${giftRow}/${ROW.gift}`))!;
      await page.mouse.click(giftAt.x, giftAt.y);
      await page.mouse.click(giftAt.x, giftAt.y);
      await expect.poll(() => page.evaluate((i) => window.__arcaneFriends!.rows[i]!.buttons.includes("gift"), giftRow)).toBe(false);
      await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? "")).toBe("Gift Sent"); // the alert text
      const listed = await conn.call("friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema);
      const name = (await page.evaluate((i) => window.__arcaneFriends!.rows[i]!.name, giftRow));
      expect(listed.friends.find((f) => f.profile?.username === name)?.socialInfo?.canFriendGrantItem).toBe(false);
      await snap(page, "gift_sent");
      await tap(page, 1, FRIENDS.giftAll);
      await expect.poll(() => page.evaluate(() => window.__arcaneFriends!.giftAll)).not.toBe(true);
      await snap(page, "gift_all");

      // a friend's row → PROFILE → their profile with ADD FRIEND hidden (already friends)
      await tap(page, 1, `${FRIENDS.content}/#0/${ROW.name}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneFriends!.options)).toEqual(["action", "negative"]);
      await snap(page, "friend_options");
      await tap(page, 3, ACTIONS.action);
      await ready(page, "profile");
      await expect.poll(() => page.evaluate(() => window.__arcaneProfile?.name ?? "")).toBe(friends.rows[0]!.name);
      expect((await page.evaluate(() => window.__arcaneProfile!)).addFriend).toBe(false);
      await snap(page, "friend_profile");
      await tap(page, 1, HUD_BACK);
      await ready(page, "friends");

      // --- the friendly brawl tab: the same friends with CHALLENGE instead of the gifts; BRAWLS INVITES lists the
      // open challenges (none)
      await tap(page, 0, SOCIAL_TAB.socialPvp.tab);
      await expect.poll(() => page.evaluate(() => window.__arcaneFriends?.rows.map((r) => r.brawl[0] ?? "") ?? [])).toEqual(friends.rows.map(() => expect.stringMatching(/^challenge/)));
      expect((await page.evaluate(() => window.__arcaneFriends!)).rows.map((r) => r.name).sort()).toEqual(friends.rows.map((r) => r.name).sort());
      await snap(page, "brawls_tab");
      // CHALLENGE on the first friend: a server-played friend accepts at once; the squad select opens under the
      // brawl lobby with the friend's name and the countdown to the battle; back to the list
      const challenged = (await page.evaluate(() => window.__arcaneFriends!.rows[0]!.name))!;
      await tap(page, 1, `${FRIENDS.content}/#0/${ROW.challenge}`);
      await ready(page, "squad");
      await expect.poll(() => page.evaluate(() => window.__arcaneBrawlLobby ?? null)).toMatchObject({ name: challenged, state: "accepted", unleash: true });
      expect((await page.evaluate(() => window.__arcaneBrawlLobby!)).timer).not.toBeNull();
      await snap(page, "brawl_lobby");
      await tap(page, 3, HUD_BACK); // the squad select's header: under it the lobby view (tree 1) and the picker (2)
      await ready(page, "friends");
      await tap(page, 1, FRIENDS.socialPvpTab);
      await expect.poll(() => page.evaluate(() => window.__arcaneFriends?.tab)).toBe("challenges");
      expect((await page.evaluate(() => window.__arcaneFriends!)).empty).toBe(true);
      await tap(page, 2, HUD_BACK);
      await ready(page, "home");

      // --- the player's own profile: the avatar → EDIT → a new name → ACCEPT
      await tap(page, 0, HOME_PROFILE);
      await ready(page, "profile");
      await expect.poll(() => page.evaluate(() => window.__arcaneProfile?.editable ?? false)).toBe(true);
      await snap(page, "own_profile");
      await tap(page, 0, PROFILE.edit);
      await expect.poll(() => page.evaluate(() => window.__arcaneProfile?.edit !== null)).toBe(true);
      await tap(page, 2, EDIT.input);
      await page.locator(".view-input").fill("Tester 42");
      await page.locator(".view-input").press("Enter");
      await expect.poll(() => page.evaluate(() => window.__arcaneProfile!.edit?.accept)).toBe(true);
      await snap(page, "edit_profile");
      await tap(page, 2, EDIT.accept);
      await expect.poll(() => page.evaluate(() => window.__arcaneProfile!.edit)).toBeNull();
      // the name field drops white space, as the game's name rule does
      await expect.poll(() => page.evaluate(() => window.__arcaneProfile!.name)).toBe("Tester42");
      expect((await server()).username).toBe("Tester42");
      await snap(page, "renamed");
      await tap(page, 1, HUD_BACK);
      await ready(page, "home");

      // --- the running leaderboard contest, from the limited time events (the contest card after the groups)
      await tap(page, 0, HOME_EVENTS.event);
      await ready(page, "events");
      await expect.poll(() => page.evaluate(() => window.__arcaneEvents?.groups.length ?? 0)).toBeGreaterThan(0);
      const names = (await page.evaluate(() => window.__arcaneEvents!.groups))!;
      const at = names.findIndex((n) => /CONTEST/.test(n));
      expect(at, `a running leaderboard contest among ${JSON.stringify(names)}: start the server with ${SERVER_SETUP}`).toBeGreaterThanOrEqual(0);
      const card = `${EV.groupsContent}/#${at}/${GROUP.enter}`;
      for (let i = 0; i < 20 && !((await locate(page, 0, card))?.onScreen ?? false); i++) {
        await page.mouse.move(900, 360);
        await page.mouse.down();
        await page.mouse.move(300, 360, { steps: 8 });
        await page.mouse.up();
      }
      await tap(page, 0, card);
      await ready(page, "contest");
      await expect.poll(() => page.evaluate(() => window.__arcaneContest?.rows.length ?? -1)).toBeGreaterThan(0);
      const contest = (await page.evaluate(() => window.__arcaneContest!))!;
      expect(contest.board).toBe("personal");
      await snap(page, "contest");
      if (contest.tabs.includes("global")) {
        await tap(page, 0, BOARD_TAB.global);
        await expect.poll(() => page.evaluate(() => window.__arcaneContest!.board)).toBe("global");
        await expect.poll(() => page.evaluate(() => window.__arcaneContest!.rows.length)).toBeGreaterThan(0);
        await snap(page, "contest_global");
      }
      await tap(page, 0, LC.rewardTab);
      await expect.poll(() => page.evaluate(() => window.__arcaneContest!.bands.length)).toBeGreaterThan(0);
      await snap(page, "contest_rewards");
      await tap(page, 0, LC.info);
      await expect.poll(() => page.evaluate(() => window.__arcaneContest!.info)).toBe(true);
      await snap(page, "contest_info");
      await page.mouse.click(4, 716);
      await tap(page, 1, HUD_BACK);
      await ready(page, "events");

      // --- settings: LANGUAGE → 日本語: the game goes home, its texts in Japanese; back to English
      await tap(page, 1, HUD_BACK);
      await ready(page, "home");
      const levelEnglish = (await page.evaluate(() => window.__arcaneHome!.level))!;
      await tap(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.language)).toBe("English");
      await snap(page, "settings");
      // LINK ACCOUNTS → ENTER CODE: the code field (a dark field, as its button tint draws it) → back
      await tap(page, 0, SETTINGS.accountLink);
      await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.open)).toBe("link");
      await tap(page, 3, LINK.enter);
      await expect.poll(async () => (await locate(page, 3, LINK.input))?.onScreen ?? false).toBe(true);
      await snap(page, "account_link_enter");
      await tap(page, 3, LINK.enterCancel);
      await tap(page, 3, LINK.close);
      await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.open)).toBe("settings");
      // TIME SETTINGS (when its feature is open): the payout hour one step on, SAVE: the server keeps it, one change fewer
      if ((await locate(page, 0, SETTINGS.timeSettings))?.onScreen) {
        await tap(page, 0, SETTINGS.timeSettings);
        await ready(page, "time-settings");
        const before = (await page.evaluate(() => window.__arcaneTimeSettings!))!;
        await tap(page, 0, TIME_SETTINGS.right);
        await expect.poll(() => page.evaluate(() => window.__arcaneTimeSettings?.save)).toBe(true);
        await tap(page, 0, TIME_SETTINGS.save);
        await expect.poll(async () => Number((await server()).timeSettingsChangedCount)).toBe(1);
        await expect.poll(async () => (await page.evaluate(() => window.__arcaneTimeSettings?.remaining)) ?? before.remaining).not.toBe(before.remaining);
        await snap(page, "time_settings_saved");
        await tap(page, 0, TIME_SETTINGS.close);
        await ready(page, "settings");
      }
      await tap(page, 0, SETTINGS.language);
      await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.open)).toBe("language");
      await snap(page, "languages");
      await tap(page, 1, "Overlay Canvas/Frame/Language Button Layout/Japanese");
      await ready(page, "home");
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.level ?? "")).not.toBe(levelEnglish);
      await snap(page, "home_japanese");
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("arcane.prefs") ?? "{}").language)).toBe("Japanese");
      await tap(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.language)).toBe("日本語");
      await tap(page, 0, SETTINGS.language);
      await tap(page, 1, "Overlay Canvas/Frame/Language Button Layout/English");
      await ready(page, "home");
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.level ?? "")).toBe(levelEnglish);
    } finally {
      conn.close();
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
