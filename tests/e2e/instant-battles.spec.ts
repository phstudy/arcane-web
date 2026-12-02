import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  CampaignProgressSchema,
  EventProgressSchema,
  GetDailyEventsRequestSchema,
  GetDailyEventsResponseSchema,
  GetScheduledEventsRequestSchema,
  GetScheduledEventsResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  PlayerSchema,
  type Event,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { EV, EVENT, TIER } from "../../src/screens/events-bindings";
import { HOME_COLLECTION, HUD_BACK } from "../../src/screens/home-bindings";
import { SUPPORT_BUTTON } from "../../src/screens/club-support";
import { INVENTORY } from "../../src/screens/collection-bindings";
import { DETAILS } from "../../src/screens/unit-details-bindings";
import { FIND_BATTLE, FIND_ROW, FIND_VIEW } from "../../src/screens/item-find";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { INSTANT } from "../../src/screens/instant-battle";
import { INSTANT_REWARDS } from "../../src/screens/instant-battle-rewards";
import { fieldFullSquad, skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { dragIntoView } from "../support/still-tap";
import { ensureContent } from "../support/content";

// Instant battles (AUTO WIN) of an event tier, as a player meets them. The account (a new one, tutorial skipped over
// the protocol) is given, through the server's admin import, three stars on the first tier of an event that allows
// instant battles (a summoner challenge if one does, else a limited time event) and every feature open. Then in the
// browser: the tier's AUTO WIN can be pressed; a summoner challenge plays one battle at once and shows the rewards
// popup (CONTINUE closes it); a limited time event opens the auto-win popup with one battle and every attempt left,
// AUTO x1 plays one battle and the popup lists what it won; the server's attempts went down by one. Steps are
// screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER (arcane-server's /play/ address with its admin API on: ARCANE_E2E_ADMIN_PASSWORD),
// ARCANE_E2E_PROFILE / ARCANE_E2E_CONTENT_ZIP as the other end-to-end tests, and ARCANE_CONTENT_DIR (the spells of the
// squad the tier takes).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/instant-battles";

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

/** Drags the shown list until node `path` of tree 0 stands still on screen (dragIntoView). */
const scrollTo = (page: Page, path: string) => dragIntoView(page, 0, path);

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const events = (page: Page) => page.evaluate(() => window.__arcaneEvents);

test("an event tier's AUTO WIN: a challenge's battle at once, a limited time event's auto-win popup", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the spells of the squad the tier takes)");
  test.setTimeout(20 * 60_000);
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

    // --- the account: three stars on the first tier of an event that allows instant battles ---
    const anonId = await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const me = await server();
    const id = me.id;
    const now = Math.floor(Date.now() / 1000);
    const open = (e: Event) => e.allowInstantBattle && !e.lifetimeProgressEvent && Number(e.beginTimestamp) <= now && e.tiers.length > 0;
    const daily = (await conn.call("get_daily_events", create(GetDailyEventsRequestSchema, {}), GetDailyEventsResponseSchema)).dailyEvents.find(open);
    const scheduled = (await conn.call("get_scheduled_events", create(GetScheduledEventsRequestSchema, {}), GetScheduledEventsResponseSchema)).scheduledEvents.find(open);
    conn.close();
    const event = daily ?? scheduled;
    expect(event, "an event that allows instant battles").toBeDefined();
    const kind = daily ? "daily" : "scheduled";
    test.info().annotations.push({ type: "event", description: `${kind} ${event!.name}` });
    const tierId = { eventContentId: event!.contentId, tierIndex: event!.tiers[0]!.id?.tierIndex ?? 0n };
    const given = create(PlayerSchema, {
      id,
      level: 30n,
      unlockedFeatures: Array.from({ length: 67 }, (_, i) => BigInt(i + 1)),
      eventProgress: [create(EventProgressSchema, { id: tierId, starCount: 3n })],
      // the starting units and spells kept (the import replaces the account)
      unitInventory: me.unitInventory,
      spellInventory: me.spellInventory,
    });
    const a = await admin(url.origin, "instant-battles-e2e");
    await a.upload("import", toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: given })), { player_id: id, replace: "1" });
    await a.post(`players/${id}/items`, { item_id: 31, delta: 500 });
    // a squad the tier's restriction takes (a level 21+ unit filter, five units and two spells)
    await fieldFullSquad(url.origin, anonId, process.env.ARCANE_CONTENT_DIR!);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // --- the event's tiers ---
    await tap(page, 0, kind === "daily" ? HOME_EVENTS.challenges : HOME_EVENTS.event);
    await ready(page, "events");
    await expect.poll(async () => (await events(page))?.title ?? "").not.toBe("");
    let found = -1;
    for (let g = 0; found < 0; g++) {
      if ((await events(page))!.level === "groups") {
        expect(g, "a group holding the event").toBeLessThan((await events(page))!.groups.length);
        await tap(page, 0, `${EV.groupsContent}/#${g}/Right Container/Enter Button`);
        await expect.poll(async () => (await events(page))?.level).toBe("events");
      }
      const count = (await events(page))!.events.length;
      for (let k = 0; k < count && found < 0; k++) {
        const enter = `${EV.eventsContent}/#${k}/${EVENT.enter}`;
        await scrollTo(page, enter);
        await tap(page, 0, enter);
        await expect.poll(async () => (await events(page))?.level).toBe("tiers");
        const tiers = (await events(page))!.tiers;
        if (tiers[0]?.stars === 3 && tiers[0].instant !== null) found = k;
        else await tap(page, 1, HUD_BACK);
      }
      if (found < 0 && (await events(page))!.level === "events") await tap(page, 1, HUD_BACK);
      if (found < 0) await expect.poll(async () => (await events(page))?.level).toBe("groups");
    }
    expect((await events(page))!.tiers[0]!.instant).toBe(true);
    await snap("tiers");
    const attemptsBefore = (await server2(url.origin, anonId)).eventStatus.find((s) => s.eventContentId === event!.contentId)?.battlesRemaining ?? event!.battleLimit;

    // --- AUTO WIN ---
    const instantButton = `${EV.tiersContent}/#0/${TIER.instant}`;
    await scrollTo(page, instantButton);
    await tap(page, 0, instantButton);
    if (kind === "daily") {
      // one battle at once: the rewards popup
      await expect.poll(() => page.evaluate(() => window.__arcaneInstantRewards ?? null), { timeout: 60_000 }).not.toBeNull();
      await snap("rewards");
      expect((await page.evaluate(() => window.__arcaneInstantRewards!)).rewards.length).toBeGreaterThan(0);
      await tap(page, 2, INSTANT_REWARDS.done);
      await expect.poll(() => page.evaluate(() => window.__arcaneInstantRewards ?? null)).toBeNull();
    } else {
      // the auto-win popup: one battle and every attempt left
      await expect.poll(() => page.evaluate(() => window.__arcaneInstant ?? null), { timeout: 60_000 }).not.toBeNull();
      const popup = (await page.evaluate(() => window.__arcaneInstant!))!;
      expect(popup.buttons.length).toBe(2);
      expect(popup.prompt).toBe(true);
      await snap("instant_popup");
      await tap(page, 2, INSTANT.cappedButtons[0]);
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneInstant))?.rewards.length ?? 0, { timeout: 60_000 }).toBeGreaterThan(0);
      await snap("instant_won");
      await tap(page, 2, INSTANT.close);
      await expect.poll(() => page.evaluate(() => window.__arcaneInstant ?? null)).toBeNull();
    }
    const attemptsAfter = (await server2(url.origin, anonId)).eventStatus.find((s) => s.eventContentId === event!.contentId)!.battlesRemaining;
    expect(attemptsAfter).toBe(attemptsBefore - 1n);
    await snap("tiers_after");
    expect(errors).toEqual([]);
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});

