import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SetPlayerSquadSelectionRequestSchema,
  SetPlayerSquadSelectionResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { ROSTER, WAR } from "../../src/screens/club-war-bindings";
import { GM_CLUB_WAR_DEFENSE } from "../../src/screens/club-war-data";
import { HOME_CLUB_WAR } from "../../src/screens/home-club-war";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect, reloadToForm } from "../support/connect";

// A new club conquest defense opens with the squad the player keeps for defenses, as the game opens it: the player
// keeps two characters in the club war defense squad slot; SET DEFENSES, EDIT on an empty row: the squad select opens
// with those two characters in the squad (not empty). Screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server whose club wars follow the
// schedule (ARCANE_CLUB_WAR_ALWAYS_ON=0, ARCANE_CLUB_WAR_MIN_MEMBERS=0, ARCANE_CLUB_WAR_HUMAN_OPPONENTS=0) with server-played
// clubs to match against (ARCANE_POPULATION_SEED, e.g. 7) on a fresh
// database whose calendar starts in a war's planning phase (ARCANE_GAME_EPOCH, e.g. 1701806400: a Tuesday noon,
// Pacific), with its admin API on; the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? `${process.env.ARCANE_E2E_SHOTS_ROOT ?? "test-results/e2e"}/club-war-defense-prefill`;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server in a club war's planning phase, admin API on)");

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

test("a new defense's squad select opens with the squad kept for club war defenses", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(8 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  const conn = new Connection(url.origin);
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
    await conn.call("create_club", create(CreateClubRequestSchema, { name: `Wardens ${Date.now() % 100000}` }), CreateClubResponseSchema);
    const api = await admin(url.origin, "club-war-defense-prefill-e2e");
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await api.post(`players/${me.id}/level`, { level: 35 }); // the war's lockable feature opens at level 20
    // two of the player's characters kept as the club war defense squad
    const kept = me.unitInventory.slice(0, 2).map((u) => u.definitionId);
    expect(kept).toHaveLength(2);
    await conn.call(
      "set_squad_selection",
      create(SetPlayerSquadSelectionRequestSchema, { squadSelection: { gameMode: GM_CLUB_WAR_DEFENSE, slot: 0n, unitIds: kept, spellIds: [], leaderUnitId: kept[0]! } }),
      SetPlayerSquadSelectionResponseSchema,
    );
    await reloadToForm(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 0, HOME_CLUB_WAR.tile);
    await ready(page, "club-war");
    await tap(page, 0, WAR.roster);
    await expect.poll(async () => (await page.evaluate(() => window.__arcaneClubWar))?.texts?.popup).toBe("roster");
    // EDIT on an empty row: the squad select with the kept squad
    await tap(page, 3, `${ROSTER.content}/#0/Button Area/Edit Button`);
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.units.filter((u) => u !== null).length ?? 0)).toBe(2);
    await page.screenshot({ path: `${SHOTS}/00_new_defense_prefilled.png` });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    conn.close();
  }
});
