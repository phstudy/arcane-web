import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  InboxMessagesRequestSchema,
  InboxMessagesResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { STORE_DETAILS } from "../../src/screens/store-details";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { GEMS } from "../../src/screens/home-bindings";
import { HOME_STORE, itemsContent, PACK, SCROLL_OF, TABS } from "../../src/screens/store-bindings";
import { skipTutorialFirst } from "./new-account";
import { FRIEND_GIFT, GIFT_ROW } from "../../src/screens/friend-gift";
import { FRIENDS, ROW } from "../../src/screens/friends-bindings";
import { launchProfile } from "./profile";
import { admin } from "./admin";
import { packSummary } from "./pack";
import { ensureContent } from "../support/content";
import { tapStill } from "../support/still-tap";

// The store end to end, as a player uses it: a new account on a running arcane-server opens the store from the home
// screen, takes a free gem pack on the gems tab (FREE tapped twice: one purchase; the pack opening lists the gems;
// CONTINUE back), then buys a gem-priced chest on the resources tab (the price asks for CONFIRM, the second tap buys);
// the server's gems follow each purchase, and the free pack is not FREE again. Steps are
// screenshotted to test-results/e2e/store/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. http://127.0.0.1:18590/play/); the
// persistent Chromium profile (ARCANE_E2E_PROFILE, default test-results-persistent/e2e-chromium) has the content set
// imported for that origin. The account skips the tutorial over the protocol (its tutorial pack is not part of this).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/store";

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

const gems = (p: Player) => p.itemInventory.filter((i) => i.id === BigInt(GEMS)).reduce((n, i) => n + i.count, 0n);
const store = (page: Page) => page.evaluate(() => window.__arcaneStore ?? null);

async function openTab(page: Page, icon: string): Promise<void> {
  const index = (await store(page))!.tabs.indexOf(icon);
  expect(index, `tab ${icon}`).toBeGreaterThanOrEqual(0);
  await tap(page, 1, `${TABS.content}/#${index}`);
  await expect.poll(async () => (await store(page))?.tab).toBe(index);
}

