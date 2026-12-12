import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  GetScheduledEventsRequestSchema,
  GetScheduledEventsResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SetPlayerSquadSelectionRequestSchema,
  SetPlayerSquadSelectionResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  TowerRequestSchema,
  TowerResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { EV, EVENT } from "../../src/screens/events-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { INSTANT } from "../../src/screens/instant-battle";
import { DETAILS_SIM, FLOOR, TOWER } from "../../src/screens/towers-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { DIALOG } from "../../src/screens/guide-dialog";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { GM_TOWER } from "../../src/screens/towers-data";
import { tapContinue } from "./battle-continue";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { LOADS, tapStill, dragIntoView } from "../support/still-tap";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";
import { pressConnect, reloadToForm } from "../support/connect";

// A won event tower floor replayed at once, as a player does it: a new account (tutorial skipped) given, through the
// server's admin API, a level and characters raised high opens the limited time events, the tower event's first map
// and its tower, and fights the first floor (BATTLE, the squad select, the battle on auto) to a win. Back in the tower,
// the won floor's details offer the instant battle; it opens the auto-win popup, whose first run plays one battle at
// once and lists what it won (instant_battle_tower_event on the wire). Before the win, the floor's squad select with a
// squad of none of the characters the floor asks for: BATTLE says in the dialog what the floor's restriction asks
// for and starts nothing. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on an arcane-server serving a tower event now, with its
// battle server and admin API on, and ARCANE_CONTENT_DIR (the floor's restriction in the gamedata); the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/tower-event-instant";
const BATTLE_TIMEOUT = 15 * 60_000;

test.skip(!SERVER || !process.env.ARCANE_CONTENT_DIR, "needs ARCANE_E2E_SERVER (arcane-server serving a tower event, admin API on) and ARCANE_CONTENT_DIR");

/** taps a node once it stands still (home's tiles slide in: a tap taken then opened the tile beside it) */
const tap = tapStill;

/** Drags the shown list until node `path` of tree 0 stands still on screen (dragIntoView). */
const scrollTo = (page: Page, path: string) => dragIntoView(page, 0, path);

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const towers = (page: Page) => page.evaluate(() => window.__arcaneTowers);

