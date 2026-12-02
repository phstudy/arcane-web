import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { HOME_KOTH } from "../../src/screens/home-koth";
import { KOTH, OPPONENT } from "../../src/screens/koth-bindings";
import { GM_KOTH_DEFENSE } from "../../src/screens/pvp-data";
import { defensePower } from "../../src/screens/koth-data";
import { abbreviated } from "../../src/ui/number-format";
import { MATCHMAKING } from "../../src/screens/pvp-data";
import { MODE, SELECT } from "../../src/screens/pvp-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { dragIntoView } from "../support/still-tap";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// The arena and the tournament end to end, as a player plays them, on a running arcane-server with its battle server:
// a new account (tutorial skipped over the protocol) taps BATTLE on the home screen, PVP MODES, the arena tile; in the
// arena (the lobby over the squad select) BATTLE opens the searching popup and CANCEL calls the search off; BATTLE
// again plays an arena battle on auto to its result (the server's season score shown), CONTINUE goes back to the
// arena. Then the tournament tile: SET YOUR DEFENSE saves the squad as the defense (the server holds it), an
// opponent's BATTLE opens the squad select with the opponent's row, the attack is played on auto to its result, and
// CONTINUE goes back to the lobby, which counts the battle. Steps are screenshotted to test-results/e2e/pvp/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on that server, started with a population to match against
// (tools/e2e-server.sh with ARCANE_POPULATION_SEED, e.g. 7: without one the search finds nobody); the persistent
// Chromium profile (ARCANE_E2E_PROFILE, default test-results-persistent/e2e-chromium) has the content set for that
// origin, or ARCANE_E2E_CONTENT_ZIP names the content zip to import first.

const SERVER = process.env.ARCANE_E2E_SERVER;
/** the server's admin password: with it the account's characters are raised so the battles are won (the victory views) */
const ADMIN = process.env.ARCANE_E2E_ADMIN_PASSWORD;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/pvp";
const BATTLE_TIMEOUT = 15 * 60_000;
const IMPORT_TIMEOUT = 60 * 60_000;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server + battle server)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

/** Drags the shown list until node `path` of tree 0 stands still on screen (dragIntoView). */
const scrollTo = (page: Page, path: string) => dragIntoView(page, 0, path, { at: { x: 640, y: 300 }, distance: 350 });

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

/** Plays the started battle on auto to its result; returns what the battle screen shows. */
async function playOnAuto(page: Page, snap: (name: string) => Promise<unknown>, name: string) {
  await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
  await expect.poll(() => page.evaluate(() => (window.__arcaneBattle?.models ?? 0) > 0 || window.__arcaneBattle?.phase === "failed"), { timeout: 120_000 }).toBe(true);
  expect(await page.evaluate(() => window.__arcaneBattle?.phase)).toBe("battle");
  // a battle against another player is covered by the VS view until it starts; taps wait for it to go
  await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.vs ?? null), { timeout: 30_000 }).toBeNull();
  await snap(`${name}_battle`);
  await turnAutoOn(page);
  await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.hud?.auto)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
  const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
  expect(battle.phase, battle.notice).toBe("result");
  return battle;
}


