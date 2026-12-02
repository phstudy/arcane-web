import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { INVENTORY } from "../../src/screens/collection-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_COLLECTION } from "../../src/screens/home-bindings";
import { FIND_STORE, FIND_VIEW } from "../../src/screens/item-find";
import { STONE, STONE_CRAFTING, STONE_INFO } from "../../src/screens/sorcerer-stone-bindings";
import { DETAILS } from "../../src/screens/unit-details-bindings";
import { grouped } from "../../src/ui/number-format";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// Sorcerer stones end to end, as a player meets them: the server's admin API gives a new account a unit at gear tier 4,
// four of the first offense stone, the material and gold to craft the next one. From the unit's details the stone
// socket opens the stone screen: the info popup explains it; the first offense stone, selected, shows the unit's new
// offense and EQUIP (the server puts it on); the next one is crafted in the crafting popup (the server takes three of
// the first and the material), then swapped in (SWAP, the server holds it); REMOVE takes it off for its cost. The
// screen's numbers follow the server's unit. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its admin API on (see
// collection.spec.ts); the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that
// origin, else ARCANE_E2E_CONTENT_ZIP is imported first. No battle server is needed.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/sorcerer-stones";

// v29 content set: a unit, the offense stones (grade 0, grade 1: three of grade 0, 100 of its material and gold)
const UNIT = 1736798772274835;
const STONE0 = 2330941015221671;
const STONE1 = 6001354617195510;
const MATERIAL = 182118989500189;
const GOLD = 13;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const stones = (page: Page) => page.evaluate(() => window.__arcaneStones);
const count = (p: Player, id: number) => p.itemInventory.filter((i) => Number(i.id) === id).reduce((n, i) => n + Number(i.count), 0);

test("equip, craft, swap and remove sorcerer stones: the screen shows what the server holds", async ({ browserName }) => {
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
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const player = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const unit = async () => (await player()).unitInventory.find((u) => Number(u.definitionId) === UNIT)!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      const me = await player();
      const api = await admin(url.origin, "sorcerer-stones-e2e");
      await api.post(`players/${me.id}/level`, { level: 40 });
      await api.post(`players/${me.id}/units`, { units: [UNIT], rarity: 3, level: 40, gear_tier: 4 });
      const give = async (item: number, want: number) => {
        const have = count(await player(), item);
        if (have !== want) await api.post(`players/${me.id}/items`, { item_id: item, delta: want - have });
      };
      await give(STONE0, 4);
      await give(STONE1, 0);
      await give(MATERIAL, 100);
      await give(GOLD, 400_000);
      await page.reload();
      await skipTutorialFirst(page);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      await tap(page, 0, HOME_COLLECTION);
      await ready(page, "roster");
      await expect.poll(() => page.evaluate(() => window.__arcaneRoster?.cards[0]?.level)).toBe("40");
      await tap(page, 1, `${INVENTORY.content}/#0`);
      await ready(page, "unit-details");
      await tap(page, 0, DETAILS.stone);
      await ready(page, "sorcerer-stone");
      await expect.poll(async () => (await stones(page))?.bound).toBe(true);
      let s = (await stones(page))!;
      const u0 = await unit();
      expect(s.rows[0]!.current).toBe(grouped(u0.offense));
      expect(s.rows[11]!.current).toBe(grouped(u0.powerRating));
      expect(s.tabs[0]).toEqual({ count: "4", selected: true });
      expect(s).toMatchObject({ selected: false, unequip: null, swap: null, worn: false });
      await expect.poll(async () => (await stones(page))?.model ?? "loading", { timeout: 120_000 }).not.toBe("loading");
      await snap(page, "stones");

      // the info popup
      await tap(page, 0, STONE.info);
      await expect.poll(async () => (await stones(page))?.popup).toBe("info");
      await snap(page, "info");
      await tap(page, 2, STONE_INFO.ok);
      await expect.poll(async () => (await stones(page))?.popup).toBeNull();

      // the first offense stone: its new offense, EQUIP; the server puts it on
      await tap(page, 0, `${STONE.content}/#0`);
      await expect.poll(async () => (await stones(page))?.equip).toBe(true);
      s = (await stones(page))!;
      expect(s.rows[0]!.next).toBe(grouped(Math.floor(Number(u0.offense) * 1.05)));
      await snap(page, "selected");
      await tap(page, 0, STONE.equip);
      await expect.poll(async () => (await unit()).sorcererStoneId).toBe(BigInt(STONE0));
      await expect.poll(async () => (await stones(page))?.worn).toBe(true);
      const u1 = await unit();
      await expect.poll(async () => (await stones(page))?.rows[0]?.current).toBe(grouped(u1.offense));
      expect((await stones(page))!.selected).toBe(false);
      await snap(page, "equipped");

      // the next grade: CRAFT opens the popup, its CRAFT makes one from three of the first and the material
      await tap(page, 0, `${STONE.content}/#1`);
      await expect.poll(async () => (await stones(page))?.crafting).toBe(true);
      await tap(page, 0, STONE.crafting);
      await expect.poll(async () => (await stones(page))?.craftingPopup).toMatchObject({ cost: "50,000", ingredients: [{ count: "100 / 100", find: false }, { count: "3 / 3", find: false }] });
      await snap(page, "crafting");
      await tap(page, 2, STONE_CRAFTING.craft);
      await expect.poll(async () => count(await player(), STONE1)).toBe(1);
      expect(count(await player(), STONE0)).toBe(0);
      await expect.poll(async () => (await stones(page))?.popup).toBeNull();
      await expect.poll(async () => (await stones(page))?.items[1]?.count).toBe("1");

      // SWAP (the crafted one stays selected): it goes on, the first comes back
      await expect.poll(async () => (await stones(page))?.swap ?? null).not.toBeNull();
      await snap(page, "swap");
      await tap(page, 0, STONE.swap);
      await expect.poll(async () => (await unit()).sorcererStoneId).toBe(BigInt(STONE1));
      expect(count(await player(), STONE0)).toBe(1);
      const u2 = await unit();
      await expect.poll(async () => (await stones(page))?.rows[0]?.current).toBe(grouped(u2.offense));

      // REMOVE for its cost
      await expect.poll(async () => (await stones(page))?.unequip).toBe("100,000");
      const gold = count(await player(), GOLD);
      await tap(page, 0, STONE.unequip);
      await expect.poll(async () => (await unit()).sorcererStoneId).toBe(0n);
      expect(count(await player(), GOLD)).toBe(gold - 100_000);
      await expect.poll(async () => (await stones(page))?.worn).toBe(false);
      await snap(page, "removed");

      // FIND for the first stone (it has no recipe): where it is found; a store pack's row opens the store on the pack
      await tap(page, 0, `${STONE.content}/#0`);
      await expect.poll(async () => (await stones(page))?.find).toBe(true);
      await tap(page, 0, STONE.find);
      await ready(page, "item-find");
      await expect.poll(() => page.evaluate(() => window.__arcaneItemFind?.rows.length ?? 0), { timeout: 60_000 }).toBeGreaterThan(0);
      const rows = (await page.evaluate(() => window.__arcaneItemFind!.rows))!;
      test.info().annotations.push({ type: "find", description: JSON.stringify(rows) });
      await snap(page, "find");
      const pack = rows.findIndex((r) => r.store);
      if (pack >= 0) {
        expect(rows[pack]!.go).toBe(false);
        expect(rows[pack]!.store!.name).not.toBe("");
        await tap(page, 0, `${FIND_VIEW.content}/#${pack}/${FIND_STORE.buttons}/CostButton`);
        await ready(page, "store");
        await snap(page, "find_store");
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
