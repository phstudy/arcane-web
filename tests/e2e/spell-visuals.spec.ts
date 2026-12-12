import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { applyScenario } from "../../tools/web/scenario";
import { turnAutoOn } from "../support/battle-taps";
import { pressConnect } from "../support/connect";
import { ensureContent } from "../support/content";
import { skipTutorialFirst } from "./new-account";
import { startOwnServer } from "./own-server";
import { launchProfile } from "./profile";

// A spell's visuals in a battle, as a player sees them: a new account whose grand campaign squad carries the clock
// tower (the server's campaign-squad scenario) plays its first node with auto battle. The battle loads its effects by
// the ids the units and spells list, as the original does, so the spell's own visuals (the tower dropping in, its
// pumpkin form on the units it hits) play, and no visual the battle names is left unloaded. Steps are screenshotted
// to test-results/e2e/spell-visuals/.
//
// Opt-in: ARCANE_E2E_SERVER set (the end-to-end run); the spec starts its own single-player arcane-server with the
// scenario route on (tools/e2e-server.sh, ARCANE_DATA_DIR), serving the client built in dist/ and its content set.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = "test-results/e2e/spell-visuals";
/** the spec's own server (its battle server on the next port) */
const PORT = 18606;
const SPELL = "spell_clock_tower/";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the end-to-end run, with ARCANE_DATA_DIR for this spec's own server)");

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

test("a spell in the squad plays its own visuals in battle, and every visual the battle names is loaded", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(20 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const server = await startOwnServer(PORT, { ARCANE_PROFILE: "single", ARCANE_SCENARIO_ROUTE: "1" });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }).catch(async (e: unknown) => {
    await server.stop();
    throw e;
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(server.url);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    await applyScenario(url.origin, anonId, "campaign-squad:units=evil_queen,spells=clock_tower");
    await pressConnect(page);
    await ready(page, "home");

    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.adventure);
    await ready(page, "campaigns");
    const cards = await page.evaluate(() => window.__arcaneCampaigns!);
    await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${cards.findIndex((c) => !c.locked)}`);
    await ready(page, "campaign");
    const map = await page.evaluate(() => window.__arcaneCampaign!);
    const node = map.tiles.find((t) => !t.locked && t.stars === 0)!;
    await tap(page, 1, `${VIEW.mapButtons}/#${Number(node.marker.split("-")[0]) - 1}`);
    await tap(page, 0, `${WORLD.content}/${node.marker}/#0/${TILE.button}`);
    await ready(page, "node-details");
    await tap(page, 0, DETAILS.battle);
    await ready(page, "squad");
    await snap(page, "squad");
    await tap(page, 0, SQUAD.battle);

    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
    expect(await page.evaluate(() => window.__arcaneBattle?.phase)).toBe("battle");
    await turnAutoOn(page);
    // the spell cast: its visuals play (or the battle ends without it, which the check below names)
    await expect
      .poll(() => page.evaluate((spell) => (window.__arcaneBattle?.visuals?.played ?? []).some((v) => v.startsWith(spell)) || window.__arcaneBattle?.phase !== "battle", SPELL), {
        timeout: 10 * 60_000,
        intervals: [250],
      })
      .toBe(true);
    await snap(page, "spell_cast");
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 10 * 60_000, intervals: [2_000] }).toMatch(/^(result|failed)$/);
    const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
    await snap(page, "result");
    expect(battle.phase, battle.notice).toBe("result");
    const visuals = battle.visuals!;
    expect(visuals.played.filter((v) => v.startsWith(SPELL)), `the clock tower's visuals among ${JSON.stringify(visuals.played)}`).toEqual(
      expect.arrayContaining([`${SPELL}e_clock_tower_spawn`]),
    );
    expect(visuals.unloaded, "visuals the battle named but had not loaded").toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await server.stop();
  }
});