/** the account as the server holds it now */
async function server2(origin: string, anonId: string) {
  const conn = new Connection(origin);
  await conn.login(anonId);
  try {
    return (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
  } finally {
    conn.close();
  }
}

// An item find row's battle out of attempts: every Elite battle of the account (a new one, tutorial skipped over the
// protocol) has its day's attempts used up through the admin import; the unit cards' FIND lists the places of each
// unit's tokens: an Elite battle's row shows REFRESH ATTEMPTS and the club support button, whose tap (no club yet)
// offers to join one. Screenshotted to ARCANE_E2E_SHOTS. Opt-in as the test above, plus ARCANE_CONTENT_DIR (the
// campaigns' gamedata).
test("an item find battle out of attempts: the club support button beside REFRESH ATTEMPTS", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the campaigns' gamedata)");
  test.setTimeout(20 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/find_${name}.png` });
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
    const id = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
    conn.close();
    // every Elite campaign's battles: open, today's attempts used up
    const gd = JSON.parse(readFileSync(join(process.env.ARCANE_CONTENT_DIR!, "gamedata", "gamedata-static.json"), "utf8")) as { campaign: { id: number; hardCampaign?: number; maps?: { nodes?: unknown[] }[] }[] };
    const elites = new Set(gd.campaign.map((c) => Number(c.hardCampaign ?? 0)).filter((x) => x));
    const now = Math.floor(Date.now() / 1000);
    const progress = gd.campaign
      .filter((c) => elites.has(Number(c.id)))
      .flatMap((c) =>
        (c.maps ?? []).flatMap((m, mapIndex) =>
          (m.nodes ?? []).map((_, nodeIndex) =>
            create(CampaignProgressSchema, { campaignIdentifier: { campaignId: BigInt(c.id), mapIndex: BigInt(mapIndex), nodeIndex: BigInt(nodeIndex), battleIndex: 0n }, starLevel: 0n, limitedAttemptCount: 3n, limitedAttemptResetTime: BigInt(now + 86400) }),
          ),
        ),
      );
    const given = create(PlayerSchema, { id, level: 30n, unlockedFeatures: Array.from({ length: 67 }, (_, i) => BigInt(i + 1)), campaignProgress: progress });
    const a = await admin(url.origin, "instant-battles-find-e2e");
    await a.upload("import", toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: given })), { player_id: id });
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // the units' FIND, card by card, until a row of an Elite battle out of attempts
    await tap(page, 0, HOME_COLLECTION);
    await ready(page, "roster");
    const cards = Math.min(8, (await page.evaluate(() => window.__arcaneRoster?.cards.length ?? 0)) || 0);
    let found = false;
    for (let i = 0; i < cards && !found; i++) {
      await tap(page, 1, `${INVENTORY.content}/#${i}`);
      await ready(page, "unit-details");
      // FIND: in the promotion panel of an owned unit, in the unlock panel of one not owned yet
      const owned = await expect
        .poll(() => page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, DETAILS.find), { timeout: 5_000 })
        .toBe(true)
        .then(() => true, () => false);
      await tap(page, 0, owned ? DETAILS.find : DETAILS.lockedFind);
      await ready(page, "item-find");
      await expect.poll(() => page.evaluate(() => window.__arcaneItemFind?.rows.length ?? -1), { timeout: 60_000 }).toBeGreaterThanOrEqual(0);
      const rows = (await page.evaluate(() => window.__arcaneItemFind!.rows))!;
      const k = rows.findIndex((r) => r.battle?.clubSupport);
      if (k >= 0) {
        found = true;
        expect(rows[k]!.battle!.attempts).toBe("out");
        await snap("out_of_attempts");
        const request = `${FIND_VIEW.content}/#${k}/${FIND_ROW.battle}/${FIND_BATTLE.clubSupport}/${SUPPORT_BUTTON.request}`;
        await tap(page, 0, request);
        await expect.poll(() => page.evaluate(() => window.__arcaneItemFind?.clubDialog ?? null)).not.toBeNull();
        await snap("join_a_club");
      } else {
        await tap(page, 1, HUD_BACK);
        await ready(page, "unit-details");
        await tap(page, 1, HUD_BACK);
        await ready(page, "roster");
      }
    }
    test.skip(!found, "none of the first units' tokens is found in an Elite battle");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
