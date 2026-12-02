import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerActivityType, PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HUD_HOME } from "../../src/screens/home-bindings";
import { HOME_QUESTS } from "../../src/screens/home-quests";
import { INFO } from "../../src/screens/passport-bindings";
import { UPSELL } from "../../src/screens/passport-upsell";
import { QuestTab, TABS as QUEST_TABS } from "../../src/screens/quests-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The passholder upsell, as a player meets it near a season's end: a new account at the passholder's level, its
// season XP far past the upsell's tier, without a pass. Its PASSHOLDER tab tells the season's end; with the page's
// clock a day before that end, home entered again opens the upsell (what Gold would have paid, the time left). The
// Gold icon opens how it works, OK closes it; the Gold UPGRADE opens the store's passholder tab. Home entered again
// within the upsell's frequency shows none. Steps are screenshotted to test-results/e2e/passport-upsell/.
//
// Opt-in: ARCANE_E2E_SERVER (a local arcane-server with its admin API, its calendar inside a season),
// ARCANE_E2E_PROFILE with the content set imported.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/passport-upsell";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER");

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

test("the passholder upsell near the season's end: its rewards, how it works, the Gold upgrade; not again soon", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    const { publicId } = await conn.login(anonId);
    // the passholder's level first: the season's quests are the player's once its feature is unlocked
    const api = await admin(url.origin, "passport-upsell-e2e");
    await api.post(`players/${publicId}/level`, { level: 12 });
    const quests = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.activities;
    conn.close();
    const xpItem = quests.find((q) => q.type === PlayerActivityType.SEASONAL_FREE_PLAYER_ACTIVITY)!.rewards[0]!.id;
    await api.post(`players/${publicId}/items`, { item_id: Number(xpItem), delta: 1_000_000 });
    await skipTutorialFirst(page); // the guide steps the level brought (home shows no popup while one shows)

    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await tap(page, 0, HOME_QUESTS.tile);
    await ready(page, "quests");
    await tap(page, 0, QUEST_TABS[QuestTab.PassportSeason]);
    await ready(page, "passport");
    await expect.poll(async () => (await page.evaluate(() => window.__arcanePassport))?.seasonEnd ?? 0).toBeGreaterThan(0);
    const end = (await page.evaluate(() => window.__arcanePassport!.seasonEnd))!;
    // a day before the season's end
    await page.clock.setFixedTime((end - 86400) * 1000);
    await tap(page, 3, HUD_HOME);
    await ready(page, "passport-upsell");
    const up = (await page.evaluate(() => window.__arcaneUpsell))!;
    expect(up.gold).toBeGreaterThan(0);
    expect(up.time.length).toBeGreaterThan(0);
    await snap(page, "upsell");

    await tap(page, 0, UPSELL.missedGoldInfo);
    await expect.poll(() => page.evaluate(() => window.__arcaneUpsell?.info)).toBe(true);
    await snap(page, "how_it_works");
    await tap(page, 1, INFO.ok);
    await expect.poll(() => page.evaluate(() => window.__arcaneUpsell?.info)).toBe(false);

    await tap(page, 0, UPSELL.gold);
    await ready(page, "store");
    await snap(page, "store_passholder_tab");

    // home again within the frequency: no upsell
    await page.goto(url.href);
    await page.clock.setFixedTime((end - 86400 + 60) * 1000);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await expect.poll(() => page.evaluate(() => window.__arcaneHomePopup)).toBe("none");
    await expect(page.locator(".screen.passport-upsell")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
