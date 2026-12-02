import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  GetRaidStatusRequestSchema,
  GetRaidStatusResponseSchema,
  GetRaidTiersStatusRequestSchema,
  GetRaidTiersStatusResponseSchema,
  HomeRaidStatusesRequestSchema,
  HomeRaidStatusesResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  RaidTierStates,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_RAIDS } from "../../src/screens/home-raids";
import { DETAILS, SELECT, SUMMARY, TABS, TIER, TIERS } from "../../src/screens/raids-bindings";
import { RAID_BOARD } from "../../src/screens/raid-leaderboard-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { fillClub } from "./club";
import { admin } from "./admin";
import { DIALOG_COST } from "../../src/screens/confirm-dialog";
import { DIALOG } from "../../src/screens/guide-dialog";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// A raid end to end, as a club leader plays it: a new account creates a club over the protocol, and new players join it
// until it has the members the first tier asks for (the server's standard rules; tier 1 of the first raid asks for 20
// as the client's requirement text says); the server's admin API (audited) gives the club the first tier's raid
// tickets and the account six 3-star level-35 units, so the first tier's squad can be fielded. The account opens club
// adventures from the home tile, a raid's summary and its details / rewards / units tabs, CHOOSE DIFFICULTY, starts the
// first tier (asked first) and lands on its squad select, plays the battle on auto to the raid's progress, CONTINUEs
// back to the summary, which shows what the server holds (attempts used, the raid's health, the leader's damage); the
// squad select then shows the survivors' kept health; FORFEIT (asked first) ends the raid. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its battle server and its
// admin API on (ARCANE_ADMIN_ENABLED, with ARCANE_ADMIN_PASSWORD given here as ARCANE_E2E_ADMIN_PASSWORD, or password-less
// on a loopback-bound server); the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for
// that origin, else ARCANE_E2E_CONTENT_ZIP is imported first.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/raids";
const BATTLE_TIMEOUT = 15 * 60_000;
/** the squad's level, and the account's (at least the RAIDS lockable feature's 30) */
const UNIT_LEVEL = 35;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server + battle server with its admin API on)");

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

const raids = (page: Page) => page.evaluate(() => window.__arcaneRaids);
const texts = async (page: Page) => (await raids(page))?.texts as Record<string, unknown> | undefined;