test("a free gem pack and a gem-priced chest are bought once each; the pack opening shows what came", async ({ browserName }) => {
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
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const start = gems(await server());

      await tap(page, 0, HOME_STORE);
      await ready(page, "store"); // ready: its first tab's items are drawn
      expect((await store(page))!.items.length).toBeGreaterThan(0);
      await snap(page, "store");
      await openTab(page, "icons_store/store_tab_hc");
      const gemsTab = (await store(page))!.tab;
      await snap(page, "gems_tab");

      // the first FREE gem pack: tapped twice, bought once
      const free = (await store(page))!.items.findIndex((i) => i.button === "FREE");
      expect(free).toBeGreaterThanOrEqual(0);
      const boughtName = (await store(page))!.items[free]!.name;
      const scroll = SCROLL_OF[(await store(page))!.size as keyof typeof SCROLL_OF]!;
      const freeButton = `${itemsContent(scroll)}/#${free}/StoreBuyButtons/Get button`;
      // FREE tapped twice in a row: the second tap lands while the purchase is out and changes nothing
      const at = (await page.evaluate((p) => window.__arcaneLocate!(0, p), freeButton))!;
      await tap(page, 0, freeButton);
      await page.mouse.click(at.x, at.y);
      await ready(page, "pack-opening");
      expect((await packSummary(page)).length).toBeGreaterThan(0);
      await snap(page, "free_pack_opened");
      const pack = (await page.evaluate(() => window.__arcanePack!.granted))!;
      const gotGems = pack.filter((g) => g.startsWith("icons_inventory_currency/premium ")).reduce((n, g) => n + BigInt(g.split(" ")[1]!), 0n);
      const afterFree = gems(await server());
      expect(gotGems).toBeGreaterThan(0n);
      expect(afterFree - start).toBe(gotGems); // bought once

      await tap(page, 0, PACK.continue);
      await ready(page, "store");
      expect((await store(page))!.tab).toBe(gemsTab); // back on the item bought
      // the pack is sold once (a first-time bonus leaves the store) or once a day (OUT OF STOCK until then)
      await expect
        .poll(async () => {
          const again = (await store(page))?.items.find((i) => i.name === boughtName);
          return !again || again.limit === "OUT OF STOCK";
        })
        .toBe(true);
      await snap(page, "free_pack_used");

      // a gem-priced chest: CONFIRM first, the second tap buys
      await openTab(page, "icons_store/store_tab_tokens");
      const s = (await store(page))!;
      const priced = s.items.findIndex((i) => /^[\d,]+$/.test(i.button));
      expect(priced).toBeGreaterThanOrEqual(0);
      const price = BigInt(s.items[priced]!.button.replace(/,/g, ""));
      const costButton = `${itemsContent(SCROLL_OF[s.size as keyof typeof SCROLL_OF]!)}/#${priced}/StoreBuyButtons/CostButton`;
      await tap(page, 0, costButton);
      await expect.poll(async () => (await store(page))?.items[priced]?.button).toBe("CONFIRM");
      await snap(page, "confirm");
      expect(gems(await server())).toBe(afterFree);
      await tap(page, 0, costButton);
      await ready(page, "pack-opening");
      expect((await packSummary(page)).length).toBeGreaterThan(0);
      await snap(page, "chest_opened");
      const afterChest = gems(await server());
      expect(afterChest).toBeLessThan(afterFree); // paid (the chest may grant a few gems back, never its price)
      expect(afterChest).toBeGreaterThanOrEqual(afterFree - price);

      await tap(page, 0, PACK.continue);
      await ready(page, "store");
      // back on the chest's tab, the chest in view
      expect((await store(page))!.tab).toBe(s.tab);
      expect((await page.evaluate((p) => window.__arcaneLocate!(0, p), costButton))!.onScreen).toBe(true);
      await snap(page, "back_in_store");

      // the chest's info: its details popup lists its drops with their probabilities; the close button closes it
      const back = (await store(page))!;
      await tap(page, 0, `${itemsContent(SCROLL_OF[back.size as keyof typeof SCROLL_OF]!)}/#${priced}/Info`);
      await expect.poll(async () => (await store(page))?.details?.rows.length ?? 0).toBeGreaterThan(0);
      const details = (await store(page))!.details!;
      expect(details.title).not.toBe("");
      expect(details.rows.every((r) => r.heading.startsWith("PROBABILITY:"))).toBe(true);
      await snap(page, "item_details");
      // a drop tapped: its odds grid in place of the picture; tapped again: the picture
      await tap(page, -1, `${STORE_DETAILS.content}/#0`);
      await expect.poll(async () => (await store(page))?.details?.odds?.length ?? 0).toBeGreaterThan(0);
      await snap(page, "item_odds");
      await tap(page, -1, `${STORE_DETAILS.content}/#0`);
      await expect.poll(async () => (await store(page))?.details?.odds === null).toBe(true);
      await tap(page, -1, STORE_DETAILS.close);
      await expect.poll(async () => (await store(page))?.details ?? null).toBe(null);

      // bought from the popup: its price asks (CONFIRM), the second tap buys and the pack opening shows
      await tap(page, 0, `${itemsContent(SCROLL_OF[back.size as keyof typeof SCROLL_OF]!)}/#${priced}/Info`);
      await expect.poll(async () => (await store(page))?.details?.buy ?? null).toBe(s.items[priced]!.button);
      const beforePopup = gems(await server());
      await tap(page, -1, `${STORE_DETAILS.buyPos}/StoreBuyButtons/CostButton`);
      await expect.poll(async () => (await store(page))?.details?.buy ?? null).toBe("CONFIRM");
      expect(gems(await server())).toBe(beforePopup);
      await tap(page, -1, `${STORE_DETAILS.buyPos}/StoreBuyButtons/CostButton`);
      await ready(page, "pack-opening");
      expect((await packSummary(page)).length).toBeGreaterThan(0);
      expect(gems(await server())).toBeLessThan(beforePopup);
      await snap(page, "popup_bought");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});

