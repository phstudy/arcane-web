import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { HOME_STORE, GROUP, itemsContent, TABS } from "../../src/screens/store-bindings";
import { SECONDARY_INFO } from "../../src/screens/store-secondary-info";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The store's Sorcery Surge page as a player uses it: a new account opens the store, taps the Sorcery Surge tab of the
// column: its page row, the first page's title and cards show; tapping the second page shows that page's title; the
// title button of a card opens its bundle description (the secondary info popup), and its OK closes it. Steps are
// screenshotted to test-results/e2e/store-groups/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on a running arcane-server (e.g. http://127.0.0.1:18590/play/);
// the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/store-groups";
/** the server's Sorcery Surge column tab */
const SURGE_ICON = "icons_store/store_tab_ff_sale";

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

const store = (page: Page) => page.evaluate(() => window.__arcaneStore ?? null);

test("the Sorcery Surge page: its pages, its cards, a card's bundle description", async ({ browserName }) => {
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
    await pressConnect(page);
    await ready(page, "home");

    await tap(page, 0, HOME_STORE);
    await ready(page, "store");
    const index = (await store(page))!.tabs.indexOf(SURGE_ICON);
    expect(index, "the Sorcery Surge tab").toBeGreaterThanOrEqual(0);
    await tap(page, 1, `${TABS.content}/#${index}`);
    await expect.poll(async () => (await store(page))?.group?.kind).toBe("surge");
    // the tab column scrolls the tab gone to towards its start (a tab below the first, as far as the column goes: not at
    // all when every tab fits)
    if (index > 0 && ((await store(page))?.columnRange ?? 0) > 0) await expect.poll(async () => (await store(page))?.column ?? 0).toBeGreaterThan(0);
    const first = (await store(page))!;
    expect(first.group!.pages.length).toBeGreaterThan(1);
    expect(first.group!.page).toBe(0);
    expect(first.group!.title).not.toBe("");
    expect(first.items.length).toBeGreaterThan(0);
    await snap(page, "surge_page_1");

    await tap(page, 0, `${GROUP.surge.pages}/Viewport/Content/#1`);
    await expect.poll(async () => (await store(page))?.group?.page).toBe(1);
    expect((await store(page))!.group!.title).not.toBe(first.group!.title);
    await snap(page, "surge_page_2");

    // the card's title button: its bundle description
    await tap(page, 0, `${itemsContent(GROUP.surge.list)}/#0/PackNameContainer`);
    await expect.poll(async () => (await store(page))?.secondary ?? "").not.toBe("");
    await snap(page, "secondary_info");
    await tap(page, -1, SECONDARY_INFO.button); // the popup: the topmost tree
    await expect.poll(async () => (await store(page))?.secondary).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
