import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { BattleExposed, TapRect } from "../../src/screens/battle";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { MODE, SELECT } from "../../src/screens/pvp-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { tapBattleControl } from "../support/battle-taps";

// How battles start and end per mode, end to end: a campaign battle starts with auto battle off at the lowest speed;
// the player turns auto battle on and the speed up and forfeits; the next campaign battle starts with both as left.
// An arena battle starts with auto battle off whatever was kept for it (the modes against another side never keep
// it), and its loss (a forfeit) plays the winners' victory, which a campaign loss does not. Steps are screenshotted to
// ARCANE_E2E_SHOTS (default test-results/e2e/battle-defaults).
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server + battle server, started with a
// population to match the arena battle against (tools/e2e-server.sh with ARCANE_POPULATION_SEED, e.g. 7: without one the
// arena search finds nobody on a new database and the battle never starts); the persistent
// Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/battle-defaults";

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

async function campaignBattle(page: Page): Promise<void> {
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
}

/** FORFEIT from the menu (asked first; a battle that holds it back is waited for), to the result */
async function forfeit(page: Page): Promise<BattleExposed> {
  await expect
    .poll(
      async () => {
        let b = await battle(page);
        if (b.phase !== "battle") return true;
        if (!b.menu) {
          // a tap the battle does not take yet is tried again
          await click(page, b.taps.menu!);
          return false;
        }
        if (!b.menu.forfeitPressable) return false;
        await click(page, b.taps.forfeit!);
        await expect.poll(async () => (await battle(page)).taps.question).toBeTruthy();
        await click(page, (await battle(page)).taps.question!.yes);
        return true;
      },
      { timeout: 240_000, intervals: [2_000], message: "FORFEIT pressed" },
    )
    .toBe(true);
  await expect.poll(async () => (await battle(page)).phase, { timeout: 120_000, intervals: [500] }).toMatch(/^(ending|result)$/);
  return battle(page);
}

test("battle defaults: auto battle and speed kept per mode, the arena's never-kept auto and its loss's victory", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(30 * 60_000);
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
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // a first campaign battle: auto battle off, the lowest speed
    await campaignBattle(page);
    let b = await battle(page);
    expect([b.auto, b.speed]).toEqual([false, 1]);
    // auto battle on, the speed up twice (the highest)
    await tapBattleControl(page, "auto");
    await expect.poll(async () => (await battle(page)).auto).toBe(true);
    await tapBattleControl(page, "speed");
    await expect.poll(async () => (await battle(page)).speed).toBe(1.5);
    await tapBattleControl(page, "speed");
    await expect.poll(async () => (await battle(page)).speed).toBe(2);
    await snap("campaign_auto_fast");
    b = await forfeit(page);
    // a campaign loss plays no victory
    expect(b.victory).toBeNull();
    await expect.poll(async () => (await battle(page)).phase, { timeout: 120_000 }).toBe("result");
    expect((await battle(page)).victory).toBeNull();
    await tapContinue(page);
    await ready(page, "campaign");
    await page.goto(url.href);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // the next campaign battle starts as the last one was left
    await campaignBattle(page);
    await expect.poll(async () => { const x = await battle(page); return [x.auto, x.speed]; }).toEqual([true, 2]);
    await snap("campaign_kept");
    await forfeit(page);
    await expect.poll(async () => (await battle(page)).phase, { timeout: 120_000 }).toBe("result");
    await tapContinue(page);
    await ready(page, "campaign");

    // an arena battle: auto battle off even with auto battle kept as on for it
    const player = await page.evaluate(() => Object.keys(localStorage).find((k) => k.startsWith("arcane.player."))!);
    await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) ?? "{}"), "autobattle-enabled-pvp": true })), player);
    await page.goto(url.href);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.pvp);
    await ready(page, "pvp-modes");
    await tap(page, 0, `${MODE.content}/#0/${MODE.arena}`);
    await ready(page, "squad");
    await tap(page, 0, SQUAD.battle);
    await expect.poll(async () => (await battle(page))?.phase, { timeout: 300_000 }).toBe("battle");
    await expect.poll(async () => (await battle(page)).wipe, { timeout: 120_000 }).toBe("gone");
    b = await battle(page);
    expect([b.auto, b.speed]).toEqual([false, 1]);
    await snap("arena_start");
    // its loss plays the winners' victory (their units celebrate under the victory cameras)
    b = await forfeit(page);
    await expect.poll(async () => (await battle(page)).victory, { timeout: 60_000 }).not.toBeNull();
    await snap("arena_loss_victory");
    test.info().annotations.push({ type: "arena loss victory", description: JSON.stringify((await battle(page)).victory) });
    // the victory cameras frame the living units (the winners among them), none of the dead
    b = await battle(page);
    test.info().annotations.push({ type: "victory framed / living", description: JSON.stringify([b.victoryFramed, b.living]) });
    expect(b.victoryFramed?.length).toBeGreaterThan(0);
    expect(b.victoryFramed!.every((id) => b.living.includes(id)), JSON.stringify([b.victoryFramed, b.living])).toBe(true);
    expect(b.victory!.every((id) => b.victoryFramed!.includes(id))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
