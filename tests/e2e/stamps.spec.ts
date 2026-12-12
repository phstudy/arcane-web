import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  StampStatuRequestSchema,
  StampStatusResponseSchema,
  StoreRequestSchema,
  StoreResponseSchema,
  StoreItemSize,
  type StoreItem,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { GEMS, HUD_BACK, HUD_GRID } from "../../src/screens/home-bindings";
import { HOME_STORE, itemsContent, SCROLL_OF, TABS, PACK } from "../../src/screens/store-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { packSummary } from "./pack";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The store's stamp card end to end, as a player uses it: an account with gems opens the store; the stamp panel shows
// folded under the header with the month's card (its slots, none stamped); its arrow unfolds it; its "i" opens the
// how-to popup, which turns to its next page by itself, and back with its left arrow (then no more by itself); a tap
// outside closes it. An item that earns stamps shows its stamp badge; bought with gems (CONFIRM, then the purchase),
// the pack opening's CONTINUE comes back to the store, where the panel plays the stamps: the server's card and the
// panel's slots hold the stamps the purchase put on it. A header item that goes to the store, tapped on the store,
// enters the store again in its place: back then goes home. Steps are screenshotted to test-results/e2e/stamps/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/stamps";
const PANEL = "Overlay Canvas/Stamp Root/Stamps";
const INFO = { left: "Overlay Canvas/root/Navigation Buttons/Left Button" } as const;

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
const stamped = (slots: readonly { stamp: number }[] | undefined) => (slots ?? []).filter((s) => s.stamp !== 0).length;

