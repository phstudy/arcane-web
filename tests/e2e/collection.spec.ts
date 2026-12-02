import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { INVENTORY } from "../../src/screens/collection-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { GEM_CONVERSION } from "../../src/screens/gem-conversion";
import { HOME_COLLECTION, HUD_BACK } from "../../src/screens/home-bindings";
import { CELEBRATION } from "../../src/screens/unit-celebration";
import { CRAFTING } from "../../src/screens/unit-crafting";
import { ITEM_REQUEST } from "../../src/screens/club-item-request";
import { DETAILS } from "../../src/screens/unit-details-bindings";
import { GEAR_PATHS } from "../../src/screens/unit-gear-bindings";
import { FIND_BATTLE, FIND_ROW, FIND_STORE, FIND_VIEW } from "../../src/screens/item-find";
import { SKINS } from "../../src/screens/unit-skins";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The collection's backfill end to end, as a player meets it: the server's admin API (audited) raises a new account to
// level 20 (favourites unlock) and gives it a unit with two skins at 2 stars, level 30, gear tier 3 (whose first slot's
// item is crafted from two ingredients and gold), one of its skins, its tokens for the next star, the two ingredients,
// 5,000 gold and gems. The player opens the collection (the unit's card has its red dot), the unit's details, marks it
// a favourite, opens the skin preview and wears the owned skin (the server holds it); PROMOTE with too little gold opens
// the gem conversion popup, whose cost button buys the gold, then PROMOTE goes through and its celebration shows the
// third star; the first gear slot's view shows the crafting tree, an ingredient's FIND lists where it is found,
// COMBINE makes the item and EQUIP equips it. Back in
// the collection, the card shows the heart; the unit's FIND (its tokens) lists the store packs holding them first, and a
// pack's buy button opens the store on it. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its admin API on
// (ARCANE_ADMIN_ENABLED, with ARCANE_ADMIN_PASSWORD given here as ARCANE_E2E_ADMIN_PASSWORD, or password-less on a
// loopback-bound server); the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that
// origin, else ARCANE_E2E_CONTENT_ZIP is imported first. No battle server is needed.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/collection";

// the unit and items the test sets up (v29 content set): a unit with two skins whose gear tier 3 first slot is craftable
const UNIT = 1736798772274835;
const SKIN = 6434806133418608;
const TOKENS = 6923411322327805;
const GEAR = 7300480227737477;
const INGREDIENTS = [7453799976449616, 2859311183892203];
const GOLD = 13;
const GEMS = 31;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

/** drags the view's content to the right (as a finger would) until the node is on screen */
async function dragUntilShown(page: Page, tree: number, path: string): Promise<void> {
  const shown = () => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const);
  for (let i = 0; i < 6 && !(await shown()); i++) {
    await page.mouse.move(500, 600);
    await page.mouse.down();
    await page.mouse.move(900, 600, { steps: 8 });
    await page.mouse.up();
  }
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const details = (page: Page) => page.evaluate(() => window.__arcaneUnitDetails);
const gear = (page: Page) => page.evaluate(() => window.__arcaneUnitGear);
const count = (p: Player, id: number) => p.itemInventory.filter((i) => Number(i.id) === id).reduce((n, i) => n + Number(i.count), 0);

