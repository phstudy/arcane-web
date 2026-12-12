import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { InboxUnreadCountRequestSchema, InboxUnreadCountResponseSchema, PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { STREAK_REWARD } from "../../src/screens/streak-reward-popup";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_INBOX } from "../../src/screens/home-quests";
import { INBOX } from "../../src/screens/inbox-bindings";
import { LOGIN, STREAK, TABS } from "../../src/screens/daily-login-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { gotoForm, pressConnect } from "../support/connect";
import { wheelIntoView } from "../support/still-tap";

// The daily login calendar end to end, as a player uses it: with today's reward waiting, home opens the calendar by
// itself over home (closed again); a new account raised past the inbox's level opens the inbox's daily login tab: the popup lists the daily login calendar (and the streak calendars it runs), the month's days with
// today's selected and CLAIM. CLAIM takes today's reward once (the server's count of claimed days and the item follow;
// the day shows claimed); the doubled bonus is then offered and taken once. A streak tab shows its rewards, the first
// one claimable: CLAIM takes it and its reward shows in the streak reward popup (CONTINUE closes it). Leaving the inbox
// marks every mail read on the server. Steps are screenshotted to test-results/e2e/daily-login/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/daily-login";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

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

const login = (page: Page) => page.evaluate(() => window.__arcaneDailyLogin ?? null);

test("the daily login calendar: today's reward and its bonus claimed once each; a streak reward claimed", async ({ browserName }) => {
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
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page, { keepDailyLogin: true });
    await pressConnect(page);
    await ready(page, "home");
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      await (await admin(url.origin, "daily-login-e2e")).level((await server()).id, 30);
      await gotoForm(page, url.href);
      await skipTutorialFirst(page, { keepDailyLogin: true });
      await pressConnect(page);
      await ready(page, "home");
      // today's reward waits: home opens the calendar by itself, over home; its close button shows home again
      await ready(page, "daily-login");
      await expect(page.locator(".screen.home")).toBeVisible();
      await snap(page, "home_popup");
      await tap(page, 0, TABS.close);
      await expect(page.locator(".screen.daily-login")).toHaveCount(0);
      await ready(page, "home");

      await tap(page, 0, HOME_INBOX);
      await ready(page, "inbox");
      await tap(page, 0, INBOX.dailyLoginTab);
      await ready(page, "daily-login");
      await expect.poll(async () => (await login(page))?.days.length ?? 0).toBeGreaterThan(27);
      const before = (await server()).dailyLoginStatus!;
      expect(before.todayClaimed).toBe(false);
      const first = (await login(page))!;
      expect(first.tabs[0]!.selected).toBe(true);
      expect(first.buttons).toEqual(["Claim Button"]);
      await snap(page, "calendar");

      // CLAIM twice in a row: one claim
      const at = (await page.evaluate((p) => window.__arcaneLocate!(1, p), LOGIN.claim))!;
      await tap(page, 1, LOGIN.claim);
      await page.mouse.click(at.x, at.y);
      await expect.poll(async () => (await login(page))?.buttons).toEqual(["Claim Bonus Button"]);
      const claimed = (await server()).dailyLoginStatus!;
      expect([claimed.todayClaimed, claimed.daysClaimedThisMonth]).toEqual([true, before.daysClaimedThisMonth + 1n]);
      const day = Number(claimed.startingDayToday) - 1;
      expect((await login(page))!.days[day]!.claimed).toBe(true);
      await snap(page, "claimed");

      // the doubled bonus, once
      await tap(page, 1, LOGIN.bonus);
      await expect.poll(async () => (await server()).dailyLoginStatus!.todayBonusGranted).toBe(true);
      await expect.poll(async () => (await login(page))?.buttons).toEqual([]);
      await snap(page, "bonus");

      // a streak calendar (its tab after the purchased calendars on offer): its first reward claimable now
      const streak = (await login(page))!.tabs.findIndex((t) => t.kind === "streak");
      if (streak >= 0) {
        await wheelIntoView(page, 0, `${TABS.content}/#${streak}`, TABS.viewport);
        await tap(page, 0, `${TABS.content}/#${streak}`);
        await expect.poll(async () => (await login(page))?.tab).toBe(streak);
        await expect.poll(async () => (await login(page))?.buttons).toEqual(["Claim Button"]);
        await snap(page, "streak");
        await tap(page, 1, STREAK.claim);
        await expect.poll(async () => (await server()).dailyLoginStatus!.streakRewards[0]!.rewardsClaimStatus[0]).toBe(2);
        await expect.poll(async () => (await login(page))?.days[0]?.claimed).toBe(true);
        // the reward taken shows in the streak reward popup over the calendar: its item, its day, the streak reached
        await ready(page, "streak-reward");
        const popup = (await page.evaluate(() => window.__arcaneStreakReward ?? null))!;
        expect(popup.header).toBe("YOU HAVE ACHIEVED A STREAK OF 1 DAYS.");
        expect(popup.day).toBe("DAY 1");
        expect(popup.count).toMatch(/^X\d+$/);
        expect(popup.icon).toBe(true);
        await snap(page, "streak_claimed");
        await tap(page, 0, STREAK_REWARD.continue);
        await expect(page.locator(".screen.streak-reward")).toHaveCount(0);
      }
      // leaving the inbox marks every mail read on the server; the mail badge goes
      const unread = async () => Number((await conn.call("count_unread_inbox_messages", create(InboxUnreadCountRequestSchema, {}), InboxUnreadCountResponseSchema)).count);
      expect(await unread()).toBeGreaterThan(0); // the welcome mail
      await tap(page, 0, TABS.close);
      await ready(page, "inbox");
      await tap(page, 1, HUD_BACK);
      await ready(page, "home");
      await expect.poll(unread).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
