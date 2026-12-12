import { mkdirSync } from "node:fs";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  EventProgressSchema,
  GetDailyEventsRequestSchema,
  GetDailyEventsResponseSchema,
  InstantBattleEventRequestSchema,
  InstantBattleEventResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  PlayerSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { EV } from "../../src/screens/events-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { INSTANT_REWARDS } from "../../src/screens/instant-battle-rewards";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The daily events' AUTO WIN ALL and their status refresh, as a VIP player meets them. The account (a new one) is given,
// through the server's admin import, three stars on the first tier of a daily event that allows instant battles and
// every feature open, VIP, and one of that event's battles won at once over the protocol (the event's status: battles
// left). In the browser, the daily events' list shows AUTO WIN ALL, pressable; it wins every battle left (the rewards
// popup; the server's battles left are 0); pressed again, it says no daily event can be won now. Then the page's clock
// passes the event's battle limit reset: the list says the statuses are updating and asks the server for them
// (get_event_status on the wire). Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER (arcane-server's /play/ address with its admin API on: ARCANE_E2E_ADMIN_PASSWORD) and
// ARCANE_E2E_PROFILE as the other end-to-end tests. The clock is moved by the test, from the server's reset time.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/events-auto-win-all";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on)");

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

const events = (page: Page) => page.evaluate(() => window.__arcaneEvents);

test("the daily events' AUTO WIN ALL wins every battle left; a reset battle limit asks for the statuses again", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  let statusAsks = 0;
  page.on("websocket", (ws) => ws.on("framesent", (f) => void (Buffer.from(f.payload).includes("get_event_status") && statusAsks++)));
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  // the page's clock runs on as usual until the test moves it past the battle limit reset
  await page.clock.install();
  const conn = new Connection(url.origin);
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    const anonId = await skipTutorialFirst(page);
    await conn.login(anonId);
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const now = Math.floor(Date.now() / 1000);
    const event = (await conn.call("get_daily_events", create(GetDailyEventsRequestSchema, {}), GetDailyEventsResponseSchema)).dailyEvents.find(
      (e) => e.allowInstantBattle && !e.lifetimeProgressEvent && Number(e.beginTimestamp) <= now && e.tiers.length > 0 && e.battleLimit > 1n,
    );
    expect(event, "a daily event that allows instant battles").toBeDefined();
    conn.close(); // the import refuses an account that is online
    const tierId = { eventContentId: event!.contentId, tierIndex: event!.tiers[0]!.id?.tierIndex ?? 0n };
    const given = create(PlayerSchema, {
      id: me.id,
      level: 30n,
      unlockedFeatures: Array.from({ length: 67 }, (_, i) => BigInt(i + 1)),
      eventProgress: [create(EventProgressSchema, { id: tierId, starCount: 3n })],
      unitInventory: me.unitInventory,
      spellInventory: me.spellInventory,
    });
    const api = await admin(url.origin, "events-auto-win-all-e2e");
    await api.upload("import", toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: given })), { player_id: me.id, replace: "1" });
    await api.post(`players/${me.id}/vip`, { days: 30 });
    // one battle won at once: the event's status has battles left
    const c2 = new Connection(url.origin);
    await c2.login(anonId);
    const first = await c2.call("instant_battle_event", create(InstantBattleEventRequestSchema, { eventId: tierId, numBattles: 1n }), InstantBattleEventResponseSchema);
    const left = first.updatedStatus!.battlesRemaining;
    expect(left).toBeGreaterThan(0n);
    c2.close();
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");

    // --- the daily events' list: AUTO WIN ALL, pressable
    await tap(page, 0, HOME_EVENTS.challenges);
    await ready(page, "events");
    await expect.poll(async () => (await events(page))?.level).toBe("events");
    await expect.poll(async () => (await events(page))?.instantWinAll ?? null).toBe(true);
    await snap(page, "auto_win_all");
    await tap(page, 0, EV.instantWinAllButton);
    await expect.poll(() => page.evaluate(() => window.__arcaneInstantRewards ?? null), { timeout: 60_000 }).not.toBeNull();
    expect((await page.evaluate(() => window.__arcaneInstantRewards!)).rewards.length).toBeGreaterThan(0);
    await snap(page, "won_all");
    const after = async () => {
      const c = new Connection(url.origin);
      await c.login(anonId);
      try {
        return (await c.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.eventStatus.find((s) => s.eventContentId === event!.contentId)!;
      } finally {
        c.close();
      }
    };
    const status = await after();
    expect(status.battlesRemaining).toBe(0n);
    await tap(page, 2, INSTANT_REWARDS.done);
    await expect.poll(() => page.evaluate(() => window.__arcaneInstantRewards ?? null)).toBeNull();

    // nothing left to win: AUTO WIN ALL says so
    await expect.poll(async () => (await events(page))?.instantWinAll ?? null).toBe(false);
    await page.evaluate(() => delete window.__arcaneRefusal);
    await tap(page, 0, EV.instantWinAllButton);
    await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? "")).toBe("NO DAILY EVENTS CAN BE AUTO WON RIGHT NOW");
    await snap(page, "nothing_left");

    // --- the battle limit's reset passes: the statuses are asked for again, once
    expect(statusAsks).toBe(0);
    const reset = Number(status.nextBattleLimitResetTimestamp);
    expect(reset).toBeGreaterThan(0);
    const pageNow = await page.evaluate(() => Date.now() / 1000);
    await page.clock.fastForward(Math.max(0, Math.ceil(reset - pageNow) + 2) * 1000);
    await expect.poll(() => statusAsks).toBe(1);
    await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? "")).toBe("Challenge status is updating...");
    await snap(page, "statuses_updating");
    expect(errors).toEqual([]);
  } finally {
    conn.close();
    await context.close();
  }
});
