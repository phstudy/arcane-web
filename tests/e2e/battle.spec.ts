import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { HOME_BATTLE, HOME_COLLECTION, HUD_BACK, HUD_HOME } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { SELECT } from "../../src/screens/pvp-bindings";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";
import { pressConnect } from "../support/connect";

// A campaign battle end to end, as a player plays it: a new account on a running arcane-server with its battle server
// (both started by hand: the battle engine helper runs where the server does), the page at its /play/, then home →
// roster → back → campaigns → the first campaign → its first unplayed node → squad → BATTLE → auto battle → victory →
// the node's stars on the map, and again after going home and back. Every step is screenshotted to
// test-results/e2e/battle/ for a person to look at.
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. http://localhost:18580/play/; a secure
// context, so localhost through a tunnel). The persistent Chromium profile keeps the content set imported for that
// origin; when it is not imported yet, ARCANE_E2E_CONTENT_ZIP is imported first.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = "test-results/e2e/battle";
const IMPORT_TIMEOUT = 60 * 60_000;
const BATTLE_TIMEOUT = 15 * 60_000;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server + battle server)");

/** Taps node `path` of tree `tree` of the shown 2D screen where it is drawn (window.__arcaneLocate). */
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

test("a new account wins its first unplayed campaign node with auto battle, and the map keeps the node's stars", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + BATTLE_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });

  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const log: string[] = [];
  const page = await context.newPage();
  try {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => log.push(`${m.type()}: ${m.text()}`));
    page.on("websocket", (ws) => {
      const at = () => new Date().toISOString().slice(11, 23);
      log.push(`${at()} socket ${ws.url()}`);
      ws.on("framesent", (f) => log.push(`${at()} up ${typeof f.payload === "string" ? f.payload : `${f.payload.length} bytes`}`));
      ws.on("framereceived", (f) => log.push(`${at()} down ${typeof f.payload === "string" ? f.payload : `${f.payload.length} bytes`}`));
      ws.on("close", () => log.push(`${at()} socket closed`));
    });

    // a new account each run: forget the anonymous id (the imported set stays)
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await snap(page, "connect");
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await pressConnect(page);

    await ready(page, "home");
    await snap(page, "home");

    await tap(page, 0, HOME_COLLECTION);
    await ready(page, "roster");
    await expect.poll(() => page.evaluate(() => window.__arcaneRoster?.cards.length ?? 0)).toBeGreaterThan(0);
    await snap(page, "roster");
    await tap(page, 2, HUD_BACK);
    await ready(page, "home");

    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.adventure);
    await ready(page, "campaigns");
    await snap(page, "campaigns");
    const cards = await page.evaluate(() => window.__arcaneCampaigns!);
    const card = cards.findIndex((c) => !c.locked);
    expect(card, JSON.stringify(cards)).toBeGreaterThanOrEqual(0);
    await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${card}`);

    await ready(page, "campaign");
    const before = await page.evaluate(() => window.__arcaneCampaign!);
    const node = before.tiles.find((t) => !t.locked && t.stars === 0);
    expect(node, JSON.stringify(before.tiles)).toBeDefined();
    test.info().annotations.push({ type: "node", description: `${before.title} ${node!.name}` });
    await snap(page, "campaign_map");
    await tap(page, 1, `${VIEW.mapButtons}/#${Number(node!.marker.split("-")[0]) - 1}`); // the map opens where the player marker stands
    await tap(page, 0, `${WORLD.content}/${node!.marker}/#0/${TILE.button}`);

    await ready(page, "node-details");
    await snap(page, "node_details");
    await tap(page, 0, DETAILS.battle);

    await ready(page, "squad");
    await snap(page, "squad");
    await tap(page, 0, SQUAD.battle);

    // the battle: loading (views, arena, units, the battle server's bootstrap), then the player's first turn
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
    // the battle server's first frame: the units stand in the arena (or the battle failed)
    await expect.poll(() => page.evaluate(() => (window.__arcaneBattle?.models ?? 0) > 0 || window.__arcaneBattle?.phase === "failed"), { timeout: 120_000 }).toBe(true);
    expect(await page.evaluate(() => window.__arcaneBattle?.phase)).toBe("battle");
    const arena = await page.evaluate(() => window.__arcaneBattle!.arena);
    test.info().annotations.push({ type: "arena", description: String(arena) });
    await snap(page, "battle_start");
    await turnAutoOn(page);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.hud?.auto)).toBe(true);
    // the battle under way: a number flies (or it is already over)
    await expect
      .poll(() => page.evaluate(() => (window.__arcaneBattle?.hud?.flying.length ?? 0) > 0 || window.__arcaneBattle?.phase !== "battle"), { timeout: 120_000, intervals: [100] })
      .toBe(true);
    await snap(page, "battle_auto");
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
    const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
    await snap(page, "result");
    test.info().annotations.push({ type: "result", description: JSON.stringify(battle.result) });
    expect(battle.phase, battle.notice).toBe("result");
    expect(battle.result!.won).toBe(true);
    expect(battle.result!.stars).toBeGreaterThanOrEqual(1);
    const stars = battle.result!.stars;

    // CONTINUE: back to the campaign map, the node with the stars won
    await tapContinue(page);
    await ready(page, "campaign");
    const tileStars = () => page.evaluate((m) => window.__arcaneCampaign?.tiles.find((t) => t.marker === m)?.stars, node!.marker);
    await expect.poll(tileStars).toBe(stars);
    await snap(page, "campaign_map_after");

    // home, then the campaign again: the stars are the server's now
    await tap(page, 2, HUD_HOME);
    await ready(page, "home");
    await snap(page, "home_after");
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.adventure);
    await ready(page, "campaigns");
    await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${card}`);
    await ready(page, "campaign");
    await expect.poll(tileStars).toBe(stars);
    await snap(page, "campaign_map_again");
    expect(errors).toEqual([]);
  } finally {
    // what the page logged and the battle screen's last state, beside the screenshots
    const battle = await page.evaluate(() => window.__arcaneBattle).catch(() => undefined);
    writeFileSync(`${SHOTS}/page.log`, [...log, `battle: ${JSON.stringify(battle)}`].join("\n"));
    await context.close();
  }
});
