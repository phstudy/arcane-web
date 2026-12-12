import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { ABILITY } from "../../src/screens/ability-upgrade-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { EMOTES, ROW } from "../../src/screens/emote-inventory";
import { HOME_COLLECTION, HUD_BACK } from "../../src/screens/home-bindings";
import { InventoryTab, TAB_BUTTONS } from "../../src/screens/inventory-tabs";
import { PINS } from "../../src/screens/pin-collection";
import { PIN_DETAILS } from "../../src/screens/pin-details";
import { SPELL_LIST } from "../../src/screens/spell-collection";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The collection's other tabs end to end, as a player meets them: the server's admin API (audited) gives a new account
// one spell's shards (enough to unlock it), gold, an emote and a talisman. The player opens the collection, the SPELLS
// tab (the spell that can be unlocked has no lock and its red dot), opens that spell and UNLOCKs it (the server holds
// the spell); back on the tab its card shows level 1. The EMOTES tab lists the emote under an empty deck; selecting it
// offers EQUIP, which asks for a deck slot, and the first slot takes it (the server holds the deck). The TALISMANS tab
// shows the talisman pages, unlocked exactly the talismans the server holds; the given one's details offer it as the profile icon, which the server takes. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its admin API on
// (ARCANE_ADMIN_ENABLED, with ARCANE_ADMIN_PASSWORD given here as ARCANE_E2E_ADMIN_PASSWORD, or password-less on a
// loopback-bound server); the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that
// origin, else ARCANE_E2E_CONTENT_ZIP is imported first. No battle server is needed.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/collection-tabs";

// the v29 content set's ids: a spell and its shards (30 unlock it), an emote, a talisman
const SPELL = 4635352387481613;
const SPELL_SHARDS = 8979435857141177;
const EMOTE = 5224180711975264;
const PIN = 3087620060161865;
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

const roster = (page: Page) => page.evaluate(() => window.__arcaneRoster);
const count = (p: Player, id: number) => p.itemInventory.filter((i) => Number(i.id) === id).reduce((n, i) => n + Number(i.count), 0);

