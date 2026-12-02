import { mkdirSync } from "node:fs";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  GetCurrentLimitedTimeArenasRequestSchema,
  GetCurrentLimitedTimeArenasResponseSchema,
  GetLimitedTimeArenaStatusesRequestSchema,
  GetLimitedTimeArenaStatusesResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  SpellSchema,
  UnitSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { mutatorOf } from "../../src/screens/battle-vs";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { CONFIRM, CONFIRM_VIEW, FOOTER, JOIN, JOIN_VIEW, LOBBY, LTA_SQUAD_PATHS, TILE } from "../../src/screens/lta-bindings";
import { TABS } from "../../src/screens/lta-tabs";
import { MODE, SELECT } from "../../src/screens/pvp-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// The summoner showdown end to end, as a player plays it, on a running arcane-server with its battle server whose game
// calendar is inside a running round (a fresh database started with ARCANE_GAME_EPOCH in a round's battle phase, e.g.
// 2024-01-06), with a population to match against (ARCANE_POPULATION_SEED: opponents with five eligible characters) and
// whose admin is on (ARCANE_E2E_ADMIN_PASSWORD): a new account (tutorial skipped over the protocol) is raised to the
// arena's level and given five of its whitelisted characters and two of its spells through the admin (level, then a
// player import merged on top), then taps BATTLE on the home screen, PVP MODES, the arena's tile; the arena's squad
// select shows JOIN EVENT; BATTLE opens the join popup, JOIN joins (the server holds it) and BATTLE plays the arena
// battle on auto to its results (its VS view first: both squads, each card's bonus mark) (the server's score lines shown), LOBBY goes back to the arena, where the fought units
// are on cooldown: BATTLE now asks for gems for the missing stamina potions (the popup is closed again).
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address; ARCANE_E2E_PROFILE a persistent Chromium profile that has
// the content set for that origin (or ARCANE_E2E_CONTENT_ZIP to import first); ARCANE_E2E_SHOTS where the screenshots go.

const SERVER = process.env.ARCANE_E2E_SERVER;
const ADMIN = process.env.ARCANE_E2E_ADMIN_PASSWORD;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/lta";
const BATTLE_TIMEOUT = 15 * 60_000;
const IMPORT_TIMEOUT = 60 * 60_000;

test.skip(!SERVER || !ADMIN, "needs ARCANE_E2E_SERVER and ARCANE_E2E_ADMIN_PASSWORD (a server inside a running round, with its battle server)");

// the arena's squad select draws: squad view, lobby, join, info, confirm, picker, header, searching popup
// the squad scene's trees: the squad view, the lobby, the units / rewards popup (tabs, collection, leaderboard, footer),
// the join, info and confirm popups, the picker, the header, the matchmaking popup
const T = { squad: 0, lobby: 1, tabs: 2, collection: 3, rankings: 4, tabFooter: 5, join: 6, confirm: 8, popup: 11 } as const;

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

