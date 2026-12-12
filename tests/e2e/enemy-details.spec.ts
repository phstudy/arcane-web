import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect, reloadToForm } from "../support/connect";

// An enemy's mini details end to end, as a player uses them: a campaign node's details list its possible enemies;
// a press held on an enemy card shows the enemy's mini details (its card, its name; a minion has no role or categories) once the card's long-press
// time has passed, and they go when the press ends; a short tap on the card shows nothing. Steps are screenshotted to
// test-results/e2e/enemy-details/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server), the persistent Chromium profile
// with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/enemy-details";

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

const mini = (page: Page) => page.evaluate(() => window.__arcaneMiniUnit ?? null);

test("a held press on an enemy card shows its mini details until it ends", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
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
    const anonId = await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    conn.close();
    await reloadToForm(page);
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
    const node = [...map.tiles].reverse().find((t) => !t.locked)!;
    await tap(page, 1, `${VIEW.mapButtons}/#${Number(node.marker.split("-")[0]) - 1}`);
    await tap(page, 0, `${WORLD.content}/${node.marker}/#0/${TILE.button}`);
    await ready(page, "node-details");
    await expect.poll(() => page.evaluate(() => window.__arcaneNode?.enemies.length ?? 0)).toBeGreaterThan(0);
    const card = `${DETAILS.enemies}/Viewport/Content/#0`;
    await expect.poll(() => page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, card)).toBe(true);
    const at = (await page.evaluate((p) => window.__arcaneLocate!(0, p), card))!;

    // a short tap: nothing
    await page.mouse.click(at.x, at.y);
    expect(await mini(page)).toBeNull();
    await expect(page.locator(".screen.node-details")).toHaveCount(1);

    // a held press: the mini details while it lasts
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await expect.poll(() => mini(page), { timeout: 15_000 }).not.toBeNull();
    const shown = (await mini(page))!;
    expect(shown.name.length).toBeGreaterThan(0);
    expect(shown.categories, "a minion has no primary categories").toBe("");
    await snap(page, "mini_details");
    await page.mouse.up();
    await expect.poll(() => mini(page)).toBeNull();
    // the press that showed them is no tap: the details stay
    await expect(page.locator(".screen.node-details")).toHaveCount(1);
    await snap(page, "released");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
