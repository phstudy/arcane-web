import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import type { BattleExposed } from "../../src/screens/battle";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { AUTO_WIN, INSTANT } from "../../src/screens/instant-battle";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// The campaign beyond its first battle, as a player meets it: a new account (tutorial skipped over the protocol) taps a
// locked campaign and reads its entry requirements; opens the Grand Campaign and its info; on the first node AUTO-WIN
// first says what it needs. Then (the server's admin API raises the account to level 10 and its heroes) the node is
// won on auto, AUTO-WIN opens its popup, AUTO x1 runs once and the popup lists what it won; the server holds the
// energy spent. Steps are screenshotted to ARCANE_E2E_SHOTS (default test-results/e2e/campaign-more).
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on arcane-server + its battle server with the admin API on
// (ARCANE_ADMIN_PASSWORD, given here as ARCANE_E2E_ADMIN_PASSWORD); ARCANE_E2E_PROFILE a persistent Chromium profile
// with the content set imported (or ARCANE_E2E_CONTENT_ZIP to import).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/campaign-more";
const BATTLE_TIMEOUT = 10 * 60_000;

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


test("entry requirements, campaign info, AUTO-WIN: what it needs, then a run once with its rewards", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 20 * 60_000);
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
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // --- a locked campaign: its entry requirements ---
      const openCampaigns = async () => {
        await tap(page, 0, HOME_BATTLE);
        await ready(page, "battle-select");
        await tap(page, 0, SELECT.adventure);
        await ready(page, "campaigns");
      };
      await openCampaigns();
      const cards = await page.evaluate(() => window.__arcaneCampaigns!);
      const locked = cards.findIndex((c) => c.locked);
      expect(locked, JSON.stringify(cards)).toBeGreaterThanOrEqual(0);
      await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${locked}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneCampaignPopup?.kind)).toBe("requirements");
      const req = await page.evaluate(() => window.__arcaneCampaignPopup);
      test.info().annotations.push({ type: "entry requirements", description: JSON.stringify(req) });
      expect((req as { text: string }).text).toMatch(/•/);
      await snap("entry_requirements");
      await page.mouse.click(640, 650);
      await expect.poll(() => page.evaluate(() => window.__arcaneCampaignPopup ?? null)).toBeNull();

      // --- the Grand Campaign's info ---
      await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${cards.findIndex((c) => !c.locked)}`);
      await ready(page, "campaign");
      await tap(page, 1, VIEW.info);
      await expect.poll(() => page.evaluate(() => window.__arcaneCampaignPopup?.kind)).toBe("info");
      const info = (await page.evaluate(() => window.__arcaneCampaignPopup)) as { title: string; text: string };
      test.info().annotations.push({ type: "campaign info", description: JSON.stringify(info) });
      expect(info.title).toMatch(/INFO$/);
      expect(info.text.length).toBeGreaterThan(20);
      await snap("campaign_info");
      await page.mouse.click(640, 700);
      await expect.poll(() => page.evaluate(() => window.__arcaneCampaignPopup ?? null)).toBeNull();

      // --- the first node: AUTO-WIN says what it needs ---
      const map = await page.evaluate(() => window.__arcaneCampaign!);
      // the furthest open node (the map opens on its stage)
      const node = [...map.tiles].reverse().find((t) => !t.locked)!;
      test.info().annotations.push({ type: "node", description: JSON.stringify(node) });
      const openNode = async () => {
        await tap(page, 1, `${VIEW.mapButtons}/#${Number(node.marker.split("-")[0]) - 1}`); // the map opens where the player marker stands
        await tap(page, 0, `${WORLD.content}/${node.marker}/#0/${TILE.button}`);
        await ready(page, "node-details");
      };
      await openNode();
      await expect.poll(() => page.evaluate(() => window.__arcaneNode?.autoWin?.usable)).toBe(false);
      // greyed, it says what auto-win needs in the refusal alert (refusal.ts)
      await page.evaluate(() => delete window.__arcaneRefusal);
      await tap(page, 0, AUTO_WIN.button);
      await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? "")).not.toBe("");
      test.info().annotations.push({ type: "auto-win before", description: await page.evaluate(() => window.__arcaneRefusal ?? "") });
      await snap("auto_win_needs");

      // --- level 10 and strong heroes (admin), the node won on auto ---
      const me = await server();
      const api = await admin(url.origin, "campaign-e2e");
      await api.post(`players/${me.id}/level`, { level: 10 });
      await api.post(`players/${me.id}/units`, { units: me.unitInventory.map((u) => Number(u.definitionId)).slice(0, 50), rarity: 3, level: 35, gear_tier: 3 });
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await openCampaigns();
      await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${cards.findIndex((c) => !c.locked)}`);
      await ready(page, "campaign");
      await openNode();
      await tap(page, 0, DETAILS.battle);
      await ready(page, "squad");
      await tap(page, 0, SQUAD.battle);
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneBattle as BattleExposed | undefined))?.phase, { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
      await expect.poll(async () => ((await page.evaluate(() => window.__arcaneBattle!.models)) ?? 0) > 0, { timeout: 120_000 }).toBe(true);
      await turnAutoOn(page);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
      const won = await page.evaluate(() => window.__arcaneBattle!);
      test.info().annotations.push({ type: "battle", description: JSON.stringify(won.result) });
      expect(won.result?.won).toBe(true);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.wipe), { timeout: 30_000 }).toBe("gone");
      await tapContinue(page);
      await ready(page, "campaign");
      // the new stars are drawn one after another (the map's star reveal): read them once they are all shown
      const tileStars = () => page.evaluate((m) => window.__arcaneCampaign?.tiles.find((t) => t.marker === m)?.stars, node.marker);
      await expect.poll(tileStars, { timeout: 30_000 }).toBe(3);
      test.info().annotations.push({ type: "stars", description: String(await tileStars()) });

      // --- AUTO-WIN: the popup, AUTO x1 once, its rewards; the server spent the energy ---
      await openNode();
      await expect.poll(() => page.evaluate(() => window.__arcaneNode?.autoWin?.usable)).toBe(true);
      await snap("node_three_stars");
      await tap(page, 0, AUTO_WIN.button);
      await expect.poll(() => page.evaluate(() => window.__arcaneInstant?.buttons.length ?? 0)).toBe(3);
      const before = await page.evaluate(() => window.__arcaneInstant!);
      test.info().annotations.push({ type: "auto-win popup", description: JSON.stringify(before) });
      expect(before.prompt).toBe(true);
      expect(before.buttons[0]!.label).toBe("AUTO x1");
      await snap("auto_win_popup");
      const { cost, itemId } = (await page.evaluate(() => window.__arcaneNode!.autoWin))!;
      const heldOf = async () => (await server()).itemInventory.filter((i) => Number(i.id) === itemId).reduce((n, i) => n + i.count, 0n);
      const energyBefore = await heldOf();
      // tapped twice quickly: one run goes out
      await tap(page, 2, INSTANT.buttons[0]);
      await tap(page, 2, INSTANT.buttons[0]);
      await expect.poll(() => page.evaluate(() => (window.__arcaneInstant?.rewards.length ?? 0) > 0 && !window.__arcaneInstant?.busy), { timeout: 60_000 }).toBe(true);
      const after = await page.evaluate(() => window.__arcaneInstant!);
      test.info().annotations.push({ type: "auto-win run", description: JSON.stringify(after) });
      expect(after.prompt).toBe(false);
      const energyAfter = await heldOf();
      test.info().annotations.push({ type: "energy", description: `${energyBefore} -> ${energyAfter} (one run costs ${cost})` });
      // one run, not two (a regeneration tick in between adds at most one)
      expect(Number(energyBefore - energyAfter)).toBeGreaterThanOrEqual(Number(cost) - 1);
      expect(Number(energyBefore - energyAfter)).toBeLessThanOrEqual(Number(cost));
      await snap("auto_win_rewards");
      await tap(page, 2, INSTANT.close);
      await expect.poll(() => page.evaluate(() => window.__arcaneInstant ?? null)).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
