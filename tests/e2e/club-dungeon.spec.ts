import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  ClubDungeonStatusRequestSchema,
  ClubDungeonStatusResponseSchema,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  HomeRaidStatusesRequestSchema,
  HomeRaidStatusesResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_RAIDS } from "../../src/screens/home-raids";
import { SELECT } from "../../src/screens/raids-bindings";
import { RAID_BOARD } from "../../src/screens/raid-leaderboard-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// The club dungeon end to end, as a club member plays it: a new account creates a club over the protocol and the
// server's admin API raises it to level 30 (the dungeon opens at 10) with six 3-star level-35 units. Club adventures
// lists the dungeon's card after the expedition's (today's attempts "0/3"); the card opens the dungeon on its map: the
// state (EXPIRES IN), the attempts (x3), the four node widgets placed over the cave; every map stands in the list,
// which a drag scrolls and scrolls back. The leaderboard opens on ALL CLUBS with MY CLUB beside it, whose members are
// player rows; a tapped one shows on the player card. The first node opens its details; BATTLE opens the squad
// select; the battle on auto ends, and a won battle leaves a door to choose: the door select shows the doors, one is chosen and its sequences play, then
// CONTINUE goes back to the dungeon with one attempt used. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server (club_dungeon on, its default)
// with its battle server and its admin API on (see raids.spec.ts).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/club-dungeon";
const BATTLE_TIMEOUT = 15 * 60_000;
const BUTTONS = "Overlay Canvas/Buttons";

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

const dungeon = (page: Page) => page.evaluate(() => window.__arcaneClubDungeon ?? null);
const texts = async (page: Page) => (await dungeon(page))?.texts as Record<string, unknown> | undefined;