test("a club leader starts a raid, fights its first battle on auto and forfeits it; the screens show what the server holds", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 15 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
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
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      const club = (await conn.call("create_club", create(CreateClubRequestSchema, { name: `Raiders ${Date.now() % 100000}` }), CreateClubResponseSchema)).club!;
      const defs = (await conn.call("home_get_raid_statuses", create(HomeRaidStatusesRequestSchema, {}), HomeRaidStatusesResponseSchema)).raidDefinitions;
      const raid = [...defs].sort((a, b) => a.sortOrder - b.sortOrder)[0]!;
      const tier = raid.tiers[0]!;
      // the first tier opens once the club has its members
      const firstTierOpen = async () => !(await conn.call("get_raid_tiers_status", create(GetRaidTiersStatusRequestSchema, { raidId: raid.id }), GetRaidTiersStatusResponseSchema)).status!.statuses.find((t) => t.tierIndex === 0)!.isLocked;
      test.info().annotations.push({ type: "club members joined", description: String(await fillClub(url.origin, club.id, firstTierOpen)) });
      // the club's tickets for the first tier and a squad of six 3-star units (the account's own first, then others)
      const api = await admin(url.origin, "raids-e2e");
      await api.post(`clubs/${club.id}/items`, { item_id: Number(tier.startCostId), delta: tier.startCostCount });
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      // club adventures open at their lockable feature's level (RAIDS, 30 in the v29 set): below it home asks for no
      // raid and the tile keeps its lock, as the game's home does. The units' level, so they are kept at it
      await api.level(me.id, UNIT_LEVEL);
      const playable = ((await api.get("units")) as { units: { id: number }[] }).units.map((u) => u.id);
      const own = me.unitInventory.map((u) => Number(u.definitionId)).filter((id) => playable.includes(id));
      const squad = [...own, ...playable.filter((id) => !own.includes(id))].slice(0, 6);
      await api.post(`players/${me.id}/units`, { units: squad, rarity: 3, level: UNIT_LEVEL, gear_tier: 3 });
      const owned = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.unitInventory.length;
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      // the tile once the server's raids are bound: the first raid's name, CLUB ADVENTURES under it
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.raids?.title ?? ""), { timeout: 60_000 }).not.toBe("");
      expect(await page.evaluate(() => window.__arcaneHome?.raids?.subtitle)).not.toMatch(/^\*/);
      test.info().annotations.push({ type: "home tile", description: JSON.stringify(await page.evaluate(() => window.__arcaneHome?.raids)) });
      await snap(page, "home");

      // club adventures: the raids, the club's rank and score
      await tap(page, 0, HOME_RAIDS.tile);
      await ready(page, "raids");
      // the raids' cards, then the club expedition's
      await expect.poll(async () => ((await texts(page))?.names as string[] | undefined)?.length ?? 0).toBeGreaterThanOrEqual(defs.length);
      test.info().annotations.push({ type: "club adventures", description: JSON.stringify(await texts(page)) });
      await snap(page, "club_adventures");

      // LEADERBOARD: every raid's board first (globally; a club member also sees the regional ones), its clubs, the
      // first on the club card; a row shows that club, VIEW YOUR CLUB the player's own; close shows the raids again
      await tap(page, 0, SELECT.leaderboard);
      await ready(page, "raid-leaderboard");
      const board = () => page.evaluate(() => window.__arcaneRaidLeaderboard ?? null);
      await expect.poll(async () => (await board())?.loading ?? true).toBe(false);
      const b = (await board())!;
      expect(b.tabs.length).toBe(2 + 2 * defs.length);
      expect(b.tabs[0]!.selected).toBe(true);
      expect(b.failed).toBe(false);
      expect(b.rows.length).toBeGreaterThan(1);
      await expect.poll(async () => (await board())?.card?.name).toBe(b.rows[0]!.name);
      await snap(page, "raid_leaderboard");
      await tap(page, 0, `${RAID_BOARD.clubContent}/#1`);
      await expect.poll(async () => (await board())?.card?.name).toBe(b.rows[1]!.name);
      await tap(page, 0, RAID_BOARD.myClubButton);
      await expect.poll(async () => (await board())?.card?.name).toBe((await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.clubName);
      await snap(page, "raid_leaderboard_my_club");
      await tap(page, 0, RAID_BOARD.close);
      await expect(page.locator(".screen.raid-leaderboard")).toHaveCount(0);

      // the raid's summary: not started, CHOOSE DIFFICULTY; then its tabs
      await tap(page, 0, `${SELECT.content}/#0`);
      await ready(page, "raid-summary");
      await expect.poll(async () => (await texts(page))?.start).toBe("CHOOSE DIFFICULTY");
      // behind it the raid's showcase scene (its first stage's environment, not started: the first phase's objects)
      await expect.poll(() => page.evaluate(() => window.__arcaneRaidShowcase?.bundle ?? null), { timeout: 60_000 }).toBe(raid.showcaseEnvironments[0]!.split("/")[0]);
      if (raid.showcaseEnvironments[0]!.startsWith("env_ursula_lair_entrance/"))
        expect(await page.evaluate(() => ["u_glut", "u_flotsam", "u_jetsam"].map((m) => window.__arcaneRaidShowcase!.shown(m)))).toEqual([true, false, false]);
      await snap(page, "summary_unstarted");
      // the summary's LEADERBOARD opens on the raid's own board
      await tap(page, 1, SUMMARY.leaderboard);
      await ready(page, "raid-leaderboard");
      await expect.poll(async () => (await page.evaluate(() => window.__arcaneRaidLeaderboard ?? null))?.tabs.findIndex((t) => t.selected)).toBe(2);
      // the tabs' column scrolls on its own: dragged up, its last tab comes on screen
      const tabCount = (await page.evaluate(() => window.__arcaneRaidLeaderboard!.tabs.length));
      const lastTab = `${RAID_BOARD.tabContent}/#${tabCount - 1}`;
      const column = (await page.evaluate((p) => window.__arcaneLocate!(0, p), RAID_BOARD.tabs))!;
      for (let i = 0; i < 10 && !(await page.evaluate((p) => window.__arcaneLocate!(0, p)?.onScreen ?? false, lastTab)); i++) {
        await page.mouse.move(column.x, column.y + 100);
        await page.mouse.down();
        await page.mouse.move(column.x, column.y - 100, { steps: 5 });
        await page.mouse.up();
      }
      expect(await page.evaluate((p) => window.__arcaneLocate!(0, p)?.onScreen ?? false, lastTab)).toBe(true);
      await snap(page, "raid_leaderboard_tabs_scrolled");
      await tap(page, 0, RAID_BOARD.close);
      await expect(page.locator(".screen.raid-leaderboard")).toHaveCount(0);
      for (const t of ["details", "rewards", "units"] as const) {
        await tap(page, 0, TABS[t]);
        await ready(page, `raid-${t}`);
        test.info().annotations.push({ type: t, description: JSON.stringify(await texts(page)) });
        await snap(page, t);
        if (t === "details") {
          // the first section shows its abilities, the others only their title bar; a title bar shows its section
          const sections = (await texts(page))?.sections as { shown: boolean; highlights: string[] }[];
          expect(sections.map((x) => x.shown)).toEqual(sections.map((_, i) => i === 0));
          expect(sections[0]!.highlights.length).toBeGreaterThan(0);
          const shown = async () => ((await texts(page))?.sections as { shown: boolean }[]).map((x) => x.shown);
          await tap(page, 1, `${DETAILS.content}/#0/Title Bar`);
          await expect.poll(shown).toEqual(sections.map(() => false));
          await tap(page, 1, `${DETAILS.content}/#1/Title Bar`);
          await expect.poll(shown).toEqual(sections.map((_, i) => i === 1));
          await snap(page, "details_second_shown");
        }
        // the highest tier first
        if (t === "rewards") {
          const tiers = (await texts(page))?.tiers as string[];
          expect(tiers).toHaveLength(raid.tiers.length);
          expect(tiers.at(-1)).toBe("TIER 1");
        }
        // every unit of the account, those the first tier lets in first
        if (t === "units") expect((await texts(page))?.units).toBe(owned);
      }
      await tap(page, 0, TABS.summary);
      await ready(page, "raid-summary");

      // CHOOSE DIFFICULTY → the tiers; START RAID asks in a dialog with the tier's ticket cost, its cost button starts the
      // raid and opens the squad select
      await tap(page, 1, SUMMARY.start);
      await ready(page, "raid-tiers");
      test.info().annotations.push({ type: "tiers", description: JSON.stringify(await texts(page)) });
      await snap(page, "tiers");
      await tap(page, 0, `${TIERS.content}/#0/${TIER.enter}`);
      await expect.poll(async () => (await raids(page))?.dialog ?? null).toMatchObject({ title: "SPEND RAID TICKETS TO START RAID?", cost: expect.stringMatching(/^\d/) });
      await snap(page, "start_asked");
      await tap(page, 2, DIALOG_COST.button);
      await ready(page, "squad");
      const started = (await conn.call("get_raid_status", create(GetRaidStatusRequestSchema, { raidIds: [raid.id] }), GetRaidStatusResponseSchema)).raidStatus[0]!;
      expect(started.currentState).toBe(RaidTierStates.IN_PROGRESS);
      await snap(page, "squad");

      // the battle on auto, to the raid's progress
      await tap(page, 0, SQUAD.battle);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
      expect(await page.evaluate(() => window.__arcaneBattle?.phase), await page.evaluate(() => window.__arcaneBattle?.notice ?? "")).toBe("battle");
      await snap(page, "battle_start");
      // the raid's boss shows in the boss HUD at the top (not in a bar over its head), with the raid's total health
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.bosses ?? []), { timeout: 60_000 }).not.toEqual([]);
      const hudNow = (await page.evaluate(() => window.__arcaneBattle!))!;
      test.info().annotations.push({ type: "boss HUD", description: JSON.stringify({ bosses: hudNow.bosses, raidHealth: hudNow.raidHealth }) });
      expect(hudNow.bosses!.every((n) => n !== "" && !n.startsWith("*"))).toBe(true);
      expect(hudNow.raidHealth).toBeGreaterThan(0);
      expect(hudNow.raidHealth).toBeLessThanOrEqual(1);
      await snap(page, "battle_boss");
      // the raid's important effects strip on the boss HUD (one icon per effect of the raid, lit once a unit carried
      // its effect); its button opens the important effects popup, the scrim closes it
      const strip = (await page.evaluate(() => window.__arcaneBattle!))!;
      test.info().annotations.push({ type: "mutators", description: JSON.stringify({ mutators: strip.mutators, hud: strip.hudExtras }) });
      if (strip.mutators?.length) {
        const m = strip.taps.mutators!;
        await page.mouse.click(m.x + m.w / 2, m.y + m.h / 2);
        await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.importantEffects ?? null)).toMatchObject({ icons: strip.mutators.length });
        const fx = (await page.evaluate(() => window.__arcaneBattle!.importantEffects))!;
        expect(fx.title).not.toBe("");
        expect(fx.title.startsWith("*")).toBe(false);
        await snap(page, "battle_important_effects");
        await page.mouse.click(5, 5);
        await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.importantEffects ?? null)).toBeNull();
      }
      await turnAutoOn(page);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
      const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
      await snap(page, "progress");
      test.info().annotations.push({ type: "progress", description: JSON.stringify(battle.result) });
      expect(battle.phase, battle.notice).toBe("result");

      // CONTINUE: the summary shows the server's status
      await tapContinue(page);
      await ready(page, "raid-summary");
      const held = (await conn.call("get_raid_status", create(GetRaidStatusRequestSchema, { raidIds: [raid.id] }), GetRaidStatusResponseSchema)).raidStatus[0]!;
      test.info().annotations.push({ type: "server status", description: JSON.stringify({ health: held.currentHealth, remaining: String(held.remainingAttempts), max: String(held.maxAttempts), units: held.unitStatus.map((u) => [String(u.definitionId), u.isAlive, u.healthPercent.toFixed(2)]) }) });
      await expect.poll(async () => (await texts(page))?.attempts).toBe(`${held.maxAttempts - held.remainingAttempts} / ${held.maxAttempts}`);
      expect(held.currentHealth).toBeLessThan(1);
      expect((await texts(page))?.progress).toBe(`HEALTH REMAINING ${(Math.min(Math.max(held.currentHealth * 100, 0.01), 99.99)).toFixed(2)}%`);
      await snap(page, "summary_after");

      // BATTLE again: the squad select with the survivors' kept health (or the alert when none is left)
      await tap(page, 1, SUMMARY.battle);
      if (held.remainingAttempts > 0n) {
        await ready(page, "squad");
        await snap(page, "squad_after");
        await tap(page, 2, HUD_BACK);
        await ready(page, "raid-summary");
      } else await expect.poll(async () => (await raids(page))?.notice ?? "").toBe("NO ATTEMPTS REMAINING");

      // FORFEIT asks in a dialog, its FORFEIT button ends the raid
      await tap(page, 1, SUMMARY.forfeit);
      await expect.poll(async () => (await raids(page))?.dialog ?? null).toMatchObject({ text: expect.stringMatching(/forfeit/i), button: "FORFEIT", cost: null });
      await snap(page, "forfeit_asked");
      await tap(page, 3, DIALOG.confirm);
      await ready(page, "raid-summary");
      // the server holds the raid as ended and startable again: a finished raid off cooldown (forfeited) is sent as not
      // started, since the client takes a finished one for a cooldown to count down
      await expect.poll(async () => (await conn.call("get_raid_status", create(GetRaidStatusRequestSchema, { raidIds: [raid.id] }), GetRaidStatusResponseSchema)).raidStatus[0]!.currentState).toBe(RaidTierStates.UNSTARTED);
      await expect.poll(async () => (await texts(page))?.battle).toBe(false);
      await snap(page, "summary_forfeited");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
