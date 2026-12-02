import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  EquipGearRequestSchema,
  EquipGearResponseSchema,
  GearTierUpRequestSchema,
  GearTierUpResponseSchema,
  PlayerActivityType,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  TrainUnitRequestSchema,
  TrainUnitResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { GEMS, GOLD, HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_PASSPORT } from "../../src/screens/home-passport";
import { HOME_QUESTS } from "../../src/screens/home-quests";
import { T_ACTIVITIES, T_INFO, T_LEVELS, T_TAB, T_UPGRADE } from "../../src/screens/passport";
import { ACTIVITIES, COLUMN, INFO, LEVEL_UP, LEVELS, TAB, UPGRADE } from "../../src/screens/passport-bindings";
import { QuestTab, TABS as QUEST_TABS } from "../../src/screens/quests-bindings";
import { itemsContent, PACK, SCROLL_OF } from "../../src/screens/store-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { packSummary } from "./pack";
import { tapStill } from "../support/still-tap";
import { ensureContent } from "../support/content";

// The passholder season end to end, as a player uses it. A new account (tutorial skipped over the protocol; raised to
// the feature's level, given gems and the means to finish the "two tier 2 characters" quest through the server's admin
// API and the unit RPCs; 250 season XP so the quest's 250 cross tier 2) opens DAILY QUESTS and its PASSHOLDER tab:
// the rewards tab on its tier, the quests tab with its badge, CLAIM on the finished quest (the server pays tier 2 and
// its popup shows), how it works, the Platinum upgrade held below its player level. BUY on the tier in progress asks
// for CONFIRM, then buys one tier while BACK stays usable. The Gold upgrade's PURCHASE opens the store's passholder
// tab, the Gold pass is bought, its popup shows the Gold rewards paid. With the player at Platinum's level the
// Platinum preview opens from the home widget. Steps are screenshotted.
//
// The season must not change during the run: start the server with its calendar a few days into a season
// (ARCANE_GAME_EPOCH, e.g. 2027-01-18 with the v29 set; the test checks a day is left). Opt-in: ARCANE_E2E_SERVER is
// the client's /play/ address on a local arcane-server started with ARCANE_ADMIN_ENABLED=1 (no password: loopback
// only); ARCANE_E2E_PROFILE has the content set for that origin, or ARCANE_E2E_CONTENT_ZIP names the zip to import.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/passport";
const IMPORT_TIMEOUT = 60 * 60_000;
/** the training material of every character (gamedata unitTrainingTable.trainingMaterial) */
const TRAINING_MATERIAL = 26;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server with its admin API)");

/** taps a node once it stands still (the level-up popup's buttons animate in; a tap taken meanwhile lands on the scrim,
 *  which closes nothing) */
const tap = tapStill;

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const count = (p: Player, id: number | bigint) => p.itemInventory.filter((i) => i.id === BigInt(id)).reduce((n, i) => n + i.count, 0n);
const passport = (page: Page) => page.evaluate(() => window.__arcanePassport ?? null);