// A friend gift pack, as a player sends one: the store's gift item (its price CONFIRMed) asks who gets it; the list
// holds the account's friends (a single-player server seeds some, otherwise one is made); SELECT goes out and the plain purchase follows, ending as the
// game's gem purchase ends (the pack opening; the gift celebration follows only a store-platform purchase).
test("a friend gift pack: the friend picked, then bought as any item", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 50;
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
    const { publicId } = await conn.login(anonId);
    // a friend to pick: a single-player server seeds some; elsewhere (a multiplayer server) a second live player
    // befriends the account, as a player's friend would
    const listed = await conn.call("friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema);
    if (!listed.friends.length) {
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      const other = new Connection(url.origin);
      try {
        await other.login(crypto.randomUUID());
        await other.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
        const them = (await other.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
        await other.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id: me.id }), FriendsListModifyResponseSchema);
        await conn.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST, id: them.id }), FriendsListModifyResponseSchema);
      } finally {
        other.close();
      }
    }
    conn.close();
    /** connected, the store open on the gift pack: its price button, scrolled to (null: the store offers none now) */
    const toGiftPack = async () => {
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await tap(page, 0, HOME_STORE);
      await ready(page, "store");
      // the tab holding a gift pack
      const tabs = (await store(page))!.tabs;
      let found = -1;
      for (const icon of tabs) {
        await openTab(page, icon);
        found = (await store(page))!.gifts.indexOf(true);
        if (found >= 0) break;
      }
      if (found < 0) return null;
      const s = (await store(page))!;
      const cost = `${itemsContent(SCROLL_OF[s.size as keyof typeof SCROLL_OF]!)}/#${found}/StoreBuyButtons/CostButton`;
      // the items scroll: the wheel over them until the gift pack's button shows
      for (let i = 0; i < 8 && !(await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, cost)); i++) {
        await page.mouse.move(600, 400);
        await page.mouse.wheel(0, 200);
      }
      return { found, cost };
    };
    // the price button once the scrolled list stands still (a tap taken while it still moves lands beside it); a priced
    // item asks first (CONFIRM) unless the tap already led on (the shortfall dialog, the friend list)
    const press = async (at: { found: number; cost: string }) => {
      await tapStill(page, 0, at.cost);
      const next = async () =>
        (await page.locator(".screen.friend-gift").count()) > 0 ? "friends"
        : (await page.evaluate(() => window.__arcaneCostCheck?.().dialog ?? null)) !== null ? "dialog"
        : (await store(page))?.items[at.found]?.button === "CONFIRM" ? "confirm"
        : "none";
      await expect.poll(next).not.toBe("none");
      if ((await next()) === "confirm") await tapStill(page, 0, at.cost);
    };
    const short = await toGiftPack();
    test.skip(!short, "the store offers no friend gift pack now");
    // a new account's gems do not pay for it (2,800 in the v29 set): the gems' shortfall dialog, as the game's cost check
    // shows it before the button's action (no friend asked for, nothing sent)
    await press(short!);
    await expect.poll(() => page.evaluate(() => window.__arcaneCostCheck?.().dialog ?? null)).toMatch(/not enough currency/i);
    await snap(page, "gift_short_of_gems");
    expect(await page.locator(".screen.friend-gift").count()).toBe(0);
    // gems for the gift pack: the admin API, as a purchase would, the page away meanwhile (an online account's counts
    // are the client's until it connects again)
    await page.reload();
    await (await admin(url.origin, "store-gift-e2e")).post(`players/${publicId}/items`, { item_id: GEMS, delta: 10_000 });
    const gift = (await toGiftPack())!;
    await press(gift);
    await ready(page, "friend-gift");
    await expect.poll(() => page.evaluate(() => window.__arcaneFriendGift?.rows.length ?? 0), { timeout: 60_000 }).toBeGreaterThan(0);
    await snap(page, "gift_pick");
    await tapStill(page, 0, `${FRIEND_GIFT.content}/#0/${GIFT_ROW.select}`);
    await expect(page.locator(".screen.friend-gift")).toHaveCount(0);
    await ready(page, "pack-opening");
    await snap(page, "gift_bought");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

