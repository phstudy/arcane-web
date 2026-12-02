import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  StoreItemSize,
  StoreRequestSchema,
  StoreResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_VIP } from "../../src/screens/home-hud";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { LOADS, tapStill } from "../support/still-tap";

// Home's VIP button, as a player uses it: a new account raised to level 30 (VIP opens at 12) sees JOIN NOW on home;
// a tap opens the store on its VIP tab (the content set's constants.storeTabs.vipTab; arcane-server serves one, in the
// VIP layout, holding the VIP cards) and shows those cards. Steps are screenshotted to test-results/e2e/vip/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/vip";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: LOADS });
  if (await failed.count()) throw new Error(await failed.innerText());
}

test("home's VIP button opens the store on its VIP tab", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    let vipTab: { icon: string; cards: number } | undefined;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      await (await admin(url.origin, "vip-e2e")).level(me.id, 30);
      const store = await conn.call("store", create(StoreRequestSchema, {}), StoreResponseSchema);
      const tab = store.tabs.find((t) => t.itemSize === StoreItemSize.VIP_STORE_ITEM_SIZE);
      if (tab) vipTab = { icon: tab.icon, cards: tab.items.length };
    } finally {
      conn.close();
    }
    await page.reload();
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await page.screenshot({ path: `${SHOTS}/00_home.png` });

    // the server's store has the VIP tab, with the cards (a level-30 account may buy them)
    expect(vipTab?.cards).toBeGreaterThan(0);

    // JOIN NOW (no VIP yet), then the store on the VIP tab: the VIP layout, that tab selected, its cards listed
    await tapStill(page, 0, HOME_VIP.button);
    await ready(page, "store");
    await expect.poll(() => page.evaluate(() => window.__arcaneStore?.size)).toBe(StoreItemSize.VIP_STORE_ITEM_SIZE);
    await expect.poll(() => page.evaluate(() => { const s = window.__arcaneStore; return s ? s.tabs[s.tab] : null; })).toBe(vipTab!.icon);
    await expect.poll(() => page.evaluate(() => window.__arcaneStore?.items.length ?? 0)).toBe(vipTab!.cards);
    const items = await page.evaluate(() => window.__arcaneStore!.items);
    for (const it of items) expect(it.name, "every card shows its name").not.toBe("");
    await page.screenshot({ path: `${SHOTS}/01_store_vip_tab.png` });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
