import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { BUY, EXCHANGE } from "../../src/screens/exchange-bindings";
import { GEMS, GOLD } from "../../src/screens/home-bindings";
import { HOME_EXCHANGE } from "../../src/screens/store-bindings";
import { DIALOG_COST } from "../../src/screens/confirm-dialog";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The exchanges end to end, as a player uses them: a new account raised to level 30 (the exchanges open at 12) taps
// home's EXCHANGE: the store opens on its exchange tab, on the first exchange (its name in the header, its offers with
// their prices and YOU OWN). A locked exchange's tab says what opens it and stays unselected. On the daily exchange an
// offer the account can afford opens the buy popup (what it gives, what the player owns, its price); BUY buys it once
// (the server's gold drops by the price, the card shows it sold). REFRESH with fewer gems than its price shows the
// gems' shortfall and asks nothing; with them it asks first with its price, then rolls new offers for 50 gems. Steps are
// screenshotted to test-results/e2e/exchange/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/exchange";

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

const count = (p: Player, id: number) => p.itemInventory.filter((i) => i.id === BigInt(id)).reduce((n, i) => n + i.count, 0n);
const exchange = (page: Page) => page.evaluate(() => window.__arcaneStore?.exchange ?? null);
const num = (s: string) => BigInt(s.replace(/,/g, ""));

test("home's EXCHANGE opens the exchanges; an offer is bought once from its popup; REFRESH checks its price, asks, then rolls new offers", async ({ browserName }) => {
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
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const api = await admin(url.origin, "exchange-e2e");
      const playerId = (await server()).id;
      await api.level(playerId, 30);
      // fewer gems than REFRESH costs (50), set while the page is away (an online account's counts are the client's)
      await api.post(`players/${playerId}/items`, { item_id: GEMS, delta: Number(10n - count(await server(), GEMS)) });
      const toExchange = async () => {
        await page.goto(url.href);
        await skipTutorialFirst(page);
        await page.getByRole("button", { name: "Connect" }).click();
        await ready(page, "home");
        await tap(page, 0, HOME_EXCHANGE);
        await ready(page, "store");
        await expect.poll(async () => (await exchange(page))?.exchange.offers.length ?? 0).toBeGreaterThan(0);
      };

      // home's EXCHANGE: the store on its exchange tab, the first exchange
      await toExchange();
      const first = (await exchange(page))!.exchange;
      expect(first.tabs.filter((t) => t.shown).length).toBeGreaterThan(1);
      expect(first.tabs[0]!.selected).toBe(true);
      expect(first.offers.every((o) => o.cost !== "" || o.purchased)).toBe(true);
      expect(first.reset).not.toBe("");
      await snap(page, "exchange");

      // a locked exchange: its tab says what opens it and stays unselected
      const locked = first.tabs.findIndex((t) => t.shown && t.locked);
      if (locked >= 0) {
        await tap(page, 0, `${EXCHANGE.tabs}/#${locked}`);
        await expect.poll(async () => (await exchange(page))?.alert ?? null).not.toBe(null);
        expect((await exchange(page))!.exchange.tabs[0]!.selected).toBe(true);
      }

      // the daily exchange (sold for gold): an affordable offer bought from its popup, once
      await tap(page, 0, `${EXCHANGE.tabs}/#1`);
      await expect.poll(async () => (await exchange(page))?.exchange.tabs[1]?.selected).toBe(true);
      const gold = count(await server(), GOLD);
      const daily = (await exchange(page))!.exchange;
      const pick = daily.offers.findIndex((o) => !o.purchased && !o.locked && o.cost !== "" && num(o.cost) <= gold && o.count !== "");
      expect(pick, JSON.stringify(daily.offers)).toBeGreaterThanOrEqual(0);
      const price = num(daily.offers[pick]!.cost);
      await tap(page, 0, `${EXCHANGE.content}/#${pick}`);
      await expect.poll(async () => (await exchange(page))?.buy ?? null).not.toBe(null);
      const popup = (await exchange(page))!.buy!;
      expect([popup.count, popup.cost]).toEqual([daily.offers[pick]!.count, daily.offers[pick]!.cost]);
      expect(popup.owned).not.toBe("");
      await snap(page, "buy_popup");
      await tap(page, -1, BUY.buy);
      await expect.poll(async () => (await exchange(page))?.exchange.offers[pick]?.purchased).toBe(true);
      expect((await exchange(page))!.buy).toBe(null);
      expect(count(await server(), GOLD)).toBe(gold - price);
      await snap(page, "bought");
      // a sold card does nothing
      await tap(page, 0, `${EXCHANGE.content}/#${pick}`);
      expect((await exchange(page))!.buy).toBe(null);

      // REFRESH short of its gems: the cost check shows the gems' shortfall; no question, nothing sent
      await tap(page, 0, EXCHANGE.refresh);
      await expect.poll(() => page.evaluate(() => window.__arcaneCostCheck?.().dialog ?? null)).toMatch(/not enough/i);
      await snap(page, "refresh_short_of_gems");
      expect((await exchange(page))!.dialog).toBe(null);
      expect(count(await server(), GEMS)).toBe(10n);

      // with the gems: REFRESH asks with its price; then new offers (none sold) for the gems
      await api.post(`players/${playerId}/items`, { item_id: GEMS, delta: 1000 });
      await toExchange();
      await tap(page, 0, `${EXCHANGE.tabs}/#1`);
      await expect.poll(async () => (await exchange(page))?.exchange.tabs[1]?.selected).toBe(true);
      const gems = count(await server(), GEMS);
      await tap(page, 0, EXCHANGE.refresh);
      await expect.poll(async () => (await exchange(page))?.dialog?.cost ?? null).toBe("50");
      await snap(page, "refresh_confirm");
      expect(count(await server(), GEMS)).toBe(gems);
      await tap(page, -1, DIALOG_COST.button);
      await expect.poll(async () => (await exchange(page))?.exchange.offers.every((o) => !o.purchased)).toBe(true);
      expect(count(await server(), GEMS)).toBe(gems - 50n);
      await snap(page, "refreshed");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
