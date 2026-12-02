import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { FriendsListInviteURLRequestSchema, FriendsListInviteURLResponseSchema, GetDailyEventsRequestSchema, GetDailyEventsResponseSchema, InventoryItemSchema, PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { featureId } from "../../src/content/lockable-features";
import { TRACKER } from "../../src/screens/card-unlock-tracker";
import { tapStill } from "../support/still-tap";
import { LOGIN, TABS } from "../../src/screens/daily-login-bindings";
import { HOME_INBOX } from "../../src/screens/home-quests";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// Home's entry sequence beyond the calendars, as a player meets it. A deep link the page is opened with
// (?link=app://deeplink/Inbox) opens its screen on the first home entry, once. Cards that became unlockable: an account
// holding a spell's first level of shards, not owning the spell, takes today's daily login reward (a change with
// items): the next home entry opens the card unlock tracker on that spell (the unlock line naming it); GO opens the
// spell's upgrade screen; home does not open the tracker again. Steps are screenshotted to
// test-results/e2e/home-entry/.
//
// Opt-in: ARCANE_E2E_SERVER, ARCANE_CONTENT_DIR, the persistent Chromium profile with the content set imported
// (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const CONTENT = process.env.ARCANE_CONTENT_DIR;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/home-entry";

test.skip(!SERVER || !CONTENT, "needs ARCANE_E2E_SERVER and ARCANE_CONTENT_DIR");

type Row = Record<string, unknown>;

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

test("home entry: the page's deep link once; the card unlock tracker for a spell now unlockable", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  // a spell whose first level asks for shards only
  const gd = JSON.parse(readFileSync(join(CONTENT!, "gamedata", "gamedata-static.json"), "utf8")) as { spell: Row[] };
  const firstRecipe = (s: Row) => ((((s.levels as Row[] | undefined)?.[0]?.recipe as Row | undefined)?.ingredients as Row[] | undefined) ?? []);
  const spell = gd.spell.find((s) => firstRecipe(s).length === 1)!;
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
    await skipTutorialFirst(page, { keepDailyLogin: true });
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;

    // the deep link: home follows it once, to the inbox; the link leaves the address bar
    const linked = new URL(url.href);
    linked.searchParams.set("link", "app://deeplink/Inbox");
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "inbox");
    expect(new URL(page.url()).searchParams.has("link")).toBe(false);
    await snap(page, "deep_link_inbox");

    // the spell's shards on hand, the spell not owned
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const p = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    p.spellInventory = p.spellInventory.filter((s) => s.definitionId !== BigInt(spell.id as number));
    const shard = firstRecipe(spell)[0]!;
    p.itemInventory = p.itemInventory.filter((i) => i.id !== BigInt(shard.itemId as number));
    p.itemInventory.push(create(InventoryItemSchema, { id: BigInt(shard.itemId as number), count: BigInt(shard.count as number) }));
    conn.close();
    await page.goto("about:blank"); // the import takes an account that is not online
    const a = await admin(url.origin, "home-entry-e2e");
    await expect.poll(() => a.merge(p.id, toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: p }))), { timeout: 60_000 }).toBe(200);
    // the daily login is a feature of level 4 and up (home opens it only then)
    await a.post(`players/${p.id}/level`, { level: 10 });

    // home: today's daily login first (no change yet brought the spell's chance); CLAIM brings items
    await page.goto(url.href);
    await skipTutorialFirst(page, { keepDailyLogin: true }); // the guide steps the level brought
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await ready(page, "daily-login");
    await tap(page, 1, LOGIN.claim);
    await expect.poll(() => page.evaluate(() => window.__arcaneDailyLogin?.days.some((d) => d.claimed) ?? false)).toBe(true);
    await tap(page, 0, TABS.close);
    // home entered again: the tracker on the spell
    await tap(page, 0, HOME_INBOX);
    await ready(page, "inbox");
    await tap(page, 1, HUD_BACK);
    await ready(page, "card-unlock-tracker");
    const shown = await page.evaluate(() => window.__arcaneCardUnlock);
    expect(shown).toMatchObject({ kind: "spell", id: spell.id });
    expect(shown!.title.length).toBeGreaterThan(0);
    await snap(page, "tracker");
    // GO: the spell's upgrade screen (GO takes a tap once the tracker stands still: it comes in with its entrance)
    await tapStill(page, 0, TRACKER.go);
    await ready(page, "ability-upgrade");
    await snap(page, "spell_upgrade");
    // home again: no tracker
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await expect.poll(() => page.evaluate(() => window.__arcaneHomePopup)).not.toBe("cardUnlocks");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("the page's deep link with its parameter: a campaign the player has opens its map (at a node: its details too); one not open yet its entry requirements; a campaign group the selector on it; the daily login the inbox with the daily login over it; a friend's invite link adds the friend", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const gd = JSON.parse(readFileSync(join(CONTENT!, "gamedata", "gamedata-static.json"), "utf8")) as { campaignGroup: Row[]; campaign: Row[] };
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
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const p = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    conn.close();
    const campaign = p.campaignProgress[0]!.campaignIdentifier!.campaignId;
    const linked = new URL(url.href);
    linked.searchParams.set("link", `app://deeplink/Campaign?${campaign}:next`);
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "campaign");
    await page.screenshot({ path: `${SHOTS}/20_deep_link_campaign_map.png` });
    // a node named: the map at that node (the player marker on it), its details opened at once
    linked.searchParams.set("link", `app://deeplink/Campaign?${campaign}:0:0`);
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "campaign");
    await ready(page, "node-details");
    await page.screenshot({ path: `${SHOTS}/20b_deep_link_campaign_node.png` });
    // a campaign the player cannot enter yet (no progress, no locked feature): its entry requirements over home
    const progressed = new Set(p.campaignProgress.map((c) => Number(c.campaignIdentifier?.campaignId)));
    const closed = gd.campaign.find((c) => !progressed.has(c.id as number) && !c.lockableFeature && !(c.lockingInfo as Row | undefined)?.alwaysHidden);
    if (closed) {
      linked.searchParams.set("link", `app://deeplink/Campaign?${closed.id as number}`);
      await page.goto(linked.href);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "campaign-requirements");
      await expect.poll(() => page.evaluate(() => window.__arcaneCampaignPopup?.kind ?? null)).toBe("requirements");
      await page.screenshot({ path: `${SHOTS}/20c_deep_link_campaign_requirements.png` });
    }
    const group = gd.campaignGroup[gd.campaignGroup.length - 1]!.id as number;
    linked.searchParams.set("link", `app://deeplink/Campaign?${group}`);
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "campaigns");
    await page.screenshot({ path: `${SHOTS}/21_deep_link_campaign_group.png` });
    // the daily login's link: the inbox, with the daily login over it
    linked.searchParams.set("link", "app://deeplink/DailyLogin");
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "inbox");
    await ready(page, "daily-login");
    await page.screenshot({ path: `${SHOTS}/22_deep_link_daily_login.png` });
    // a friend's invite link (their id and invite token): the friend list opens with them added; the same link again
    // says they are friends already in the OK dialog
    const friendConn = new Connection(url.origin);
    await friendConn.login(crypto.randomUUID());
    await friendConn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const friend = (await friendConn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const invite = new URL((await friendConn.call("friends_list_invite_url", create(FriendsListInviteURLRequestSchema, {}), FriendsListInviteURLResponseSchema)).url);
    friendConn.close();
    linked.searchParams.set("link", `app://deeplink/Friends?${friend.id}:${invite.searchParams.get("token") ?? ""}`);
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "friends");
    await expect.poll(() => page.evaluate((name) => window.__arcaneFriends?.rows.some((r) => r.name === name) ?? false, friend.username)).toBe(true);
    expect(await page.evaluate(() => window.__arcaneFriends?.dialog ?? null)).toBeNull();
    await page.screenshot({ path: `${SHOTS}/23_deep_link_friend_invite.png` });
    await page.goto(linked.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "friends");
    await expect.poll(() => page.evaluate(() => window.__arcaneFriends?.dialog ?? null)).not.toBeNull();
    await page.screenshot({ path: `${SHOTS}/24_deep_link_friend_invite_again.png` });
    // the store's links: the store on an item of its own, on a tab; the exchange tab; the towers; the spells. A link
    // whose feature the player has not opened yet says what opens it in an alert over the screen instead (the game
    // checks the feature first)
    const storeData = JSON.parse(readFileSync(join(CONTENT!, "gamedata", "gamedata-static.json"), "utf8")) as { constants: Row[] };
    const tabs = (storeData.constants[0]!.storeTabs ?? {}) as Row;
    const opened = new Set((await (async () => {
      const c = new Connection(url.origin);
      await c.login(anonId);
      const me = (await c.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      c.close();
      return me.unlockedFeatures;
    })()).map(Number));
    for (const [link, screen, feature, shot] of [
      [`app://deeplink/Store?${String(tabs.grindCurrencyDeepLinkStoreItem)}`, "store", "STORE", "25_deep_link_store_item"],
      [`app://deeplink/StoreTab?${String(tabs.premiumCurrencyTab)}`, "store", null, "26_deep_link_store_tab"],
      ["app://deeplink/Shipments", "store", "SHIPMENTS", "27_deep_link_shipments"],
      ["app://deeplink/Tower", "towers", "TOWER", "28_deep_link_towers"],
      ["app://deeplink/Raids", "raids", "RAIDS", "29_deep_link_raids"],
      ["app://deeplink/SpellInventory", "roster", null, "30_deep_link_spells"],
    ] as const) {
      linked.searchParams.set("link", link);
      await page.goto(linked.href);
      await page.getByRole("button", { name: "Connect" }).click();
      if (feature && !opened.has(featureId(feature))) {
        await expect.poll(() => page.evaluate(() => window.__arcaneAlertPopup ?? null), { timeout: 60_000, message: `${link}: the locked alert` }).not.toBeNull();
      } else await ready(page, screen);
      await page.screenshot({ path: `${SHOTS}/${shot}.png` });
    }
    // an event the link names: the daily events with that event's tiers open
    const events = await (async () => {
      const c = new Connection(url.origin);
      await c.login(anonId);
      const r = await c.call("get_daily_events", create(GetDailyEventsRequestSchema, {}), GetDailyEventsResponseSchema);
      c.close();
      return r.dailyEvents;
    })();
    if (events.length && opened.has(featureId("DAILY_EVENTS"))) {
      linked.searchParams.set("link", `app://deeplink/DailyEvents?${events[0]!.contentId}`);
      await page.goto(linked.href);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "events");
      await expect.poll(() => page.evaluate(() => window.__arcaneEvents?.level ?? null)).toBe("tiers");
      await page.screenshot({ path: `${SHOTS}/31_deep_link_daily_event.png` });
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