test("the stamp card: the panel unfolds, its how-to turns its pages, a purchase's stamps land on the card", async ({ browserName }) => {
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
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const id = (await server()).id;
      const api = await admin(url.origin, "stamps-e2e");
      await api.level(id, 30);
      // an item that earns stamps, priced in gems; the account gets the gems for it
      const tabs = (await conn.call("store", create(StoreRequestSchema, {}), StoreResponseSchema)).tabs;
      let pick: { tab: string; item: StoreItem } | null = null;
      // a tab listing its items plainly (the special offer pages lay out their cards otherwise)
      for (const t of tabs.filter((tb) => tb.itemSize >= StoreItemSize.THIN_STORE_ITEM_SIZE && tb.itemSize <= StoreItemSize.SQUARE_STORE_ITEM_SIZE)) {
        const it = t.items.find((i) => i.stampStoreBadgeAsset && !i.isFree && i.cost?.itemId === BigInt(GEMS) && i.cost.count > 0n);
        if (it) {
          pick = { tab: t.icon, item: it };
          break;
        }
      }
      expect(pick, "the store sells an item that earns stamps").not.toBeNull();
      await api.post(`players/${id}/items`, { item_id: GEMS, delta: Number(pick!.item.cost!.count) + 1000 });
      const before = (await conn.call("stamp_status", create(StampStatuRequestSchema, {}), StampStatusResponseSchema)).stampProgress!;
      // the server lists every slot of the card, 0 for one not stamped (the panel draws one slot per entry)
      expect(before.stampedSlots).toHaveLength(before.totalSlots);
      expect(before.stampedSlots.filter((t) => t !== 0)).toHaveLength(0);

      await skipTutorialFirst(page);
      await pressConnect(page);
      await ready(page, "home");
      await tap(page, 0, HOME_STORE);
      await ready(page, "store");
      // the panel: folded, the month's card, nothing stamped
      await expect.poll(async () => (await store(page))?.stamps?.slots.length ?? 0).toBe(before.totalSlots);
      // its sequence (nothing new to stamp) ends folded
      await expect.poll(async () => (await store(page))?.stamps?.open).toBe(false);
      expect(stamped((await store(page))!.stamps!.slots)).toBe(0);
      expect((await store(page))!.stamps!.progress).toMatch(/^0 \/ /);
      await snap(page, "panel");
      // the arrow hangs below the folded panel, whose mask takes the taps: its part inside the panel is tapped
      const arrow = (await page.evaluate((p) => [window.__arcaneLocate!(3, `${p}/Toggle Button`), window.__arcaneLocate!(3, "Overlay Canvas/Stamp Root")], PANEL)) as { x: number; y: number; h: number }[];
      await page.mouse.click(arrow[0]!.x, arrow[1]!.y + arrow[1]!.h / 2 - 6);
      // unfolded all the way (its parts stand still for the taps below)
      await expect.poll(async () => {
        const st = (await store(page))?.stamps;
        return st ? st.height === st.heights.max : false;
      }).toBe(true);
      await snap(page, "unfolded");

      // the how-to: page 1, then page 2 by itself; the left arrow goes back and stops it; a tap outside closes it
      await tap(page, 3, `${PANEL}/Info`);
      await ready(page, "stamps-info");
      const info = () => page.evaluate(() => window.__arcaneStampsInfo ?? null);
      expect((await info())!.pages).toBe(3);
      expect((await info())!.bottom).toContain("3X");
      await expect.poll(async () => (await info())?.page, { timeout: 15_000 }).toBe(1);
      await snap(page, "info");
      await tap(page, 0, INFO.left);
      await expect.poll(async () => (await info())?.page).toBe(0);
      await page.mouse.click(8, 360);
      await expect(page.locator(".screen.stamps-info")).toHaveCount(0);

      // the item earning stamps: its badge, then bought with gems; the stamps land when the store shows again
      const tab = (await store(page))!.tabs.indexOf(pick!.tab);
      expect(tab).toBeGreaterThanOrEqual(0);
      // the tab column dragged up until the tab shows
      const tabPath = `${TABS.content}/#${tab}`;
      for (let i = 0; i < 6 && !(await page.evaluate((p) => window.__arcaneLocate?.(1, p)?.onScreen ?? false, tabPath)); i++) {
        await page.mouse.move(1170, 560);
        await page.mouse.down();
        await page.mouse.move(1170, 300, { steps: 8 });
        await page.mouse.up();
      }
      await tap(page, 1, tabPath);
      await expect.poll(async () => (await store(page))?.tab).toBe(tab);
      const s = (await store(page))!;
      const index = s.items.findIndex((i) => /^[\d,]+$/.test(i.button) && BigInt(i.button.replace(/,/g, "")) === pick!.item.cost!.count);
      expect(index).toBeGreaterThanOrEqual(0);
      const widget = `${itemsContent(SCROLL_OF[s.size as keyof typeof SCROLL_OF]!)}/#${index}`;
      expect(s.items[index]!.stamp, "the item's stamp badge").toBe(`x${pick!.item.stampTokens}`);
      // the list turned until the item's price shows
      const cost = `${widget}/StoreBuyButtons/CostButton`;
      for (let i = 0; i < 20 && !(await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, cost)); i++) {
        await page.mouse.move(560, 500);
        await page.mouse.wheel(0, 200);
      }
      await snap(page, "badge");
      await tap(page, 0, cost);
      await expect.poll(async () => (await store(page))?.items[index]?.button).toBe("CONFIRM");
      await tap(page, 0, cost);
      await ready(page, "pack-opening");
      const after = (await conn.call("stamp_status", create(StampStatuRequestSchema, {}), StampStatusResponseSchema)).stampProgress!;
      const awarded = after.setId === before.setId ? after.stampedSlots.filter((t) => t !== 0).length : before.totalSlots;
      expect(awarded).toBeGreaterThan(0);
      expect((await packSummary(page)).length).toBeGreaterThan(0); // its cards dealt (SKIP ALL), the summary shown
      await tap(page, 0, PACK.continue);
      await ready(page, "store");
      await expect.poll(async () => stamped((await store(page))?.stamps?.slots), { timeout: 30_000 }).toBe(awarded);
      await snap(page, "stamped");
      // the sequence ends with the panel folded again
      await expect.poll(async () => (await store(page))?.stamps?.playing, { timeout: 30_000 }).toBe(false);
      await expect.poll(async () => (await store(page))?.stamps?.open).toBe(false); // its fold takes the slide time

      // a header item that goes to the store, tapped on the store: the store again in its place (back goes home)
      let again = false;
      for (let i = 0; i < 8 && !again; i++) {
        const path = `${HUD_GRID}/#${i}`;
        if (!(await page.evaluate((p) => window.__arcaneLocate?.(2, p)?.onScreen ?? false, path))) continue;
        await page.evaluate(() => delete window.__arcaneHeaderTap);
        await tap(page, 2, path);
        const kind = await expect
          .poll(() => page.evaluate(() => window.__arcaneHeaderTap ?? null), { timeout: 3_000 })
          .not.toBeNull()
          .then(() => page.evaluate(() => window.__arcaneHeaderTap!.kind), () => null);
        again = kind === "storeTab" || kind === "storeItem" || kind === "storeCost";
      }
      expect(again, "a header item goes to the store").toBe(true);
      await ready(page, "store");
      await expect(page.locator(".screen.store")).toHaveCount(1);
      await tap(page, 2, HUD_BACK);
      await ready(page, "home");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
