import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_QUESTS } from "../../src/screens/home-quests";
import { ITEM_DETAILS } from "../../src/screens/item-details";
import { DAILY } from "../../src/screens/quests-bindings";
import { dailyQuests } from "../../src/screens/quests-data";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// A reward list's item opens the item's details, as the player taps it: on the daily quests, a quest whose rewards
// include a VIP-only one is selected; its VIP-only reward opens the item's details with the VIP marker, an ordinary
// reward the same popup without it; the popup's close button closes it. Steps are screenshotted to
// test-results/e2e/reward-details/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server), the persistent Chromium profile
// with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/reward-details";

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

const details = (page: Page) => page.evaluate(() => window.__arcaneHeaderDetails ?? null);

test("a daily quest's rewards open the item's details, a VIP-only one with the VIP marker", async ({ browserName }) => {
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
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const player = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    conn.close();

    await tap(page, 0, HOME_QUESTS.tile);
    await ready(page, "quests");
    await expect.poll(async () => (await page.evaluate(() => window.__arcaneQuests?.rows.length ?? 0))).toBeGreaterThan(0);
    // the server's quests in the list's order: the first with a VIP-only reward among its rewards
    const listed = (await page.evaluate(() => window.__arcaneQuests!.rows.map((r) => r.title))).length;
    const daily = dailyQuests(player).list;
    expect(daily.length).toBe(listed);
    const row = daily.findIndex((a) => a.rewards.some((r) => r.vipExclusive) && a.rewards.some((r) => !r.vipExclusive));
    expect(row, "a daily quest with a VIP-only reward").toBeGreaterThanOrEqual(0);
    await tap(page, 1, `${DAILY.content}/#${row}`);
    const rewards = daily[row]!.rewards;
    const vipAt = rewards.findIndex((r) => r.vipExclusive);
    const plainAt = rewards.findIndex((r) => !r.vipExclusive);
    await expect.poll(async () => (await page.evaluate(() => window.__arcaneQuests!.rewards.length))).toBe(rewards.length);
    await snap(page, "quest");

    // the VIP-only reward: its details with the VIP marker
    await tap(page, 1, `${DAILY.rewards}/Viewport/Content/#${vipAt}`);
    await expect.poll(async () => (await details(page))?.vip ?? null).toBe(true);
    expect((await details(page))!.name).not.toBe("");
    await snap(page, "vip_details");
    await tap(page, 3, ITEM_DETAILS.close);
    await expect.poll(() => details(page)).toBeNull();

    // an ordinary reward: the same popup, no marker
    await tap(page, 1, `${DAILY.rewards}/Viewport/Content/#${plainAt}`);
    await expect.poll(async () => (await details(page))?.vip ?? null).toBe(false);
    await snap(page, "details");
    await tap(page, 3, ITEM_DETAILS.close);
    await expect.poll(() => details(page)).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
