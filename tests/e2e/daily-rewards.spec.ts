import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { ClaimDailyLoginRequestSchema, ClaimDailyLoginResponseSchema, DailyRewardSchema, PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { TABS } from "../../src/screens/daily-login-bindings";
import { GRID, PATH } from "../../src/screens/daily-reward-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// A purchased daily-reward calendar end to end, as a player meets it: an account that owns a calendar whose first
// reward is due (given through the server's admin import) and has today's daily login reward waiting enters home:
// home opens the daily login calendar first (its tab selected; the calendar listed after it). With today's daily
// login taken, home opens the same popup on the calendar's tab by itself: its grid of rewards with the first to
// claim, the last apart, CLAIM. CLAIM takes the reward once (the server's entry moves to the next reward; the first
// shows claimed); CLAIM again says today's reward was taken. Home then opens nothing. Steps are screenshotted to
// test-results/e2e/daily-rewards/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open),
// ARCANE_CONTENT_DIR (the content set, for the calendars' gamedata), the persistent Chromium profile with the content
// set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const CONTENT = process.env.ARCANE_CONTENT_DIR;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/daily-rewards";

test.skip(!SERVER || !CONTENT, "needs ARCANE_E2E_SERVER and ARCANE_CONTENT_DIR");

type Row = Record<string, unknown>;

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

const popup = (page: Page) => page.evaluate(() => window.__arcaneDailyLogin ?? null);

test("a purchased calendar: home opens it after the daily login; its reward claimed once", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  // a grid calendar of more than one reward, from the content set
  const gd = JSON.parse(readFileSync(join(CONTENT!, "gamedata", "gamedata-static.json"), "utf8")) as { dailyReward: Row[] };
  const calendar = gd.dailyReward.find((d) => d.type === "PURCHASABLE" && ((d.tiers as Row[])[0]?.rewards as Row[] | undefined)?.length! > 2)!;
  // and an occasional calendar (its rewards along a path)
  const occasional = gd.dailyReward.find((d) => d.type === "OCCASIONAL" && ((d.tiers as Row[])[0]?.rewards as Row[] | undefined)?.length! > 2);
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
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      const a = await admin(url.origin, "daily-rewards-e2e");
      const id = (await server()).id;
      await a.level(id, 30);
      // the calendar, taken, its first reward due
      const p = await server();
      p.dailyRewards.push(create(DailyRewardSchema, { rewardId: BigInt(calendar.id as number) }));
      if (occasional) p.dailyRewards.push(create(DailyRewardSchema, { rewardId: BigInt(occasional.id as number) }));
      conn.close(); // the import takes an account that is not online
      // its values win (the calendar list is the server's state, taken whole from the newer side: the stored account
      // already lists the calendars on offer)
      await expect.poll(() => a.merge(id, toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: p }))), { timeout: 60_000 }).toBe(200);
      await conn.login(anonId);
      await skipTutorialFirst(page, { keepDailyLogin: true }); // the guide steps the level brought
      const tabOf = async () => {
        const s = await popup(page);
        return s ? s.tabs.findIndex((t) => t.selected) : -1;
      };

      // today's daily login first: its tab selected, the calendar listed too
      await page.goto(url.href);
      await pressConnect(page);
      await ready(page, "home");
      await ready(page, "daily-login");
      await expect.poll(async () => (await popup(page))?.tabs.length ?? 0).toBeGreaterThan(1);
      expect(await tabOf()).toBe(0);
      expect((await popup(page))!.grid).toBeUndefined();
      await snap(page, "daily_login_first");
      await tap(page, 0, TABS.close);
      await expect(page.locator(".screen.daily-login")).toHaveCount(0);

      // today's daily login taken: home opens the calendar's tab
      await conn.call("claim_daily_login", create(ClaimDailyLoginRequestSchema, {}), ClaimDailyLoginResponseSchema);
      await page.goto(url.href);
      await pressConnect(page);
      await ready(page, "home");
      await ready(page, "daily-login");
      await expect.poll(async () => (await popup(page))?.grid?.cells.length ?? 0).toBeGreaterThan(2);
      const grid = (await popup(page))!.grid!;
      expect(await tabOf()).toBeGreaterThan(0);
      expect(grid.buttons).toEqual(["Claim Button"]);
      expect(grid.cells[0]).toMatchObject({ canClaim: true, claimed: false, locked: false });
      expect(grid.cells.slice(1).some((c) => c.canClaim || c.claimed)).toBe(false);
      await expect(page.locator(".screen.home")).toBeVisible();
      await snap(page, "calendar");

      // CLAIM twice in a row: one claim; the first reward claimed, the countdown to the next
      const at = (await page.evaluate((path) => window.__arcaneLocate!(1, path), GRID.claim))!;
      await tap(page, 1, GRID.claim);
      await page.mouse.click(at.x, at.y);
      const entry = async () => (await server()).dailyRewards.find((r) => r.rewardId === BigInt(calendar.id as number))!;
      await expect.poll(async () => Number((await entry()).rewardIndex)).toBe(1);
      await expect.poll(async () => (await popup(page))?.grid?.cells[0]?.claimed).toBe(true);
      expect((await popup(page))!.grid!.timer).not.toBeNull();
      await snap(page, "claimed");
      // CLAIM again: today's reward was taken
      await tap(page, 1, GRID.claim);
      await expect.poll(async () => (await popup(page))?.alert ?? "").toContain("claimed");
      await snap(page, "already_claimed");

      // the occasional calendar's tab: its rewards along the path, the first to claim; CLAIM takes it
      if (occasional) {
        const k = (await popup(page))!.tabs.findIndex((t) => t.kind === "reward" && t.id === Number(occasional.id));
        expect(k).toBeGreaterThan(0);
        await tap(page, 0, `${TABS.content}/#${k}`);
        // the tab shown first (the grid before it is the other calendar's, its first reward just claimed)
        await expect.poll(tabOf).toBe(k);
        await expect.poll(async () => (await popup(page))?.grid?.cells.length ?? 0).toBeGreaterThan(2);
        const path = (await popup(page))!.grid!;
        expect(path.cells[0]).toMatchObject({ canClaim: true, claimed: false });
        await snap(page, "path_calendar");
        await tap(page, 1, PATH.claim);
        await expect.poll(async () => (await popup(page))?.grid?.cells[0]?.claimed).toBe(true);
        await snap(page, "path_claimed");
        // CLAIM again (greyed): today's reward was taken, the plain alert says so
        await tap(page, 1, PATH.claim);
        await expect.poll(async () => (await popup(page))?.alert ?? "").toContain("claimed");
        await snap(page, "path_already_claimed");
      }

      // nothing left for home to open
      await page.goto(url.href);
      await pressConnect(page);
      await ready(page, "home");
      await expect.poll(() => page.evaluate(() => window.__arcaneHomePopup ?? null)).toBe("none");
      await expect(page.locator(".screen.daily-login")).toHaveCount(0);
      expect(Number((await entry()).rewardIndex)).toBe(1); // the double tap claimed once
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
