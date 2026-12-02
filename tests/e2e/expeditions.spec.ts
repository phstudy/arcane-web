import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  ExpeditionGetMarkedRoomsRequestSchema,
  ExpeditionGetMarkedRoomsResponseSchema,
  ExpeditionGetRoomInfoRequestSchema,
  ExpeditionGetRoomInfoResponseSchema,
  ExpeditionStatusRequestSchema,
  ExpeditionStatusResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { BATTLE_ROW, BOARD, BOSS, FLOOR, ROOM, TIER, DIFFICULTY } from "../../src/screens/expeditions-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_RAIDS } from "../../src/screens/home-raids";
import { SELECT } from "../../src/screens/raids-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { DEPLOY } from "../../src/screens/deploy-room";
import { BOSS_PANEL } from "../../src/screens/expedition-boss-panel";
import { ROOM_INFO } from "../../src/screens/expedition-room-info";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// A club expedition end to end, as a club leader plays it: a new account creates a club over the protocol; the
// server's admin API (audited) gives it six level-20 units (tier 1's recommended strength). The account opens club
// adventures from the home tile, the expedition's card (after the raids), SELECT DIFFICULTY, tier 1 (start_expedition),
// ENTER FLOOR: the floor's board in 3D; it taps an open battle room, BATTLE on its first battle, BATTLE on the squad
// select, plays the battle on auto to its result and CONTINUEs back to the board, where the room's popup shows what the
// server holds. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its battle server and its
// admin API on (password-less on a loopback-bound server, else ARCANE_E2E_ADMIN_PASSWORD); the persistent Chromium
// profile (ARCANE_E2E_PROFILE) has the content set imported for that origin, else ARCANE_E2E_CONTENT_ZIP is imported.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/expeditions";
/** the RAIDS lockable feature's level (v29 set): home asks for the raids from it on */
const RAIDS_LEVEL = 30;
const BATTLE_TIMEOUT = 15 * 60_000;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server + battle server with its admin API on)");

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

const exp = (page: Page) => page.evaluate(() => window.__arcaneExpeditions);
const texts = async (page: Page) => (await exp(page))?.texts as Record<string, unknown> | undefined;