test("a won event tower floor is replayed at once from its details", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  let replays = 0;
  page.on("websocket", (ws) => ws.on("framesent", (f) => void (Buffer.from(f.payload).includes("instant_battle_tower_event") && replays++)));
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const sched = await conn.call("get_scheduled_events", create(GetScheduledEventsRequestSchema, {}), GetScheduledEventsResponseSchema);
    const tower = sched.towerEvents.find((t) => t.maps.length > 0);
    expect(tower, "a tower event served now").toBeDefined();
    // its first map's tower, with what AUTO COMPLETE costs
    const towerId = tower!.maps[0]!.id!.towerId;
    const mapId = tower!.maps[0]!.id!.mapId;
    const res = await conn.call("tower", create(TowerRequestSchema, { towersDefIds: [towerId] }), TowerResponseSchema);
    const map = (res.tower ?? res.towers[0])!.maps.find((m) => m.id?.mapId === mapId)!;
    expect(map.nodes.length).toBeGreaterThan(1);
    // a squad strong enough for the first floor and that its restriction takes (the characters it asks for, by
    // category, from the content set's gamedata): five of them raised high, stronger than the account's own
    const api = await admin(url.origin, "tower-event-instant-e2e");
    const playable = ((await api.get("units")) as { units: { id: number }[] }).units.map((u) => u.id);
    const gd = JSON.parse(readFileSync(join(process.env.ARCANE_CONTENT_DIR!, "gamedata", "gamedata-static.json"), "utf8")) as {
      unit: { id: number; categories?: number[] }[];
      battleRestriction: { id: number; squadRequirement?: { requiredUnitFilters?: { unitFilter: { categories: number[] } }[] } }[];
    };
    const restriction = gd.battleRestriction.find((r) => r.id === Number(map.nodes[0]!.battleData?.battleRestriction ?? 0n));
    const wanted = new Set(restriction?.squadRequirement?.requiredUnitFilters?.flatMap((f) => f.unitFilter.categories) ?? []);
    const own = me.unitInventory.map((u) => Number(u.definitionId));
    const fits = gd.unit.filter((u) => playable.includes(u.id) && (wanted.size === 0 || (u.categories ?? []).some((c) => wanted.has(c)))).map((u) => u.id);
    expect(fits.length, "characters the first floor takes").toBeGreaterThanOrEqual(5);
    await api.post(`players/${me.id}/level`, { level: 50 });
    await api.post(`players/${me.id}/units`, { units: fits.slice(0, 5), rarity: 7, level: 70, gear_tier: 8 });
    // a tower squad of a character the floor's required filter does not count (the account's own)
    const misfit = own.find((id) => !fits.includes(id) && !(gd.unit.find((u) => u.id === id)?.categories ?? []).some((c) => wanted.has(c)));
    expect(wanted.size > 0 && misfit !== undefined, "the first floor asks for characters of a kind the account's own are not").toBe(true);
    const keepSquad = (units: number[]) =>
      conn.call("set_squad_selection", create(SetPlayerSquadSelectionRequestSchema, { squadSelection: { gameMode: GM_TOWER, slot: 0n, unitIds: units.map(BigInt), spellIds: [], leaderUnitId: BigInt(units[0]!) } }), SetPlayerSquadSelectionResponseSchema);
    // raised past the floor's own filter (its gear tier), so it can stand in the squad
    await api.post(`players/${me.id}/units`, { units: [misfit], rarity: 3, level: 30, gear_tier: 3 });
    await keepSquad([misfit!]);
    await reloadToForm(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");

    // --- the tower event's first map, its tower (from home)
    const openTower = async () => {
      await tap(page, 0, HOME_EVENTS.event);
      await ready(page, "events");
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneEvents))?.title ?? "").not.toBe("");
      const order = [...sched.eventGroups].sort((x, y) => (x.sortOrder < y.sortOrder ? -1 : x.sortOrder > y.sortOrder ? 1 : x.contentId < y.contentId ? -1 : 1));
      const shown = order.filter((g) => sched.scheduledEvents.some((e) => e.eventGroupId === g.contentId) || sched.towerEvents.some((t) => t.eventGroupId === g.contentId));
      const g = shown.findIndex((x) => x.contentId === tower!.eventGroupId);
      await scrollTo(page, `${EV.groupsContent}/#${g}/Right Container/Enter Button`);
      await tap(page, 0, `${EV.groupsContent}/#${g}/Right Container/Enter Button`);
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneEvents))?.level).toBe("events");
      const k = sched.scheduledEvents.filter((e) => e.eventGroupId === tower!.eventGroupId).length; // the first map's card follows the group's events
      await scrollTo(page, `${EV.eventsContent}/#${k}/${EVENT.enter}`);
      await tap(page, 0, `${EV.eventsContent}/#${k}/${EVENT.enter}`);
      await ready(page, "tower");
      await expect.poll(async () => (await towers(page))?.tower?.details?.title ?? "").not.toBe("");
    };
    await openTower();

    // --- the squad the floor does not let in: BATTLE says what the restriction asks for, nothing starts
    let starts = 0;
    page.on("request", (r) => void (r.url().includes("tower_event_battle_start") && starts++));
    page.on("websocket", (ws) => ws.on("framesent", (f) => void (Buffer.from(f.payload).includes("tower_event_battle_start") && starts++)));
    await tap(page, 1, DETAILS.battle);
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.units.filter((u) => u !== null).length ?? 0)).toBe(1);
    // REQUIREMENTS lists what the floor asks (its kind, how many of the squad are of it), not a full squad it does not ask
    const asked = await page.evaluate(() => window.__arcaneSquad!.requirements);
    test.info().annotations.push({ type: "requirements", description: asked });
    expect(asked).toMatch(/^REQUIREMENTS\n/);
    expect(asked).not.toContain("FULL SQUAD");
    expect(asked).toMatch(/: 0 \/ \d+ Characters/);
    // the unmet count drawn red, as the game colours it
    expect(await page.evaluate(() => window.__arcaneSquad!.requirementColors)).toContainEqual({ text: "0", color: "#FF2C5A" });
    await snap(page, "requirements_unmet");
    await tap(page, 0, SQUAD.battle);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.dialog?.text ?? "")).toMatch(/^Your current Deck does not meet all Battle restrictions/);
    await snap(page, "restriction_alert");
    expect(starts).toBe(0);
    await tap(page, (await page.evaluate(() => window.__arcaneSquad!.dialog!.tree))!, DIALOG.confirm);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.dialog ?? null)).toBeNull();
    const hud = await page.evaluate((p) => [1, 2, 3, 4].find((t) => window.__arcaneLocate?.(t, p)?.onScreen) ?? 3, HUD_BACK);
    await tap(page, hud, HUD_BACK);
    await ready(page, "tower");
    expect(starts).toBe(0);
    // the squad of characters the floor takes, as the server keeps it for the tower; the game opened again
    await keepSquad(fits.slice(0, 5));
    conn.close();
    await reloadToForm(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await openTower();

    // --- the first floor fought and won (BATTLE, the squad select, BATTLE, the battle on auto, CONTINUE)
    await expect.poll(async () => (await towers(page))?.tower?.details?.title ?? "").not.toBe("");
    await tap(page, 1, DETAILS.battle);
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.units.filter((u) => u !== null).length ?? 0)).toBe(5);
    // the squad of the floor's kind: the requirement met
    const met = await page.evaluate(() => window.__arcaneSquad!.requirements);
    test.info().annotations.push({ type: "requirements met", description: met });
    expect(met).not.toMatch(/: 0 \/ \d+ Characters/);
    // met: its count drawn green, none red
    const metColors = await page.evaluate(() => window.__arcaneSquad!.requirementColors);
    expect(metColors.length).toBeGreaterThan(0);
    expect(metColors.every((c) => c.color === "#30FF00")).toBe(true);
    await snap(page, "requirements_met");
    await tap(page, 0, SQUAD.battle);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
    expect(await page.evaluate(() => window.__arcaneBattle?.phase), await page.evaluate(() => window.__arcaneBattle?.notice ?? "")).toBe("battle");
    await turnAutoOn(page);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
    const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
    expect(battle.phase, battle.notice).toBe("result");
    expect(battle.result!.won, "the first floor won").toBe(true);
    await snap(page, "floor_won");
    await tapContinue(page);
    await ready(page, "tower");

    // --- the won floor's details offer the instant battle
    await expect.poll(async () => (await towers(page))?.tower?.floors[0]?.completed ?? false).toBe(true);
    // the tower opens at the next floor: dragged up (the camera climbs down) to the first, as a player does. Each
    // pointer event of a drag waits for the 3D frame the one before it asked for, and the test browsers draw on the CPU
    // (measured with three at once: frames of 0.1 to 0.6 s at rest, a whole drag 2.7 to 26 s), so a drag is waited for
    // as a load until its frame is drawn (the camera's time moved); inside a 15 s poll one drag used it all up
    const banner = `${TOWER.overlay}/Floor 1/${FLOOR.banner}`;
    const floorOne = () => page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, banner);
    for (let drags = 0; !(await floorOne()); drags++) {
      expect(drags, "the first floor on screen after a few drags").toBeLessThan(8);
      const before = (await towers(page))?.tower?.time ?? null;
      await page.mouse.move(400, 550);
      await page.mouse.down();
      await page.mouse.move(400, 250, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => (await towers(page))?.tower?.time ?? null, { timeout: LOADS, message: "the drag drawn" }).not.toBe(before);
    }
    await tap(page, 0, banner);
    await expect.poll(async () => (await towers(page))?.tower?.details?.title ?? "").not.toBe("");
    await snap(page, "won_floor");
    expect(replays).toBe(0);
    await tap(page, 1, DETAILS_SIM);
    await expect.poll(() => page.evaluate(() => window.__arcaneInstant ?? null), { timeout: 60_000 }).not.toBeNull();
    await snap(page, "instant_popup");
    expect((await page.evaluate(() => window.__arcaneInstant!)).buttons.length).toBeGreaterThan(0);
    // the popup is drawn over the tower's views (its tree follows theirs)
    const popupTree = await page.evaluate((p) => [2, 3, 4, 5, 6].find((t) => window.__arcaneLocate?.(t, p)?.onScreen) ?? -1, INSTANT.buttons[0]!);
    await tap(page, popupTree, INSTANT.buttons[0]!);
    await expect.poll(async () => (await page.evaluate(() => window.__arcaneInstant))?.rewards.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
    expect(replays).toBe(1);
    await snap(page, "instant_won");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