test("favourite, skin, promotion paid with gems, a crafted and equipped gear item: the screens show what the server holds", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(20 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  const log: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => (log.push(`${m.type()}: ${m.text()}`), m.type() === "error" && errors.push(m.text())));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const player = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      const me = await player();
      const api = await admin(url.origin, "collection-e2e");
      await api.post(`players/${me.id}/level`, { level: 20 });
      await api.post(`players/${me.id}/units`, { units: [UNIT], rarity: 2, level: 30, gear_tier: 3 });
      const give = async (item: number, want: number) => {
        const have = count(await player(), item);
        if (have !== want) await api.post(`players/${me.id}/items`, { item_id: item, delta: want - have });
      };
      await give(SKIN, 100);
      await give(TOKENS, 25);
      for (const i of INGREDIENTS) await give(i, 1);
      await give(GOLD, 5000);
      await give(GEMS, 5000);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // the collection: the raised unit leads (strongest first) with its red dot
      await tap(page, 0, HOME_COLLECTION);
      await ready(page, "roster");
      await expect.poll(() => page.evaluate(() => window.__arcaneRoster?.cards[0]?.level)).toBe("30");
      expect(await page.evaluate(() => window.__arcaneRoster!.cards[0]!.badge)).toBe(true);
      await snap(page, "collection");
      await tap(page, 1, `${INVENTORY.content}/#0`);
      await ready(page, "unit-details");
      await expect.poll(async () => (await details(page))?.model ?? "loading", { timeout: 120_000 }).not.toBe("loading");
      await snap(page, "details");

      // favourite
      expect((await details(page))!.favorite).toBe(false);
      await tap(page, 0, DETAILS.favorite);
      await expect.poll(async () => (await details(page))?.favorite).toBe(true);

      // the skin preview: the owned skin, WEAR; the server holds it and the stage shows it
      await tap(page, 0, SKINS.button);
      await expect.poll(async () => (await details(page))?.skins).toMatchObject({ owned: true, equip: true, unequip: false });
      await snap(page, "skin_preview");
      // the other skin is not owned: its count of the needed items, beside its shard filmed in 3D
      await tap(page, 0, SKINS.right);
      await expect.poll(async () => (await details(page))?.skins).toMatchObject({ owned: false, progress: expect.stringMatching(/^0 \/ \d/) as unknown });
      await expect.poll(async () => (await details(page))?.skinShard ?? null, { timeout: 60_000 }).toMatch(/\//);
      await snap(page, "skin_unowned_shard");
      await tap(page, 0, SKINS.left);
      await expect.poll(async () => (await details(page))?.skins).toMatchObject({ owned: true, equip: true });
      await tap(page, 0, SKINS.equip);
      await expect.poll(async () => (await player()).unitInventory.find((u) => Number(u.definitionId) === UNIT)?.skinItemId).toBe(BigInt(SKIN));
      await expect.poll(async () => (await details(page))?.skins).toBeNull();
      await expect.poll(async () => (await details(page))?.shownSkin, { timeout: 120_000 }).toBe(SKIN);
      await snap(page, "skin_worn");

      // PROMOTE with 5,000 gold of 20,000: the gem conversion popup, whose cost button buys the gold
      expect((await details(page))!.promote).toBe("promote");
      const gemsBefore = count(await player(), GEMS);
      await tap(page, 0, DETAILS.promote);
      await expect.poll(async () => (await details(page))?.conversion?.missing).toBe("15,000");
      await snap(page, "gem_conversion");
      await tap(page, 2, GEM_CONVERSION.buy);
      await expect.poll(async () => count(await player(), GOLD)).toBeGreaterThanOrEqual(20000);
      const charged = gemsBefore - count(await player(), GEMS);
      test.info().annotations.push({ type: "conversion", description: `gems charged ${charged}, shown ${(await details(page))?.conversion?.price ?? "(closed)"}` });
      await expect.poll(async () => (await details(page))?.busy).toBe(false);
      await tap(page, 0, DETAILS.promote);
      await expect.poll(async () => (await details(page))?.celebration?.stars, { timeout: 60_000 }).toBe(3);
      expect((await player()).unitInventory.find((u) => Number(u.definitionId) === UNIT)!.rarity).toBe(3n);
      await snap(page, "promotion_celebration");
      await tap(page, 2, CELEBRATION.continue);
      await expect.poll(async () => (await details(page))?.popup).toBeNull();

      // the promotion spent all the gold (the conversion bought exactly what it lacked): gold again for COMBINE and an
      // exchange purchase, given over the admin API, which the open page does not hear of: log in again and come back
      await give(GOLD, 25000);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await tap(page, 0, HOME_COLLECTION);
      await ready(page, "roster");
      await expect.poll(() => page.evaluate(() => window.__arcaneRoster?.cards[0]?.level)).toBe("30");
      await tap(page, 1, `${INVENTORY.content}/#0`);
      await ready(page, "unit-details");

      // the first gear slot: its crafting tree, COMBINE, then EQUIP
      await tap(page, 0, `${DETAILS.gearSlots}/#0`);
      await ready(page, "unit-gear");
      await expect.poll(async () => (await gear(page))?.crafting).toEqual([{ ingredients: ["1 / 1", "1 / 1"], combine: expect.any(String), request: null }]);
      // the unit stands on the view's 3D stage beside the slots
      await expect.poll(async () => (await gear(page))?.model, { timeout: 60_000 }).toBe("shown");
      await snap(page, "gear_crafting");
      // the info button opens the how-it-works window, its OK closes it
      await tap(page, 1, GEAR_PATHS.info);
      await expect.poll(async () => (await gear(page))?.info).toBe(true);
      await snap(page, "gear_info");
      await tap(page, 1, GEAR_PATHS.infoOk);
      await expect.poll(async () => (await gear(page))?.info).toBe(false);
      // an ingredient with a recipe opens its own column; one without lists where it is found (FIND) beside the tree
      await tap(page, 1, `${CRAFTING.container}/#0/${CRAFTING.list}/#0/${CRAFTING.itemButton}`);
      await expect.poll(async () => (await gear(page))?.crafting.length).toBe(2);
      // the picked ingredient shows FIND and (a donatable item, clubs unlocked) REQUEST: without a club its tap warns
      // that requests need one; a tap on the scrim closes it
      const picked = `${CRAFTING.container}/#0/${CRAFTING.list}/#0`;
      test.info().annotations.push({ type: "request", description: JSON.stringify((await gear(page))!.crafting[0]) });
      if ((await gear(page))!.crafting[0]!.request !== null && !(await player()).clubId) {
        await tap(page, 1, `${picked}/${ITEM_REQUEST.button}`);
        await expect.poll(async () => (await gear(page))?.dialog ?? null).toBe("You must be in a club to request item donations");
        await snap(page, "gear_request_no_club");
        // a tap on the scrim around the window cancels once the dialog has shown for half a second (as the game's
        // guard does): tapped again until it takes
        await expect(async () => {
          await page.mouse.click(5, 5);
          expect((await gear(page))?.dialog ?? null).toBeNull();
        }).toPass();
      }
      await tap(page, 1, `${CRAFTING.container}/#1/${CRAFTING.list}/#0/${CRAFTING.itemButton}`);
      await expect.poll(async () => (await gear(page))?.find.shown, { timeout: 60_000 }).toBe(true);
      await expect.poll(async () => (await gear(page))?.find.rows.length ?? 0).toBeGreaterThan(0);
      test.info().annotations.push({ type: "find", description: JSON.stringify((await gear(page))!.find.rows) });
      // a campaign battle's row shows its battle container: rewards and the entry cost, no GO
      const battleRow = (await gear(page))!.find.rows.find((r) => r.battle);
      expect(battleRow).toMatchObject({ go: false, battle: { cost: expect.any(String) } });
      expect(battleRow!.battle!.rewards.length).toBeGreaterThan(0);
      await snap(page, "gear_find");
      // an exchange selling the item now: its price button asks (CONFIRM), the second tap buys it (the server takes the price)
      const selling = (await gear(page))!.find.rows.findIndex((r) => r.shipment?.active && r.shipment.button);
      if (selling >= 0) {
        const before = count(await player(), GOLD);
        const price = Number((await gear(page))!.find.rows[selling]!.shipment!.button!.replace(/,/g, ""));
        const buyButton = `${GEAR_PATHS.findContent}/#${selling}/${FIND_ROW.buyCost}`;
        // the store packs come first: the find list is wheeled down to the exchange's row
        const list = (await page.evaluate((p) => window.__arcaneLocate!(1, p), GEAR_PATHS.findScrollView))!;
        for (let i = 0; i < 20 && !(await page.evaluate((p) => window.__arcaneLocate!(1, p)?.onScreen ?? false, buyButton)); i++) {
          await page.mouse.move(list.x, list.y);
          await page.mouse.wheel(0, 200);
        }
        await tap(page, 1, buyButton);
        await expect.poll(async () => (await gear(page))?.find.rows[selling]?.shipment?.button).toBe("CONFIRM");
        await snap(page, "gear_find_confirm");
        await tap(page, 1, buyButton);
        await expect.poll(async () => count(await player(), GOLD)).toBe(before - price);
        test.info().annotations.push({ type: "find after buying", description: JSON.stringify((await gear(page))!.find.rows[selling]) });
      }
      // the view scrolled to its end (the find list); dragged back, the gear item's ingredient again: the trail goes
      // back to it (its column, no FIND); once more: closed
      await dragUntilShown(page, 1, `${CRAFTING.container}/#0/${CRAFTING.list}/#0/${CRAFTING.itemButton}`);
      await tap(page, 1, `${CRAFTING.container}/#0/${CRAFTING.list}/#0/${CRAFTING.itemButton}`);
      await expect.poll(async () => (await gear(page))?.find.shown).toBe(false);
      expect((await gear(page))!.crafting.length).toBe(2);
      await tap(page, 1, `${CRAFTING.container}/#0/${CRAFTING.list}/#0/${CRAFTING.itemButton}`);
      await expect.poll(async () => (await gear(page))?.crafting.length).toBe(1);
      expect((await gear(page))!.find.shown).toBe(false);
      await tap(page, 1, `${CRAFTING.container}/#0/${CRAFTING.craft}`);
      await expect.poll(async () => count(await player(), GEAR)).toBe(1);
      await expect.poll(async () => (await gear(page))?.owned).toMatch(/1$/);
      await snap(page, "gear_combined");
      await tap(page, 1, GEAR_PATHS.equip);
      await expect.poll(async () => (await player()).unitInventory.find((u) => Number(u.definitionId) === UNIT)!.gearSlotEquipped[0]).toBe(true);
      await expect.poll(async () => (await gear(page))?.slots[0]).toBe("");
      await snap(page, "gear_equipped");

      // back to the collection: the heart on the card
      await tap(page, 2, HUD_BACK);
      await ready(page, "unit-details");
      await tap(page, 1, HUD_BACK);
      await ready(page, "roster");
      await expect.poll(() => page.evaluate(() => window.__arcaneRoster?.cards[0]?.favorite)).toBe(true);
      await snap(page, "collection_after");

      // the unit's FIND (its tokens, too few for the next star now): the store packs that hold them come first, each
      // shown as the store shows it; a pack's buy button buys it there as the store's does (a priced pack asks for the
      // confirming tap first; no store opens)
      await tap(page, 1, `${INVENTORY.content}/#0`);
      await ready(page, "unit-details");
      await tap(page, 0, DETAILS.find);
      await ready(page, "item-find");
      await expect.poll(() => page.evaluate(() => window.__arcaneItemFind?.rows.length ?? 0), { timeout: 60_000 }).toBeGreaterThan(0);
      const found = (await page.evaluate(() => window.__arcaneItemFind!.rows))!;
      test.info().annotations.push({ type: "token find", description: JSON.stringify(found) });
      expect(found[0]!.store).toMatchObject({ name: expect.any(String) });
      expect(found[0]!.go).toBe(false);
      await snap(page, "token_find");
      await tap(page, 0, `${FIND_VIEW.content}/#0/${FIND_STORE.buttons}/CostButton`);
      // a priced pack asks for the confirming tap on the row (no store opens); one that shows its details first opens
      // the store on it, as the store's own buttons do
      await expect
        .poll(async () => (await page.evaluate(() => window.__arcaneItemFind?.confirming ?? null))?.startsWith("store ") || (await page.locator('.screen.store[data-ready="true"]').count()) > 0)
        .toBe(true);
      await snap(page, "token_find_confirm");
      if (await page.locator(".screen.store").count()) {
        test.info().annotations.push({ type: "token pack", description: "shows its details first: the store opened on it" });
        await tap(page, 2, HUD_BACK);
      }
      await ready(page, "item-find");

      // a campaign battle's row: its AUTO-WIN, greyed below three stars, says what auto-win needs (or the feature's
      // locked text) instead of opening the battle
      const withBattle = found.findIndex((r) => r.battle !== null);
      if (withBattle >= 0) {
        await page.evaluate(() => delete window.__arcaneRefusal);
        await tap(page, 0, `${FIND_VIEW.content}/#${withBattle}/${FIND_ROW.battle}/${FIND_BATTLE.instant}`);
        await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? null)).not.toBeNull();
        expect(await page.locator(".screen.item-find").count()).toBe(1);
        expect(await page.evaluate(() => window.__arcaneInstant ?? null)).toBeNull();
        await snap(page, "token_find_auto_win_refused");
      }
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