test("a new account plays an arena battle and a tournament attack to their results", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(2 * BATTLE_TIMEOUT + IMPORT_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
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
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      if (ADMIN) {
        // the player and every character raised far above the population's, so both battles are won
        const api = await admin(url.origin, "pvp-e2e");
        const me = await server();
        await api.level(me.id, 30);
        // through the admin units call (an import keeps the stored characters' levels: newer data wins field by field)
        const owned = me.unitInventory.map((u) => Number(u.definitionId));
        await api.post(`players/${me.id}/units`, { units: owned, rarity: 5, level: 30, gear_tier: 6 });
        const raised = (await server()).unitInventory;
        expect(raised.map((u) => [Number(u.level), Number(u.rarity), Number(u.gearTier)])).toEqual(owned.map(() => [30, 5, 6]));
      }
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await snap("home");

      // --- the arena ---
      await tap(page, 0, HOME_BATTLE);
      await ready(page, "battle-select");
      await snap("battle_modes");
      await tap(page, 0, SELECT.pvp);
      await ready(page, "pvp-modes");
      await snap("pvp_modes");
      await tap(page, 0, `${MODE.content}/#0/${MODE.arena}`);
      await ready(page, "squad");
      await expect.poll(() => page.evaluate(() => window.__arcanePvpLobby?.weekly)).toBe("0");
      await snap("arena_lobby");
      test.info().annotations.push({ type: "lobby", description: JSON.stringify(await page.evaluate(() => window.__arcanePvpLobby)) });

      // BATTLE, then CANCEL while the server searches: the search is called off, nothing opens. The game sends the
      // search as its popup opens; the server holds a search 2 s at least so the popup is up before it answers, but a
      // popup decoded for the first time can take longer than that. So the search waits here until the popup's CANCEL
      // is on screen (a player cannot tap it before), then goes, and CANCEL is tapped while the server holds it. The
      // search goes from the test runner and CANCEL from the page's own socket: a cancel that reaches the server before
      // the search it calls off does nothing (the search then finds a match), so CANCEL waits a moment after the
      // search went, well inside the server's 2 s hold.
      let send = () => {};
      let went = () => {};
      const sent = new Promise<void>((r) => (send = r));
      const searched = new Promise<void>((r) => (went = r));
      // the search goes to the server (the response comes back to the page when it answers)
      let answered: Promise<void> = Promise.resolve();
      await page.route("**/web/remote/pvp_find_match", (route) => {
        answered = (async () => {
          await sent;
          const answer = route.fetch();
          went();
          await route.fulfill({ response: await answer });
        })();
        return answered;
      });
      await tap(page, 0, SQUAD.battle);
      await expect.poll(() => page.evaluate((p) => window.__arcaneLocate?.(4, p)?.onScreen ?? false, MATCHMAKING.cancel), { timeout: 60_000 }).toBe(true);
      // the page draws frames again (nothing still loading holds its taps back), then the search goes and CANCEL is tapped
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const cancelAt = (await page.evaluate((p) => window.__arcaneLocate!(4, p), MATCHMAKING.cancel))!;
      send();
      await searched;
      await page.waitForTimeout(500);
      await page.mouse.click(cancelAt.x, cancelAt.y);
      await answered;
      await page.unroute("**/web/remote/pvp_find_match");
      await snap("matchmaking_cancel");
      await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? ""), { timeout: 30_000 }).toBe("Find match canceled!"); // the alert text
      await snap("cancelled");

      await tap(page, 0, SQUAD.battle);
      await expect.poll(() => page.evaluate(() => window.__arcaneLocate?.(4, "Overlay Canvas/Label")?.onScreen ?? false)).toBe(true);
      await snap("matchmaking");
      const arena = await playOnAuto(page, snap, "arena");
      await snap("arena_result");
      test.info().annotations.push({ type: "arena result", description: JSON.stringify(arena.result) });
      if (ADMIN) expect(arena.result!.won, "the raised squad wins the arena battle").toBe(true);
      const afterArena = await server();
      expect(arena.result!.score).toBe(String(afterArena.pvpScore?.currentSeasonScore ?? 0n));
      if (arena.result!.view === "rank") {
        await tapContinue(page);
        await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.result?.view)).toBe("result");
        await snap("arena_result_after_league");
      }
      await tapContinue(page);
      await ready(page, "squad");
      await expect.poll(() => page.evaluate(() => window.__arcanePvpLobby?.weekly)).toBe(String(afterArena.pvpScore?.currentSeasonScore ?? 0n));
      await snap("arena_lobby_after");

      // --- the tournament ---
      await tap(page, 3, "Overlay Canvas/Home Button"); // the arena's trees: squad, lobby, picker, header, popup
      await ready(page, "home");
      await scrollTo(page, HOME_KOTH.tile);
      await snap("home_koth_tile");
      await tap(page, 0, HOME_KOTH.tile);
      await ready(page, "koth");
      await expect.poll(() => page.evaluate(() => window.__arcaneKoth?.opponents.length ?? 0)).toBeGreaterThan(0);
      const lobby = (await page.evaluate(() => window.__arcaneKoth))!;
      test.info().annotations.push({ type: "koth lobby", description: JSON.stringify(lobby) });
      await snap("koth_lobby");

      await tap(page, 0, KOTH.setDefense);
      await ready(page, "squad");
      await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.battle)).toBe("SET");
      await snap("koth_set_defense");
      await tap(page, 0, SQUAD.setSquad);
      await ready(page, "koth");
      const defended = await server();
      expect(defended.squadSelections.some((s) => s.gameMode === GM_KOTH_DEFENSE && s.unitIds.length > 0)).toBe(true);
      // the lobby shows the power of the defense the server now holds (a new account may already have one)
      await expect.poll(() => page.evaluate(() => window.__arcaneKoth?.power)).toContain(abbreviated(defensePower(defended)));
      await snap("koth_defense_set");

      await tap(page, 0, `${KOTH.opponents[0]}/${OPPONENT.battle}`);
      await ready(page, "squad");
      await snap("koth_squad");
      await tap(page, 0, SQUAD.battle);
      const koth = await playOnAuto(page, snap, "koth");
      await snap("koth_result");
      test.info().annotations.push({ type: "koth result", description: JSON.stringify(koth.result) });
      if (ADMIN) {
        expect(koth.result!.won, "the raised squad wins the attack").toBe(true);
        expect((koth.result!.rows as { name: string | null }[]).some((r) => r.name)).toBe(true); // the ladder with the player's row
      }
      const afterKoth = await server();
      expect(koth.result!.rank).toBe(Number(afterKoth.kothRank));
      await tapContinue(page);
      await ready(page, "koth");
      await expect.poll(() => page.evaluate(() => window.__arcaneKoth?.attempts)).toBe("DAILY BATTLES COMPLETED: 1 / 5");
      await snap("koth_lobby_after");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
