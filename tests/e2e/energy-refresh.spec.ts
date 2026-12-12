import { mkdirSync } from "node:fs";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { AD_REWARD } from "../../src/screens/ad-reward-popup";
import { ITEM_DETAILS } from "../../src/screens/item-details";
import { ENERGY_REFRESH } from "../../src/screens/energy-refresh";
import { HOME_BATTLE, HUD_GRID, HUD_HOME } from "../../src/screens/home-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The energy refresh popup, as a player meets it: on the campaign selector the player taps an energy in the header;
// its popup names the energy, the time to its next generation, the refill's price, and the video buttons. PURCHASE
// buys a refill for gems (the server's count of the energy goes up by the grant, the popup closes); opened again,
// BONUS claims the free bonus energy and the video reward popup lists it (a listed item opens its details); CONTINUE closes that, the close button the
// popup. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER (arcane-server's /play/ address with its admin API on: ARCANE_E2E_ADMIN_PASSWORD), and
// ARCANE_E2E_PROFILE / ARCANE_E2E_CONTENT_ZIP as the other end-to-end tests.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/energy-refresh";
const GEMS = 31;
const GOLD = 13;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  let at: { x: number; y: number } | null = null;
  await expect
    .poll(async () => {
      const l = await page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p) ?? null, [tree, path] as const);
      at = l?.onScreen ? l : null;
      return at !== null;
    }, { message: `${tree}:${path} on screen` })
    .toBe(true);
  await page.mouse.click(at!.x, at!.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

test("an energy in the header: its refresh popup, a refill bought, the bonus energy claimed", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(30 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);

    // --- the account: level 30 with every feature open, gems for a refill ---
    const anonId = await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const id = (await server()).id;
    const a = await admin(url.origin, "energy-refresh-e2e");
    await a.upload("import", toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: create(PlayerSchema, { id, level: 30n, unlockedFeatures: Array.from({ length: 67 }, (_, i) => BigInt(i + 1)) }) })), { player_id: id });
    await a.post(`players/${id}/items`, { item_id: GEMS, delta: 5000 });
    conn.close();
    await skipTutorialFirst(page); // the guide steps the opened features brought

    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.adventure);
    await ready(page, "campaigns");

    // --- the header's first item is an energy of the listed campaigns: its popup ---
    await tap(page, 1, `${HUD_GRID}/#0`);
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh ?? null)).not.toBeNull();
    const popup = (await page.evaluate(() => window.__arcaneEnergyRefresh))!;
    test.info().annotations.push({ type: "popup", description: JSON.stringify(popup) });
    expect(popup.name).not.toBe("");
    expect(popup.purchase).toMatch(/\d/);
    await snap("energy_popup");

    // --- PURCHASE: a refill for gems, the popup closes, the energy grows on the server ---
    await conn.login(anonId);
    const before = await server();
    await tap(page, 2, ENERGY_REFRESH.purchase);
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh ?? null)).toBeNull();
    const after = await server();
    const gems = (p: typeof before) => p.itemInventory.find((i) => Number(i.id) === GEMS)?.count ?? 0n;
    expect(gems(after)).toBeLessThan(gems(before));
    expect(after.energyTrackers.some((t) => t.dailyRefreshesPurchased === 1n)).toBe(true);
    await snap("refill_bought");

    // --- opened again: BONUS claims the bonus energy, listed in the video reward popup ---
    await tap(page, 1, `${HUD_GRID}/#0`);
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh?.bonus ?? null)).toBe("on");
    await tap(page, 2, ENERGY_REFRESH.bonus);
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh?.reward?.items?.length ?? 0)).toBeGreaterThan(0);
    await snap("bonus_reward");
    expect((await server()).energyTrackers.some((t) => t.dailyAdRewardCount === 1n)).toBe(true);
    conn.close();
    // a listed reward opens its item's details over the popups; its close button goes back to the reward
    await tap(page, 3, `${AD_REWARD.list}/Viewport/Content/#0`);
    await expect.poll(() => page.evaluate(() => window.__arcaneHeaderDetails ?? null)).not.toBeNull();
    await snap("bonus_reward_details");
    await tap(page, 4, ITEM_DETAILS.close);
    await expect.poll(() => page.evaluate(() => window.__arcaneHeaderDetails ?? null)).toBeNull();
    await tap(page, 3, AD_REWARD.continue);
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh?.reward ?? null)).toBeNull();
    await tap(page, 2, ENERGY_REFRESH.close);
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh ?? null)).toBeNull();
    await snap("closed");

    // --- every screen's header opens its energies: home's header, an energy among its items ---
    await tap(page, 1, HUD_HOME);
    await ready(page, "home");
    let opened = false;
    for (let i = 0; i < 8 && !opened; i++) {
      const path = `${HUD_GRID}/#${i}`;
      if (!(await page.evaluate((p) => window.__arcaneLocate?.(1, p)?.onScreen ?? false, path))) continue;
      await page.evaluate(() => delete window.__arcaneHeaderTap);
      await tap(page, 1, path);
      // what the tap went to: an energy opens its popup (its first open loads its view and icons), anything else moves on
      await expect.poll(() => page.evaluate(() => window.__arcaneHeaderTap ?? null)).not.toBeNull();
      if ((await page.evaluate(() => window.__arcaneHeaderTap!.kind)) !== "energy") break;
      await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh ?? null), { timeout: 60_000 }).not.toBeNull();
      opened = true;
    }
    expect(opened, "an energy in home's header opens its refresh popup").toBe(true);
    await snap("home_energy_popup");
    await tap(page, 3, ENERGY_REFRESH.close); // home's trees: the home view, the header, the chat preview, then the popup
    await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh ?? null)).toBeNull();

    // --- the header's other items go where the game's header sends them: gems to the store's gem tab, gold to the
    // store's gold offer, an item with a deep link to its details ---
    const went: { item: number; kind: string }[] = [];
    for (let i = 0; i < 8; i++) {
      const path = `${HUD_GRID}/#${i}`;
      if (!(await page.evaluate((p) => window.__arcaneLocate?.(1, p)?.onScreen ?? false, path))) continue;
      await page.evaluate(() => delete window.__arcaneHeaderTap);
      await tap(page, 1, path);
      const tapped = await expect
        .poll(() => page.evaluate(() => window.__arcaneHeaderTap ?? null), { timeout: 3_000 })
        .not.toBeNull()
        .then(() => page.evaluate(() => window.__arcaneHeaderTap!), () => null);
      if (!tapped) continue;
      went.push(tapped);
      if (tapped.kind === "energy") {
        await tap(page, 3, ENERGY_REFRESH.close); // on home: the popup after the home view, the header and the chat preview
        await expect.poll(() => page.evaluate(() => window.__arcaneEnergyRefresh ?? null)).toBeNull();
      } else if (tapped.kind === "details") {
        await expect.poll(() => page.evaluate(() => window.__arcaneHeaderDetails ?? null)).not.toBeNull();
        await snap(`home_header_details_${i}`);
        await page.mouse.click(5, 5); // the scrim closes it
        await expect.poll(() => page.evaluate(() => window.__arcaneHeaderDetails ?? null)).toBeNull();
      } else {
        await ready(page, "store");
        await snap(`home_header_store_${i}`);
        await tap(page, 2, HUD_HOME);
        await ready(page, "home");
      }
    }
    test.info().annotations.push({ type: "header taps", description: JSON.stringify(went) });
    expect(went.find((w) => w.item === GEMS)?.kind, "gems go to the store's gem tab").toBe("storeTab");
    expect(went.find((w) => w.item === GOLD)?.kind, "gold goes to the store's gold offer").toBe("storeItem");
  } finally {
    await context.close();
  }
});
