import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { BattleExposed, TapRect } from "../../src/screens/battle";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The battle's world view end to end, as a player meets it in a campaign battle: on the player's turn the target
// reticle lies on the targeted enemy's spawn point (the first valid enemy), at that enemy's reticle scale; a tap on
// another enemy moves it there; while the other side plays it is gone. Steps are screenshotted to ARCANE_E2E_SHOTS
// (default test-results/e2e/battle-world).
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server + battle server; the persistent
// Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/battle-world";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server + battle server)");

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

const battle = (page: Page) => page.evaluate(() => window.__arcaneBattle as BattleExposed);
const click = (page: Page, r: TapRect | { x: number; y: number }) => page.mouse.click("w" in r ? r.x + r.w / 2 : r.x, "h" in r ? r.y + r.h / 2 : r.y);

test("the target reticle: on the target's spawn point on the player's turn, moved by a tap, gone on the other side's turn", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(20 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 576 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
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
    await tap(page, 0, SQUAD.battle);
    await expect.poll(async () => (await battle(page))?.phase, { timeout: 300_000 }).toBe("battle");
    await expect.poll(async () => (await battle(page)).wipe, { timeout: 120_000 }).toBe("gone");

    // a campaign battle starts with auto battle off: the reticle waits for the player's turn
    await expect.poll(async () => (await battle(page)).handShown, { timeout: 120_000, intervals: [200] }).toBe(true);
    await expect.poll(async () => (await battle(page)).world?.reticle, { timeout: 10_000 }).toBe(true);
    let b = await battle(page);
    const first = b.target!;
    expect(first).not.toBeNull();
    expect(b.world!.mode).toBe(0);
    expect(b.world!.scale).toBeGreaterThan(0);
    // on the target's spawn point: under where it stands at its turn's start, on the ground
    const at = b.scene[first]!.at;
    expect(Math.hypot(b.world!.at[0] - at[0], b.world!.at[2] - at[2])).toBeLessThan(1.5);
    await snap("reticle_on_first_enemy");

    // a tap on another enemy moves the reticle there
    const other = Object.entries(b.taps.units).find(([id, u]) => u.enemy && Number(id) !== first);
    if (other) {
      await click(page, other[1]);
      await expect.poll(async () => (await battle(page)).target).toBe(Number(other[0]));
      b = await battle(page);
      expect(b.world!.reticle).toBe(true);
      const o = b.scene[Number(other[0])]!.at;
      expect(Math.hypot(b.world!.at[0] - o[0], b.world!.at[2] - o[2])).toBeLessThan(1.5);
      await snap("reticle_moved");
    } else test.info().annotations.push({ type: "reticle", description: "one enemy only: no other target to tap" });

    // the player plays a card: the turn passes, and while the other side plays the reticle is gone
    await click(page, b.taps.cards[0]!);
    await expect.poll(async () => (await battle(page)).handShown, { timeout: 60_000, intervals: [100] }).toBe(false);
    await expect.poll(async () => { const x = await battle(page); return x.phase !== "battle" || (!x.handShown && x.world?.reticle === false); }, { timeout: 60_000, intervals: [100] }).toBe(true);
    await snap("reticle_gone_other_turn");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