test("the passholder season: a quest claimed into a tier, a tier bought once, the Gold pass, the Platinum gate", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 600 } });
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
    const connect = async () => {
      await page.reload();
      await ensureContent(page);
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
    };
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    const { publicId } = await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const api = await admin(url.origin, "passport-e2e");
      await api.post(`players/${publicId}/level`, { level: 12 });
      for (const [item, n] of [[GEMS, 20000], [GOLD, 2_000_000], [TRAINING_MATERIAL, 1_000_000]] as const) await api.post(`players/${publicId}/items`, { item_id: item, delta: n });
      // "have at least two tier 2 characters": a second character trained, given its gear and raised to tier 2
      const p0 = await server();
      const unit = p0.unitInventory.find((u) => u.gearTier < 2)!;
      await conn.call("train_unit", create(TrainUnitRequestSchema, { unitId: unit.definitionId, level: 12n }), TrainUnitResponseSchema);
      for (let slot = 0; slot < 6; slot++) {
        const equip = () => conn.call("equip_gear", create(EquipGearRequestSchema, { unitId: unit.definitionId, slot: BigInt(slot) }), EquipGearResponseSchema);
        const failed = await equip().then(() => "", (e: unknown) => String(e));
        const item = /item (\d+)/.exec(failed)?.[1]; // the slot's gear piece, not owned: given, then equipped
        if (item) {
          await api.post(`players/${publicId}/items`, { item_id: Number(item), delta: 1 });
          await equip();
        }
      }
      await conn.call("gear_tier_up", create(GearTierUpRequestSchema, { unitId: unit.definitionId }), GearTierUpResponseSchema);
      const quests = (await server()).activities.filter((a) => a.type === PlayerActivityType.SEASONAL_FREE_PLAYER_ACTIVITY);
      const done = quests.find((q) => q.currentValue >= q.requiredValue)!;
      expect(done, "a finished passholder quest").toBeTruthy();
      const xpItem = done.rewards[0]!.id; // the season's XP item
      await api.post(`players/${publicId}/items`, { item_id: Number(xpItem), delta: 250 });

      // a new session sees all of it
      await connect();
      await expect.poll(() => page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, HOME_PASSPORT.tile), { timeout: 60_000 }).toBe(true);
      await snap(page, "home");
      // the widget's carousel: the season's card among the server's cards, shown on the widget; the card is the
      // passholder entry (its tap opens the season, below)
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneHome?.carousel))?.cards.some((c) => c.kind === "passholder") ?? false, { timeout: 60_000 }).toBe(true);
      const carousel = (await page.evaluate(() => window.__arcaneHome!.carousel))!;
      test.info().annotations.push({ type: "carousel", description: JSON.stringify(carousel) });
      expect(carousel.shown).toBeGreaterThanOrEqual(0);
      if (carousel.cards.length > 1) {
        // a drag across the card turns the carousel
        const at = (await page.evaluate((p) => window.__arcaneLocate!(0, p), HOME_PASSPORT.tile))!;
        await page.mouse.move(at.x + 150, at.y);
        await page.mouse.down();
        await page.mouse.move(at.x - 350, at.y, { steps: 10 });
        await page.mouse.up();
        await expect.poll(async () => (await page.evaluate(() => window.__arcaneHome?.carousel))?.shown ?? carousel.shown).not.toBe(carousel.shown);
        await snap(page, "home_carousel_turned");
      }

      // DAILY QUESTS → the PASSHOLDER tab
      await tap(page, 0, HOME_QUESTS.tile);
      await ready(page, "quests");
      await tap(page, 0, QUEST_TABS[QuestTab.PassportSeason]);
      await ready(page, "passport");
      await expect.poll(async () => (await passport(page))?.levels.length ?? 0).toBeGreaterThan(0);
      const first = (await passport(page))!;
      expect(first.seasonEnd - Date.now() / 1000, "the season has a day left (start the server mid-season)").toBeGreaterThan(86400);
      expect(first).toMatchObject({ tab: "levels", level: 1, xp: 250 });
      expect(first.banner).toMatchObject({ gold: true, badge: true }); // the Gold upgrade offered; a quest to claim
      expect(first.levels[0]).toMatchObject({ tier: "TIER 2", current: true, xp: "250 / 500" });
      expect(first.levels[0]!.tracks.premium.locked).toBe(true);
      await snap(page, "rewards");

      // the Platinum upgrade waits for its player level
      expect(first.platinumReady).toBe(false);
      await tap(page, T_TAB, TAB.platinum);
      expect((await passport(page))!.popup).toBe(null);

      // QUESTS: the finished quest badged; CLAIM pays its XP, the server pays tier 2 and its popup shows
      await tap(page, T_TAB, TAB.activities);
      await expect.poll(async () => (await passport(page))?.tab).toBe("activities");
      const rows = (await passport(page))!.activities.rows;
      const row = rows.findIndex((r) => r.done);
      expect(rows[row]).toMatchObject({ done: true, badge: true });
      await tap(page, T_ACTIVITIES, `${ACTIVITIES.content}/#${row}`);
      await expect.poll(async () => (await passport(page))?.activities.buttons).toEqual(["claim"]);
      await snap(page, "quests");
      await tap(page, T_ACTIVITIES, ACTIVITIES.claim);
      await ready(page, "passport-level-up");
      await expect.poll(() => page.evaluate(() => window.__arcanePassportLevelUp?.tier ?? 0)).toBe(2);
      await snap(page, "tier_from_quest");
      expect(count(await server(), xpItem)).toBe(500n);
      await tap(page, 0, LEVEL_UP.continue);
      await ready(page, "passport");
      await expect.poll(async () => (await passport(page))?.banner.badge).toBe(false);

      await tap(page, T_TAB, TAB.info);
      await expect.poll(async () => (await passport(page))?.popup).toBe("info");
      await snap(page, "info");
      await tap(page, T_INFO, INFO.ok);
      await expect.poll(async () => (await passport(page))?.popup).toBe(null);

      // BUY a tier from the rewards tab: CONFIRM first, the second tap buys it once
      await tap(page, T_TAB, TAB.levels);
      await expect.poll(async () => (await passport(page))?.tab).toBe("levels");
      const before = await server();
      const buy = `${LEVELS.content}/#1/${COLUMN.buyButton}`;
      await tap(page, T_LEVELS, buy);
      await snap(page, "buy_confirm");
      expect(count(await server(), GEMS)).toBe(count(before, GEMS)); // nothing charged yet
      const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [T_LEVELS, buy] as const))!;
      await page.mouse.click(at.x, at.y);
      await page.mouse.click(at.x, at.y); // a third press while it is out sends nothing
      await ready(page, "passport-level-up");
      await expect.poll(() => page.evaluate(() => window.__arcanePassportLevelUp?.tier ?? 0)).toBe(3);
      await snap(page, "tier_bought");
      const after = await server();
      expect(count(after, xpItem)).toBe(1000n); // one tier, not two
      expect(count(before, GEMS) - count(after, GEMS)).toBeGreaterThanOrEqual(100n);
      await tap(page, 0, LEVEL_UP.continue);
      await ready(page, "passport");
      await expect.poll(async () => (await passport(page))?.level).toBe(3);
      expect((await passport(page))!.levels[1]!.tracks.free.claimed).toBe(true);
      await snap(page, "rewards_after_tier");

      // the Gold upgrade: its preview, PURCHASE opens the store's passholder tab
      await tap(page, T_TAB, TAB.gold);
      await expect.poll(async () => (await passport(page))?.popup).toBe("upgrade");
      await snap(page, "upgrade_gold");
      await tap(page, T_UPGRADE, UPGRADE.buy);
      await ready(page, "store");
      await expect.poll(() => page.evaluate(() => window.__arcaneStore?.items.length ?? 0)).toBeGreaterThan(0);
      await snap(page, "store_passholder_tab");
      const items = (await page.evaluate(() => window.__arcaneStore!))!;
      const gold = items.items.findIndex((i) => /^passholder gold$/i.test(i.name.trim())); // the Gold pass (not its booster)
      expect(gold).toBeGreaterThanOrEqual(0);
      const scroll = SCROLL_OF[items.size as keyof typeof SCROLL_OF]!;
      const button = `${itemsContent(scroll)}/#${gold}/StoreBuyButtons/CostButton`;
      await tap(page, 0, button);
      await tap(page, 0, button);
      await ready(page, "pack-opening");
      await packSummary(page);
      await snap(page, "pass_bought");
      await tap(page, 0, PACK.continue);
      // the pass paid the Gold track up to the tier reached: its popup (titled as rewards granted), then back
      await ready(page, "passport-level-up");
      await snap(page, "gold_rewards");
      await tap(page, 0, LEVEL_UP.continue);
      await ready(page, "store");
      await tap(page, 2, HUD_BACK);
      await ready(page, "passport");
      await expect.poll(async () => (await passport(page))?.banner.gold).toBe(false);
      expect((await passport(page))!.levels[0]!.tracks.premium).toMatchObject({ locked: false, claimed: true });
      await snap(page, "rewards_gold");

      // at Platinum's player level its upgrade opens its preview (from the home widget this time)
      await api.post(`players/${publicId}/level`, { level: (await passport(page))!.platinumLevel });
      await connect();
      await tap(page, 0, HOME_PASSPORT.tile);
      await ready(page, "passport");
      await expect.poll(async () => (await passport(page))?.platinumReady).toBe(true);
      await tap(page, T_TAB, TAB.platinum);
      await expect.poll(async () => (await passport(page))?.popup).toBe("upgrade");
      await snap(page, "upgrade_platinum");
      expect(errors.filter((e) => !/favicon/.test(e))).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