// A friend's row in the friend list: its gift pack button. Closed below the feature's level (30 in the v29 set): what
// opens it, in an alert. Open: the friend gift pack's details over the friend list with the friend's card (name, level,
// last login); its price asks (CONFIRM), the second tap opens the store, which tells the server who gets the pack and
// buys it (no friend list asked): the pack opening, and the friend's inbox holds the pack.
test("a friend gift pack from a friend's row: the details for that friend, bought for them", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 70;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const other = new Connection(new URL(SERVER!).origin);
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    const anonId = await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    const { publicId } = await conn.login(anonId);
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    // the friend: a second live player
    await other.login(crypto.randomUUID());
    await other.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const friend = (await other.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await other.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id: me.id }), FriendsListModifyResponseSchema);
    await conn.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST, id: friend.id }), FriendsListModifyResponseSchema);
    conn.close();
    const api = await admin(url.origin, "store-friend-gift-e2e");
    await api.post(`players/${publicId}/items`, { item_id: GEMS, delta: 10_000 });
    const linked = new URL(url.href);
    linked.searchParams.set("link", "app://deeplink/Friends");
    /** the friend list (a deep link), the friend's gift pack button tapped */
    const tapGiftPack = async () => {
      await page.goto(linked.href);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "friends");
      await expect.poll(() => page.evaluate((name) => window.__arcaneFriends?.rows.findIndex((r) => r.name === name) ?? -1, friend.username)).toBeGreaterThanOrEqual(0);
      const row = await page.evaluate((name) => window.__arcaneFriends!.rows.findIndex((r) => r.name === name), friend.username);
      await tap(page, 1, `${FRIENDS.content}/#${row}/${ROW.giftPack}`);
    };
    // closed: what opens it
    await tapGiftPack();
    await expect.poll(() => page.evaluate(() => window.__arcaneAlertPopup ?? null)).not.toBeNull();
    expect(await page.locator(".screen.friend-gift-details").count()).toBe(0);
    await snap(page, "friend_gift_locked");
    // open: the details for the friend
    await api.level(me.id, 30);
    await page.goto(url.href);
    await skipTutorialFirst(page); // the guide steps the new level opened
    await tapGiftPack();
    await ready(page, "friend-gift-details");
    await expect.poll(() => page.evaluate(() => window.__arcaneFriendGiftDetails?.receiver?.name ?? null), { timeout: 60_000 }).toBe(friend.username);
    const shown = (await page.evaluate(() => window.__arcaneFriendGiftDetails!))!;
    expect(shown.receiver!.level).toContain(String(friend.level));
    expect(shown.rows.length).toBeGreaterThan(0);
    expect(shown.buy).not.toBeNull();
    await snap(page, "friend_gift_details");
    await tap(page, -1, `${STORE_DETAILS.buyPos}/StoreBuyButtons/CostButton`);
    await expect.poll(() => page.evaluate(() => window.__arcaneFriendGiftDetails?.buy ?? null)).toBe("CONFIRM");
    await tap(page, -1, `${STORE_DETAILS.buyPos}/StoreBuyButtons/CostButton`);
    await ready(page, "pack-opening");
    expect(await page.locator(".screen.friend-gift").count()).toBe(0);
    await snap(page, "friend_gift_bought");
    const inbox = await other.call("get_inbox_messages", create(InboxMessagesRequestSchema, {}), InboxMessagesResponseSchema);
    expect(inbox.messages.some((m) => m.subjectKey === "FRIEND_GIFT_MESSAGE_SUBJECT")).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    other.close();
    await context.close();
  }
});