test("spells unlocked from their tab, an emote equipped into the deck, the talismans: the tabs show what the server holds", async ({ browserName }) => {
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
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const player = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      const me = await player();
      const api = await admin(url.origin, "collection-tabs-e2e");
      const give = async (item: number, want: number) => {
        const have = count(await player(), item);
        if (have !== want) await api.post(`players/${me.id}/items`, { item_id: item, delta: want - have });
      };
      await give(SPELL_SHARDS, 30);
      await give(GOLD, 5000);
      await give(EMOTE, 1);
      await give(PIN, 1);
      await skipTutorialFirst(page);
      await pressConnect(page);
      await ready(page, "home");

      // the collection opens on CHARACTERS, the tabs beside it
      await tap(page, 0, HOME_COLLECTION);
      await ready(page, "roster");
      await expect.poll(async () => (await roster(page))?.tab).toBe(InventoryTab.Characters);
      await snap(page, "characters");

      // SPELLS: the spell the shards unlock has no lock and its red dot
      await tap(page, 0, TAB_BUTTONS[InventoryTab.Spells]);
      await expect.poll(async () => (await roster(page))?.spells?.cards.length ?? 0).toBeGreaterThan(20);
      const spells = (await roster(page))!.spells!;
      const ownedBefore = (await player()).spellInventory.length; // a new account starts with a spell
      expect(spells.header).toMatch(new RegExp(`${ownedBefore} / 29`));
      // owned spells first; the one the shards unlock is the only card of a spell not owned without the lock
      const open = spells.cards.findIndex((c) => c.label === "30 / 30");
      expect(open).toBeGreaterThanOrEqual(ownedBefore);
      expect(spells.cards.slice(ownedBefore).filter((c) => !c.locked)).toHaveLength(1);
      expect(spells.cards[open]).toMatchObject({ level: "1", locked: false, badge: true });
      await snap(page, "spells");

      // the spell's upgrade view (its card scrolled to with the wheel): UNLOCK; the server holds the spell at level 1
      const card = `${SPELL_LIST.content}/#${open}`;
      await page.mouse.move(640, 400);
      for (let i = 0; i < 20 && !(await page.evaluate((p) => window.__arcaneLocate?.(1, p)?.onScreen ?? false, card)); i++) await page.mouse.wheel(0, 120);
      await snap(page, "spells_scrolled");
      await tap(page, 1, card);
      await ready(page, "ability-upgrade");
      await expect.poll(() => page.evaluate(() => window.__arcaneAbilityUpgrade?.button)).toBeTruthy();
      await snap(page, "spell_upgrade");
      await tap(page, 1, ABILITY.upgrade);
      await expect.poll(async () => (await player()).spellInventory.find((s) => Number(s.definitionId) === SPELL)?.level).toBe(1n);
      await expect.poll(() => page.evaluate(() => window.__arcaneAbilityUpgrade?.busy)).toBe(false);
      await snap(page, "spell_unlocked");
      // a status effect named in the description: held, its popup shows the effect; released, it goes
      const links = await page.evaluate(() => window.__arcaneLinks?.(1) ?? []);
      test.info().annotations.push({ type: "description links", description: JSON.stringify(links.map((l) => l.id)) });
      if (links.length) {
        await page.mouse.move(links[0]!.x, links[0]!.y);
        await page.mouse.down();
        await expect.poll(() => page.evaluate(() => window.__arcaneAbilityUpgrade?.buffPopup?.name ?? "")).not.toBe("");
        await snap(page, "status_effect_popup");
        await page.mouse.up();
        await expect.poll(() => page.evaluate(() => window.__arcaneAbilityUpgrade?.buffPopup ?? null)).toBeNull();
      }
      await tap(page, 2, HUD_BACK);
      await ready(page, "roster");
      await expect.poll(async () => (await roster(page))?.spells?.header).toMatch(new RegExp(`${ownedBefore + 1} / 29`));
      expect((await roster(page))!.spells!.cards.slice(0, ownedBefore + 1).every((c) => !c.locked)).toBe(true);

      // EMOTES: the emote under the empty deck; select, EQUIP, the first deck slot
      await tap(page, 0, TAB_BUTTONS[InventoryTab.Emotes]);
      await expect.poll(async () => (await roster(page))?.emotes).toMatchObject({ deck: 0, emotes: 1, selected: false });
      await snap(page, "emotes");
      await tap(page, 1, `${EMOTES.content}/#1/${ROW.list}/#0`);
      await expect.poll(async () => (await roster(page))?.emotes).toMatchObject({ selected: true, equip: true });
      await snap(page, "emote_selected");
      await tap(page, 1, EMOTES.equip);
      await expect.poll(async () => (await roster(page))?.emotes).toMatchObject({ help: true, deck: 5 });
      await snap(page, "emote_equip_mode");
      await tap(page, 1, `${EMOTES.content}/#0/${ROW.list}/#0`);
      await expect.poll(async () => (await player()).emoteDeck.map(Number)[0]).toBe(EMOTE);
      await expect.poll(async () => (await roster(page))?.emotes).toMatchObject({ deck: 1, emotes: 0, help: false });
      await snap(page, "emote_equipped");

      // TALISMANS: the pages, unlocked exactly the talismans the server holds: the one given here, the avatar's (every
      // account's avatar is a talisman it owns) and whatever else a new account starts with
      await tap(page, 0, TAB_BUTTONS[InventoryTab.Pins]);
      await expect.poll(async () => (await roster(page))?.pins?.pins.length ?? 0).toBeGreaterThan(0);
      const pins = (await roster(page))!.pins!;
      const held = await player();
      const avatar = Number(held.avatarId);
      expect(avatar).not.toBe(PIN);
      const unlocked = pins.pins.flatMap((p, i) => (p.locked ? [] : [i]));
      expect(unlocked.map((i) => pins.pins[i]!.id)).toEqual(pins.pins.filter((p) => count(held, p.id) > 0).map((p) => p.id));
      expect(unlocked.map((i) => pins.pins[i]!.id)).toEqual(expect.arrayContaining([PIN, avatar]));
      await snap(page, "talismans");

      // every owned talisman but the avatar's offers USE AS PROFILE ICON
      for (const at of unlocked) {
        await tap(page, 1, `${PINS.content}/#${at}`);
        await expect.poll(async () => (await roster(page))?.pinDetails ?? null).not.toBe(null);
        expect((await roster(page))!.pinDetails!.avatarButton, `talisman ${pins.pins[at]!.id}`).toBe(pins.pins[at]!.id !== avatar);
        await tap(page, 4, PIN_DETAILS.close);
        await expect.poll(async () => (await roster(page))?.pinDetails ?? null).toBe(null);
      }

      // the given talisman's details: USE AS PROFILE ICON makes it the player's avatar (the server holds it), then hides
      await tap(page, 1, `${PINS.content}/#${pins.pins.findIndex((p) => p.id === PIN)}`);
      await expect.poll(async () => (await roster(page))?.pinDetails).toMatchObject({ image: true, obscured: false, avatarButton: true, achievement: false });
      expect((await roster(page))!.pinDetails!.name).not.toBe("");
      await snap(page, "talisman_details");
      await tap(page, 4, PIN_DETAILS.avatar);
      await expect.poll(async () => Number((await player()).avatarId)).toBe(PIN);
      await expect.poll(async () => (await roster(page))?.pinDetails?.avatarButton).toBe(false);
      await snap(page, "talisman_avatar_set");
      await tap(page, 4, PIN_DETAILS.close);
      await expect.poll(async () => (await roster(page))?.pinDetails ?? null).toBe(null);
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
