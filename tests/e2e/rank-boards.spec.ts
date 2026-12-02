import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerLeaderboardRequestSchema, PlayerLeaderboardResponseSchema, PlayerLeaderboardType, PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { HOME_KOTH } from "../../src/screens/home-koth";
import { KOTH } from "../../src/screens/koth-bindings";
import { KOTH_BOARD } from "../../src/screens/koth-leaderboard";
import { KOTH_REWARDS } from "../../src/screens/koth-rank-rewards";
import { DEFENSE_LOG } from "../../src/screens/koth-bindings";
import { LOBBY, MODE, SELECT } from "../../src/screens/pvp-bindings";
import { RANK_REWARDS } from "../../src/screens/pvp-rank-rewards";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { dragIntoView } from "../support/still-tap";
import { ensureContent } from "../support/content";

// The arena's and the tournament's rank boards end to end, as a player opens them: the arena lobby's WEEKLY and SEASON
// REWARDS open the league reward tables over the lobby (the player's league marked, the payout countdown), closed again;
// the tournament lobby's LEADERBOARD shows the server's board (the player's own row among them), REWARDS the rank bands
// (the player's band marked), DEFENSE LOG the attacks on the player's defense (none for a new account). Each popup
// closes back onto its lobby. Screenshotted to test-results/e2e/rank-boards/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/rank-boards";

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

/** Drags the shown list until node `path` of tree 0 stands still on screen (dragIntoView). */
const scrollTo = (page: Page, path: string) => dragIntoView(page, 0, path, { at: { x: 640, y: 300 }, distance: 300 });

/** closes a popup view with its close button and waits until it is gone */
async function close(page: Page, screen: string, path: string): Promise<void> {
  await tap(page, 0, path);
  await expect(page.locator(`.screen.${screen}`)).toHaveCount(0);
}

test("the arena's league rewards and the tournament's leaderboard, rank rewards and defense log open over their lobbies", async ({ browserName }) => {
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
    await conn.login(anonId);
    try {
      const id = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
      await (await admin(url.origin, "rank-boards-e2e")).level(id, 30);
    } finally {
      conn.close();
    }
    await skipTutorialFirst(page); // guide steps the level unlocked
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // the arena lobby: WEEKLY REWARDS, then SEASON REWARDS
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.pvp);
    await ready(page, "pvp-modes");
    await tap(page, 0, `${MODE.content}/#0/${MODE.arena}`);
    await ready(page, "squad");
    await tap(page, 1, LOBBY.weekly); // the arena's trees: squad, lobby, …
    await ready(page, "pvp-rank-rewards");
    const weekly = (await page.evaluate(() => window.__arcanePvpRankRewards))!;
    expect(weekly.title).toMatch(/WEEKLY/);
    expect(weekly.rows.length).toBeGreaterThan(3);
    expect(weekly.rows.filter((r) => r.current)).toHaveLength(1);
    expect(weekly.rows[0]!.current).toBe(true); // a new account: the lowest league
    expect(weekly.rows[0]!.rewards.length).toBeGreaterThan(0);
    expect(weekly.payout).toMatch(/\d/);
    await expect(page.locator(".screen.squad")).toBeVisible(); // the lobby stays under the popup
    await snap(page, "arena_weekly");
    await close(page, "pvp-rank-rewards", RANK_REWARDS.close);
    await tap(page, 1, LOBBY.season);
    await ready(page, "pvp-rank-rewards");
    expect((await page.evaluate(() => window.__arcanePvpRankRewards))!.title).toMatch(/SEASON/);
    await snap(page, "arena_season");
    await close(page, "pvp-rank-rewards", RANK_REWARDS.close);

    // the tournament lobby: LEADERBOARD, REWARDS, DEFENSE LOG
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await scrollTo(page, HOME_KOTH.tile);
    await tap(page, 0, HOME_KOTH.tile);
    await ready(page, "koth");
    await tap(page, 0, KOTH.leaderboard);
    await ready(page, "koth-leaderboard");
    await expect.poll(() => page.evaluate(() => window.__arcaneKothLeaderboard?.loading ?? true), { timeout: 60_000 }).toBe(false);
    const board = (await page.evaluate(() => window.__arcaneKothLeaderboard))!;
    expect(board.failed).toBe(false);
    // every row of the server's board (the server's ladder: as many as the accounts it holds, up to its top), the
    // player's own among them
    await conn.login(anonId);
    const ownName = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.username;
    const held = await conn.call("leaderboard", create(PlayerLeaderboardRequestSchema, { type: PlayerLeaderboardType.KOTH_a52e }), PlayerLeaderboardResponseSchema).finally(() => conn.close());
    expect(board.rows.length).toBe(held.entries.filter((e) => e.player).length);
    expect(board.rows.length).toBeGreaterThanOrEqual(3);
    expect(board.rows.map((r) => r.name)).toContain(ownName);
    expect(board.rows.slice(0, 3).map((r) => r.rank)).toEqual(["1", "2", "3"]);
    expect(board.payout).toMatch(/\d/);
    await snap(page, "koth_leaderboard");
    await close(page, "koth-leaderboard", KOTH_BOARD.close);
    await tap(page, 0, KOTH.rewards);
    await ready(page, "koth-rank-rewards");
    const bands = (await page.evaluate(() => window.__arcaneKothRankRewards))!;
    expect(bands.rows[0]!.title).toMatch(/1$/);
    expect(bands.rows.at(-1)!.title).toMatch(/\+$/);
    expect(bands.rows.filter((r) => r.current)).toHaveLength(1);
    await snap(page, "koth_rewards");
    await close(page, "koth-rank-rewards", KOTH_REWARDS.close);
    await tap(page, 0, KOTH.defenseLog);
    await ready(page, "koth-defense-log");
    expect(await page.evaluate(() => window.__arcaneKothDefenseLog)).toEqual({ rows: [] });
    await snap(page, "koth_defense_log");
    await close(page, "koth-defense-log", DEFENSE_LOG.close);
    await ready(page, "koth");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