test("a club leader starts the club expedition, enters its first floor and wins or loses a battle room's battle on auto; the board shows what the server holds", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 15 * 60_000);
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
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      await conn.call("create_club", create(CreateClubRequestSchema, { name: `Explorers ${Date.now() % 100000}` }), CreateClubResponseSchema);
      // six units of tier 1's recommended strength (the account's own first, then others)
      const api = await admin(url.origin, "expeditions-e2e");
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      const playable = ((await api.get("units")) as { units: { id: number }[] }).units.map((u) => u.id);
      const own = me.unitInventory.map((u) => Number(u.definitionId)).filter((id) => playable.includes(id));
      const squad = [...own, ...playable.filter((id) => !own.includes(id))].slice(0, 6);
      await api.post(`players/${me.id}/units`, { units: squad, rarity: 1, level: 20, gear_tier: 2 });
      // club adventures' tile names a raid once home asks for them: at the RAIDS lockable feature's level (30 in the
      // v29 set), as the original client's home does
      await api.level(me.id, RAIDS_LEVEL);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.raids?.title ?? ""), { timeout: 60_000 }).not.toBe("");
      await snap(page, "home");

      // club adventures: the expedition's card right after the raids (the club dungeon's follows it while that is open)
      await tap(page, 0, HOME_RAIDS.tile);
      await ready(page, "raids");
      const names = await page.evaluate(() => (window.__arcaneRaids?.texts as { names: string[] } | undefined)?.names ?? []);
      const expedition = names.indexOf("CLUB EXPEDITION");
      expect(expedition).toBeGreaterThan(0);
      expect(names.slice(expedition + 1).every((n) => n === "CLUB DUNGEON")).toBe(true);
      // the list may need a drag to show the expedition's card
      const last = `${SELECT.content}/#${expedition}`;
      for (let i = 0; i < 6 && !(await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, last)); i++) {
        await page.mouse.move(900, 400);
        await page.mouse.down();
        await page.mouse.move(400, 400, { steps: 8 });
        await page.mouse.up();
      }
      await snap(page, "club_adventures");
      await tap(page, 0, last);

      // the floor select before the club started: SELECT DIFFICULTY
      await ready(page, "expedition-floors");
      await expect.poll(async () => (await texts(page))?.started).toBe(false);
      expect((await texts(page))?.title).toBe("CLUB EXPEDITION");
      // the difficulty select scene in 3D, its widget SELECT DIFFICULTY on the screen
      await expect.poll(async () => (await exp(page))?.floors?.scene, { timeout: 30_000 }).toBe("difficulty");
      expect((await exp(page))!.floors!.widgets).toMatchObject([{ title: "SELECT DIFFICULTY", locked: false }]);
      expect((await exp(page))!.floors!.widgets[0]!.at).not.toBeNull();
      expect((await exp(page))!.floors!.outro).toBe(false);
      await snap(page, "floor_select_unstarted");
      await tap(page, 0, FLOOR.selectDifficulty);
      await ready(page, "expedition-difficulty");
      expect(((await texts(page))?.names as string[])[0]).toBe("TIER 1");
      await snap(page, "difficulty");
      await tap(page, 0, `${DIFFICULTY.content}/#0/${TIER.select}`);

      // started: the floor select with ENTER FLOOR, the title naming the tier, the server's status
      await ready(page, "expedition-floors");
      // started, its door not yet seen: the difficulty select scene opens its door (a five second sequence, so watched
      // first), then the floors show; the view's controls are put away meanwhile (ENTER FLOOR, SELECT DIFFICULTY: neither
      // on screen)
      await expect.poll(async () => (await exp(page))?.floors?.outro, { timeout: 30_000, intervals: [100] }).toBe(true);
      for (const p of [FLOOR.enter, FLOOR.selectDifficulty]) expect(await page.evaluate((path) => window.__arcaneLocate?.(0, path)?.onScreen ?? false, p)).toBe(false);
      await snap(page, "floor_select_outro");
      await expect.poll(async () => (await exp(page))?.floors?.scene, { timeout: 30_000 }).toBe("floors");
      await ready(page, "expedition-floors");
      await expect.poll(async () => (await texts(page))?.started).toBe(true);
      const status = (await conn.call("get_expedition_status", create(ExpeditionStatusRequestSchema, {}), ExpeditionStatusResponseSchema)).status!;
      expect(status.started).toBe(true);
      expect((await texts(page))?.title).toBe("CLUB EXPEDITION: TIER 1");
      // the floors' mean progress as the server holds it (the entrance and the rooms open around it count already)
      const mean = status.floorProgress.reduce((a, b) => a + b, 0) / Math.max(1, status.floorProgress.length);
      expect((await texts(page))?.progress).toBe(`TOTAL CLUB EXPEDITION: ${Math.trunc(mean * 100)}% COMPLETE`);
      await snap(page, "floor_select_started");

      // the 3D floors: a widget per floor of the tier over its entrance, only the first open; ENTER FLOOR for the floor in view
      await expect.poll(async () => (await exp(page))?.floors?.widgets.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(1);
      // the expedition's first visit: the camera comes in at the last floor, holds, then goes back to the first
      await expect.poll(async () => (await exp(page))?.floors?.dragging, { timeout: 10_000 }).toBe(true);
      const lastFloor = (await exp(page))!.floors!.widgets.length - 1;
      expect((await exp(page))!.floors!.visited[0]).toBe(lastFloor);
      expect((await exp(page))!.floors!.visited.at(-1)).toBe(0);
      const floors = (await exp(page))!.floors!;
      expect(floors.current).toBe(0);
      expect(floors.enter).toBe(true);
      expect(floors.widgets[0]).toMatchObject({ locked: false });
      expect(floors.widgets[1]).toMatchObject({ locked: true });
      expect(floors.widgets[0]!.at).not.toBeNull();
      // the opening zoom ends, then a drag to the left brings the next (locked) floor into view: ENTER FLOOR greys. A
      // floor is 13 units wide and the rig slides 0.04 units per pixel of a 1080-line screen: a floor is a drag of 325
      // such pixels, 220 of the page's 720
      await expect.poll(async () => (await exp(page))?.floors?.dragging, { timeout: 10_000 }).toBe(true);
      const floorDrag = Math.round(((13 / 0.04) * page.viewportSize()!.height) / 1080);
      await page.mouse.move(900, 400);
      await page.mouse.down();
      await page.mouse.move(900 - floorDrag, 400, { steps: 12 });
      await page.mouse.up();
      await expect.poll(async () => (await exp(page))?.floors?.current).toBe(1);
      expect((await exp(page))?.floors?.enter).toBe(false);
      await snap(page, "floor_select_dragged");
      // the greyed ENTER FLOOR scrolls back to an open floor
      await tap(page, 0, FLOOR.enter);
      await expect.poll(async () => (await exp(page))?.floors?.current).toBe(0);
      await expect.poll(async () => (await exp(page))?.floors?.enter).toBe(true);
      // one tap, though the camera may still be gliding back: the pick takes over from the glide
      await tap(page, 0, FLOOR.enter);

      // the board: the 3D floor, FLOOR 1, an open battle room
      await ready(page, "expedition-board");
      expect((await texts(page))?.title).toBe("FLOOR 1");
      // the board's scene plays its ambience
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneSound?.playing() ?? [])).some((p) => !p.music), { timeout: 30_000 }).toBe(true);
      // the board's first frame: its rooms projected on the page
      await expect.poll(async () => ((await exp(page))?.rooms ?? []).some((r) => r.at !== null), { timeout: 30_000 }).toBe(true);
      await snap(page, "board");
      // the floor's first showing in this expedition: every open room's tile opens (faded until its wait is over, then
      // its animated model from its first state through its opening to its idle; completed rooms show broken)
      const tileOf = async (x: number, y: number) => ((await exp(page))?.tiles ?? []).find((t) => t.x === x && t.y === y)?.shows ?? "";
      const openAnimated = ((await exp(page))?.rooms ?? []).filter((r) => r.open && r.kind !== "empty");
      for (const r of openAnimated) await expect.poll(() => tileOf(r.x, r.y), { timeout: 30_000, message: `tile ${r.x},${r.y} opened` }).toMatch(/^animated:(idle|complete)$/);
      await snap(page, "board_tiles_open");
      // the open rooms' models show the particle systems inside them (a battle room's flame, a chest's glow, a beacon
      // chamber's orb); battle tiles stand turned by a quarter turn; a boss room keeps an orb per beacon chamber left
      const tiles = (await exp(page))?.tiles ?? [];
      const kindOf = (x: number, y: number) => openAnimated.find((r) => r.x === x && r.y === y)?.kind;
      for (const t of tiles.filter((q) => kindOf(q.x, q.y))) expect(t.particles, `tile ${t.x},${t.y} particles`).toBeGreaterThan(0);
      // the open rooms' stencil quads over the fog of war; a locked room has none
      for (const t of tiles) expect(t.stencil, `tile ${t.x},${t.y} stencil`).toBe(!!kindOf(t.x, t.y));
      for (const t of tiles) expect(t.turn % 90).toBe(0);
      const allRooms = (await exp(page))?.rooms ?? [];
      // a locked beacon chamber shows its model in its first state's pose (with the fade material), not its faded model
      const lockedBeacons = allRooms.filter((r) => r.kind === "deploy" && !r.open);
      expect(lockedBeacons.length, "a locked beacon chamber on the first floor").toBeGreaterThan(0);
      for (const r of lockedBeacons) expect(tiles.find((t) => t.x === r.x && t.y === r.y)?.shows, `locked beacon ${r.x},${r.y}`).toBe("animated:Start");
      const beacons = allRooms.filter((r) => r.kind === "deploy" && !r.completed).length;
      for (const b of allRooms.filter((r) => r.kind === "boss")) expect(tiles.find((t) => t.x === b.x && t.y === b.y)?.orbs).toBe(beacons);
      // an ornamental tile on every cell next to an open room that is not an open room itself; the layout's
      // decorations stand on the board
      const open = new Set(allRooms.filter((r) => r.open).map((r) => `${r.x},${r.y}`));
      const around = new Set(allRooms.filter((r) => r.open).flatMap((r) => [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => `${r.x + dx!},${r.y + dy!}`)).filter((k) => !open.has(k)));
      const decor = (await exp(page))?.decor;
      expect(new Set(decor?.ornaments)).toEqual(around);
      expect(decor?.props, "the layout's decorations").toBeGreaterThan(0);
      // shown again (back, ENTER FLOOR again), the board remembers what it showed: no tile waits faded
      const rooms = (await exp(page))?.rooms ?? [];
      test.info().annotations.push({ type: "rooms", description: JSON.stringify(rooms.filter((r) => r.open)) });
      const battleRoom = rooms.find((r) => r.kind === "battle" && r.open && r.at && r.at.x > 0 && r.at.x < 1280 && r.at.y > 0 && r.at.y < 720);
      expect(battleRoom, "an open battle room on screen").toBeTruthy();
      await page.mouse.click(battleRoom!.at!.x, battleRoom!.at!.y);
      await expect.poll(async () => ((await texts(page))?.room as { rows: unknown[] } | null)?.rows.length ?? 0).toBeGreaterThan(0);
      const room = (await texts(page))!.room as { title: string; rows: { battle: boolean; enemies: number; cost: string }[] };
      expect(room.title).toBe("NO RESTRICTIONS");
      expect(room.rows[0]).toMatchObject({ battle: true, cost: "8" });
      expect(room.rows[0]!.enemies).toBeGreaterThan(0);
      await snap(page, "battle_room");

      // BATTLE: the expedition's squad select, then the battle on auto
      await tap(page, 2, `${ROOM.content}/#0/${BATTLE_ROW.battle}`);
      await ready(page, "squad");
      await snap(page, "squad");
      await tap(page, 0, SQUAD.battle);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
      expect(await page.evaluate(() => window.__arcaneBattle?.phase), await page.evaluate(() => window.__arcaneBattle?.notice ?? "")).toBe("battle");
      await snap(page, "battle_start");
      await turnAutoOn(page);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
      const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
      await snap(page, "result");
      test.info().annotations.push({ type: "result", description: JSON.stringify(battle.result) });
      expect(battle.phase, battle.notice).toBe("result");

      // CONTINUE: back on the board with the room's popup open again, as the server holds it
      await tapContinue(page);
      await ready(page, "expedition-board");
      const info = await conn.call("get_room_info", create(ExpeditionGetRoomInfoRequestSchema, { level: 0, x: battleRoom!.x, y: battleRoom!.y }), ExpeditionGetRoomInfoResponseSchema);
      const won = info.battleRoom!.battles.filter((b) => b.completed).length;
      test.info().annotations.push({ type: "server room", description: JSON.stringify({ won, battles: info.battleRoom!.battles.length }) });
      if (won === info.battleRoom!.battles.length) {
        // the battle completed the room: its tile completes (broken) instead of its popup opening again
        await expect.poll(() => tileOf(battleRoom!.x, battleRoom!.y), { timeout: 30_000 }).toBe("animated:complete");
        await snap(page, "board_room_completed");
      } else {
        await expect.poll(async () => ((await texts(page))?.room as { rows: unknown[] } | null)?.rows.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
        const shown = (await texts(page))!.room as { rows: { complete: boolean }[] };
        expect(shown.rows.filter((r) => r.complete).length).toBe(won);
        await snap(page, "board_after");
        await tap(page, 2, ROOM.close);
      }
      const after = (await conn.call("get_expedition_status", create(ExpeditionStatusRequestSchema, {}), ExpeditionStatusResponseSchema)).status!;
      test.info().annotations.push({ type: "spent today", description: JSON.stringify(after.unitStatus?.consumedUnits.map(String)) });

      // MARK TARGETS (the leader): marking mode, the battle room chosen (its tile marked), SUBMIT sends the club's
      // targets (mark_room) and leaves the mode; the server holds the room as marked
      expect((await texts(page))?.mayMark).toBe(true);
      await tap(page, 0, BOARD.mark);
      await expect.poll(async () => (await texts(page))?.marking).toBe(true);
      // where the room shows now (the board came back from the battle: its camera may stand elsewhere)
      const roomNow = ((await exp(page))?.rooms ?? []).find((r) => r.x === battleRoom!.x && r.y === battleRoom!.y)?.at;
      expect(roomNow, "the battle room on screen").toBeTruthy();
      await page.mouse.click(roomNow!.x, roomNow!.y);
      await expect.poll(async () => (await texts(page))?.marked).toEqual([`${battleRoom!.x},${battleRoom!.y}`]);
      await snap(page, "marking");
      await tap(page, 0, BOARD.submitMarking);
      await expect.poll(async () => (await texts(page))?.marking).toBe(false);
      await expect
        .poll(async () => {
          const m = await conn.call("get_marked_rooms", create(ExpeditionGetMarkedRoomsRequestSchema, { floor: 0 }), ExpeditionGetMarkedRoomsResponseSchema);
          return m.x.map((x, i) => `${x},${m.y[i]}`);
        })
        .toEqual([`${battleRoom!.x},${battleRoom!.y}`]);

      // INFO: the floor's rooms by kind with what is completed; a title bar opens its section; the close button closes
      await tap(page, 0, BOARD.info);
      await ready(page, "expedition-room-info");
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneRoomInfo ?? [])).length).toBeGreaterThan(0);
      const sections = (await page.evaluate(() => window.__arcaneRoomInfo))!;
      test.info().annotations.push({ type: "room info", description: JSON.stringify(sections) });
      expect(sections.some((x) => /BATTLE ROOMS/.test(x.title))).toBe(true);
      expect(sections.every((x) => !x.shown)).toBe(true);
      await tap(page, 0, `${ROOM_INFO.content}/#0/Title Bar`);
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneRoomInfo))?.[0]?.shown).toBe(true);
      await snap(page, "room_info");
      await tap(page, 0, ROOM_INFO.close);
      await ready(page, "expedition-board");

      // the boss room open on screen: its popup's left panel; the LEADERBOARD tab shows the club's damage on the boss
      // (get_expedition_boss_leaderboard), the first tab again the mutators
      const bossRoom = ((await exp(page))?.rooms ?? []).find((r) => r.kind === "boss" && r.open && r.at && r.at.x > 0 && r.at.x < 1280 && r.at.y > 0 && r.at.y < 720);
      test.info().annotations.push({ type: "boss room", description: JSON.stringify(bossRoom ?? null) });
      if (bossRoom) {
        await page.mouse.click(bossRoom.at!.x, bossRoom.at!.y);
        await expect.poll(async () => ((await texts(page))?.boss as { panel: { shown: number } } | null)?.panel.shown ?? null, { timeout: 30_000 }).toBe(0);
        await tap(page, 3, `${BOSS_PANEL.tabs[1]}/bg`);
        await expect.poll(async () => ((await texts(page))?.boss as { panel: { shown: number } } | null)?.panel.shown ?? null).toBe(1);
        await snap(page, "boss_leaderboard");
        await tap(page, 3, `${BOSS_PANEL.tabs[0]}/bg`);
        await expect.poll(async () => ((await texts(page))?.boss as { panel: { shown: number } } | null)?.panel.shown ?? null).toBe(0);
        await tap(page, 3, BOSS.close);
      }

      // a beacon chamber open on screen: its popup; AUTO FILL picks characters not spent today, DEPLOY sends them and the
      // chamber's score follows the server's
      const chamber = ((await exp(page))?.rooms ?? []).find((r) => r.kind === "deploy" && r.open && r.at && r.at.x > 0 && r.at.x < 1280 && r.at.y > 0 && r.at.y < 720);
      test.info().annotations.push({ type: "beacon chamber", description: JSON.stringify(chamber ?? null) });
      if (chamber) {
        await page.mouse.click(chamber.at!.x, chamber.at!.y);
        await ready(page, "deploy-room");
        await snap(page, "beacon_chamber");
        await tap(page, 0, DEPLOY.autoFill);
        await expect.poll(async () => (await page.evaluate(() => window.__arcaneDeployRoom))?.picked ?? 0).toBeGreaterThan(0);
        await snap(page, "beacon_chamber_filled");
        await tap(page, 0, DEPLOY.deploy);
        await expect.poll(async () => (await page.evaluate(() => window.__arcaneDeployRoom))?.picked).toBe(0);
        const held = await conn.call("get_room_info", create(ExpeditionGetRoomInfoRequestSchema, { level: 0, x: chamber.x, y: chamber.y }), ExpeditionGetRoomInfoResponseSchema);
        expect((await page.evaluate(() => window.__arcaneDeployRoom))!.progress).toContain(String(held.deployRoom!.score));
        await snap(page, "beacon_chamber_deployed");
        await tap(page, 0, DEPLOY.close);
      }

      // back to the floor select
      await tap(page, 1, HUD_BACK);
      await ready(page, "expedition-floors");
      await snap(page, "floor_select_after");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