test("a raised account joins a running summoner showdown round and plays an arena battle to its results", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + IMPORT_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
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

    // --- the account: tutorial skipped, raised to the arena's level, given whitelisted characters and spells ---
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    let conn = new Connection(url.origin);
    await conn.login(anonId);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const pid = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
    const api = await admin(url.origin, "lta-e2e");
    await api.level(pid, 30);
    const arenas = (await conn.call("get_current_limited_time_arenas", create(GetCurrentLimitedTimeArenasRequestSchema, {}), GetCurrentLimitedTimeArenasResponseSchema)).limitedTimeArenas;
    // a round that runs and stays open (not in its regroup) for the test's battle: else the server is stale (its
    // calendar has moved past the round it was started in) and the run stops here, not at a closed BATTLE
    const t = Date.now() / 1000;
    const OPEN_FOR = 30 * 60;
    const arena = arenas.find(
      (a) =>
        Number(a.startTime) <= t &&
        t + OPEN_FOR < Number(a.endTime) &&
        !a.closedTimes.some((c) => Number(c.closedStartTime) < t + OPEN_FOR && t < Number(c.closedEndTime)),
    );
    expect(arena, `a round running and open for ${OPEN_FOR / 60} min (arenas: ${arenas.length}); restart the server with a fresh database and ARCANE_GAME_EPOCH in a battle phase`).toBeTruthy();
    const res = await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema);
    const player = res.player!;
    const units = arena!.unitWhitelist.slice(0, 5);
    const spells = arena!.spellWhitelist.slice(0, 2);
    for (const u of units) if (!player.unitInventory.some((x) => x.definitionId === u)) player.unitInventory.push(create(UnitSchema, { definitionId: u, rarity: 3n, gearTier: 3n, level: 10n }));
    for (const s of spells) if (!player.spellInventory.some((x) => x.definitionId === s)) player.spellInventory.push(create(SpellSchema, { definitionId: s, level: 1n }));
    conn.close();
    await page.goto("about:blank");
    const bin = toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { ...res, player }));
    await expect.poll(() => api.merge(pid, bin), { timeout: 60_000, intervals: [2_000] }).toBe(200);
    conn = new Connection(url.origin);
    await conn.login(anonId);
    const raised = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    expect(units.every((u) => raised.unitInventory.some((x) => x.definitionId === u && x.rarity >= 3 && x.gearTier >= 3))).toBe(true);
    const statuses = async () => (await conn.call("get_limited_time_arena_statuses", create(GetLimitedTimeArenaStatusesRequestSchema, {}), GetLimitedTimeArenaStatusesResponseSchema)).statuses.find((s) => s.definitionId === arena!.definitionId);

    // --- the arena's tile in the PvP modes ---
    await page.goto(url.href);
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await snap("home");
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.pvp);
    await ready(page, "pvp-modes");
    await expect.poll(() => page.evaluate(() => (window.__arcaneLta?.tiles as unknown[] | undefined)?.length ?? 0)).toBeGreaterThan(0);
    test.info().annotations.push({ type: "tiles", description: JSON.stringify(await page.evaluate(() => window.__arcaneLta?.tiles)) });
    await snap("pvp_modes");
    await tap(page, 0, `${MODE.content}/#1/${TILE.root}`);

    // --- the arena: JOIN EVENT, the join popup, JOIN ---
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => window.__arcaneLta?.joined)).toBe(false);
    const joinText = await page.evaluate(() => (window.__arcaneLta?.footer as { battle: string }).battle);
    expect(await page.evaluate(() => window.__arcaneSquad?.units.filter((u) => u !== null).length)).toBe(5);
    await snap("arena_join_event");
    await tap(page, T.squad, LTA_SQUAD_PATHS.battle);
    await expect.poll(() => page.evaluate(() => window.__arcaneLta?.popup), { message: "the join popup" }).toBe(JOIN_VIEW);
    await snap("join_popup");
    await tap(page, T.join, JOIN.join);
    await expect.poll(() => page.evaluate(() => window.__arcaneLta?.joined)).toBe(true);
    expect((await statuses())?.entryFeePaid).toBe(true);
    await expect.poll(async () => (await page.evaluate(() => (window.__arcaneLta?.footer as { battle: string } | undefined)?.battle)) ?? joinText).not.toBe(joinText); // JOIN became BATTLE
    await snap("arena_joined");

    // --- BATTLE: searching, the battle on auto, the results ---
    await tap(page, T.squad, LTA_SQUAD_PATHS.battle);
    // the showdown's VS view covers the loading: both squads, card backs, no league or rank, the bonus marks of the
    // units a bonus names (the player's five whitelisted units)
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.vs?.sides.length ?? 0), { timeout: 300_000 }).toBe(2);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.vs?.sides[0]?.cards ?? 0), { timeout: 30_000 }).toBe(units.length);
    const vs = (await page.evaluate(() => window.__arcaneBattle!.vs))!;
    test.info().annotations.push({ type: "vs", description: JSON.stringify(vs) });
    expect(vs.sides[0]!.name).toBe(raised.username);
    expect(vs.sides.every((x) => !x.pvpStats && !x.kothStats)).toBe(true);
    const named = units.filter((u) => mutatorOf(arena!, u) !== null).length;
    expect(vs.sides[0]!.marks.filter((m) => m !== "none")).toHaveLength(named);
    await snap("arena_vs");
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
    expect(await page.evaluate(() => window.__arcaneBattle?.phase)).toBe("battle");
    await expect.poll(() => page.evaluate(() => (window.__arcaneBattle?.models ?? 0) > 0), { timeout: 120_000 }).toBe(true);
    await snap("battle");
    await turnAutoOn(page);
    await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
    const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
    expect(battle.phase, battle.notice).toBe("result");
    const results = (await page.evaluate(() => window.__arcaneLta?.results)) as { lines: string[]; title: string; confirm: string };
    test.info().annotations.push({ type: "results", description: JSON.stringify(results) });
    await snap("results");
    expect(results.lines.length).toBe(5); // the server's score lines
    const after = await statuses();
    expect(units.every((u) => after?.unitStaminaData.some((s) => s.unitId === u && s.timesBattled >= 1n))).toBe(true);
    await tapContinue(page);

    // --- back on the arena: the fought units on cooldown; BATTLE asks for gems for the potions ---
    await ready(page, "squad");
    await expect.poll(() => page.evaluate(() => (window.__arcaneLta?.footer as { cost: string | null } | undefined)?.cost ?? null)).not.toBeNull();
    await snap("arena_cooldown");
    await tap(page, T.squad, LTA_SQUAD_PATHS.battle);
    await expect.poll(() => page.evaluate(() => window.__arcaneLta?.popup)).toBe(CONFIRM_VIEW);
    await snap("out_of_stamina");
    await tap(page, T.confirm, CONFIRM.close);

    // --- the footer's STORE: the store of the showdown's tabs alone, under its own title ---
    if (await page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [T.squad, FOOTER.store] as const)) {
      await tap(page, T.squad, FOOTER.store);
      await ready(page, "store");
      await expect.poll(() => page.evaluate(() => window.__arcaneStore?.items.length ?? 0)).toBeGreaterThan(0);
      await snap("lta_store");
      await tap(page, 2, HUD_BACK);
      await ready(page, "squad");
    }

    // --- a spell slot opens the showdown's own spell list (a tap outside closes it) ---
    await tap(page, T.squad, `${LTA_SQUAD_PATHS.spells}/Spell Slot`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.spellList ?? null)).not.toBeNull();
    await snap("lta_spell_list");
    await page.mouse.click(5, 5);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.spellList ?? null)).toBeNull();

    // --- the lobby's EMOTES: the collection on its emotes tab ---
    await tap(page, T.lobby, LOBBY.emotes);
    await ready(page, "roster");
    await snap("lta_emotes");
    await tap(page, 2, HUD_BACK); // the collection's header: over its tabs and page
    await ready(page, "squad");

    // --- the lobby's UNITS: the units / rewards popup on the arena's units, its spells tab, a ranking category ---
    type Tabs = { open: boolean; categories: string[]; units: number | null; spells: number | null; bands: number | null; rows: number | null };
    const tabs = () => page.evaluate(() => window.__arcaneLta?.tabs as Tabs | null | undefined);
    await tap(page, T.lobby, LOBBY.units);
    await expect.poll(async () => (await tabs())?.units ?? 0, { message: "the arena's units" }).toBeGreaterThan(0);
    await snap("lta_tabs_units");
    await tap(page, T.tabs, `${TABS.rows[3]}/${TABS.spells}/bg`);
    await expect.poll(async () => (await tabs())?.spells ?? 0, { message: "the arena's spells" }).toBeGreaterThan(0);
    const ranking = (await tabs())!.categories.find((c) => c !== "UnitsTab");
    if (ranking) {
      await tap(page, T.tabs, `${TABS.categories.find((p) => p.endsWith(ranking))!}/bg`);
      await expect.poll(async () => { const t = await tabs(); return (t?.bands ?? null) !== null || (t?.rows ?? null) !== null; }, { message: "the category's rankings" }).toBe(true);
      await snap("lta_tabs_rankings");
    }
    // the scrim closes it (a tap on it beside the popup's window: the scrim's middle is under the window)
    await page.mouse.click(12, 360);
    await expect.poll(async () => (await tabs()) ?? null).toBeNull();
    conn.close();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