test("a club member opens the club dungeon from club adventures, sees its map, fights a node and picks a door", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 15 * 60_000);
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
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      await conn.call("create_club", create(CreateClubRequestSchema, { name: `Delvers ${Date.now() % 100000}` }), CreateClubResponseSchema);
      const api = await admin(url.origin, "club-dungeon-e2e");
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      await api.level(me.id, 30);
      const playable = ((await api.get("units")) as { units: { id: number }[] }).units.map((u) => u.id);
      await api.post(`players/${me.id}/units`, { units: playable.slice(0, 6), rarity: 3, level: 35, gear_tier: 3 });
      const raids = (await conn.call("home_get_raid_statuses", create(HomeRaidStatusesRequestSchema, {}), HomeRaidStatusesResponseSchema)).raidDefinitions.length;
      await page.reload();
      await skipTutorialFirst(page);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // club adventures: the raids, the expedition, then the club dungeon's card with today's attempts
      await tap(page, 0, HOME_RAIDS.tile);
      await ready(page, "raids");
      await expect.poll(async () => ((await page.evaluate(() => window.__arcaneRaids?.texts))?.names as string[] | undefined)?.length ?? 0).toBe(raids + 2);
      const cards = (await page.evaluate(() => window.__arcaneRaids!.texts)) as { names: string[]; subtitles: string[] };
      expect(cards.names[raids + 1]).toBe("CLUB DUNGEON");
      expect(cards.subtitles[raids + 1]).toBe("0/3");
      // the list may need a drag to show the last card
      const card = `${SELECT.content}/#${raids + 1}`;
      for (let i = 0; i < 6 && !(await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, card)); i++) {
        await page.mouse.move(900, 400);
        await page.mouse.down();
        await page.mouse.move(400, 400, { steps: 8 });
        await page.mouse.up();
      }
      await snap(page, "club_adventures");
      await tap(page, 0, card);
      await ready(page, "club-dungeon");

      // the dungeon: its state, the attempts, the map's node widgets placed over the cave
      await expect.poll(async () => (await texts(page))?.state).toBe("EXPIRES IN:");
      expect((await texts(page))?.attempts).toBe("x3");
      await expect.poll(async () => ((await texts(page))?.nodes as { placed: boolean }[] | undefined)?.every((n) => n.placed) ?? false, { timeout: 60_000 }).toBe(true);
      expect(((await texts(page))?.nodes as { label: string }[]).map((n) => n.label)).toEqual(["1", "2", "3", "4"]);
      await snap(page, "dungeon");
      // every map stands in the list; the player's in sight, its nodes spread over the screen (not a dot: each map
      // keeps its own size where its list item is)
      await expect.poll(async () => ((await texts(page))?.placedMaps as boolean[] | undefined)?.every(Boolean) ?? false, { timeout: 60_000 }).toBe(true);
      const spread = (await texts(page))!.nodes as { at: [number, number] }[];
      const xs = spread.map((n) => n.at[0]);
      const ys = spread.map((n) => n.at[1]);
      expect(Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(300);
      // a drag up scrolls the list towards the next map, a drag down brings it back
      const startOffset = (await texts(page))!.offset as number;
      await page.mouse.move(640, 500);
      await page.mouse.down();
      await page.mouse.move(640, 250, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => (await texts(page))!.offset as number).toBeGreaterThan(startOffset);
      await snap(page, "dungeon_scrolled");
      // the list glides on after a release (its inertia): drags down until it is back where it opened
      await expect
        .poll(
          async () => {
            const at = (await texts(page))!.offset as number;
            if (at >= startOffset + 1) {
              await page.mouse.move(640, 250);
              await page.mouse.down();
              await page.mouse.move(640, 500, { steps: 8 });
              await page.mouse.up();
            }
            return at;
          },
          { timeout: 30_000 },
        )
        .toBeLessThan(startOffset + 1);
      const viewTree = () => texts(page).then((t) => t!.viewTree as number);

      // the leaderboards: ALL CLUBS first, MY CLUB beside it
      await tap(page, await viewTree(), `${BUTTONS}/Leaderboard Button`);
      await ready(page, "raid-leaderboard");
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneRaidLeaderboard ?? null))?.loading ?? true).toBe(false);
      expect((await page.evaluate(() => window.__arcaneRaidLeaderboard!)).tabs.map((t) => t.label)).toEqual(["ALL CLUBS", "MY CLUB"]);
      await snap(page, "leaderboard");
      // MY CLUB: the club's members as player rows (the player's own among them); a tapped row shows on the player card
      await tap(page, 0, `${RAID_BOARD.tabContent}/#1`);
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneRaidLeaderboard ?? null))?.players?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
      const members = (await page.evaluate(() => window.__arcaneRaidLeaderboard!)).players!;
      expect((await page.evaluate(() => window.__arcaneRaidLeaderboard!)).rows).toEqual([]);
      await tap(page, 0, `${RAID_BOARD.playerContent}/#0`);
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneRaidLeaderboard!)).player?.name).toBe(members[0]!.name);
      await snap(page, "leaderboard_members");
      await tap(page, 0, RAID_BOARD.close);
      await ready(page, "club-dungeon");

      // the first node: its details, BATTLE, the squad select, the battle on auto
      const nodeTree = ((await texts(page))!.nodeTrees as number[])[0]!;
      await tap(page, nodeTree, "Button");
      await ready(page, "club-dungeon-node");
      await snap(page, "node_details");
      await tap(page, 0, DETAILS.battle);
      await ready(page, "squad");
      await tap(page, 0, SQUAD.battle);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
      await turnAutoOn(page);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
      const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
      expect(battle.phase, battle.notice).toBe("result");
      await snap(page, "battle_result");
      await tapContinue(page);

      const held = (await conn.call("club_dungeon_status", create(ClubDungeonStatusRequestSchema, {}), ClubDungeonStatusResponseSchema)).status!;
      expect(held.limitedAttemptsRemaining).toBe(2n);
      if (held.hasPendingDoorSelection) {
        // the door select: the doors stand, one is chosen, its sequences play, CONTINUE goes back to the dungeon
        await ready(page, "club-dungeon-doors");
        await expect.poll(async () => ((await texts(page))?.doors as boolean[] | undefined)?.some(Boolean) ?? false, { timeout: 60_000 }).toBe(true);
        await snap(page, "doors");
        // every door stands; those the club already found wrong show their fail effect
        const shown = (await texts(page))!;
        expect((shown.doors as boolean[]).every(Boolean)).toBe(true);
        expect(shown.fails).toEqual((shown.doors as boolean[]).map((_, i) => (shown.failed as number[]).includes(i)));
        // the doors standing are the screen's first trees: the first one not found wrong yet (a door found wrong is refused)
        const chosen = (shown.doors as boolean[]).findIndex((_, i) => !(shown.failed as number[]).includes(i));
        await tap(page, chosen, "Button");
        await expect.poll(async () => (await texts(page))?.chosen ?? null).toBe(chosen);
        // the chosen door's model plays the sequences' triggers (Try while it is tried, then Open or Fail)
        await expect.poll(async () => ((await texts(page))?.doorStates as (string | null)[] | undefined)?.[chosen] ?? "Idle", { timeout: 30_000 }).not.toMatch(/^Idle$/i);
        await expect.poll(async () => (await texts(page))?.done, { timeout: 120_000 }).toBe(true);
        await snap(page, "door_outcome");
        await page.mouse.click(640, 360);
      }
      await ready(page, "club-dungeon");
      await expect.poll(async () => (await texts(page))?.attempts).toBe("x2");
      await snap(page, "dungeon_after");
      // back: club adventures again (once every map stands, the trees no longer change)
      await expect.poll(async () => ((await texts(page))?.placedMaps as boolean[] | undefined)?.every(Boolean) ?? false, { timeout: 60_000 }).toBe(true);
      await tap(page, (await viewTree()) + 1, HUD_BACK);
      await ready(page, "raids");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
