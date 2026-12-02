import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { CampaignProgressSchema, ClaimActivityRequestSchema, ClaimActivityResponseSchema, PlayerActivitySchema, PlayerRequestSchema, PlayerResponseSchema, PlayerSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { ATTEMPTS, REFRESH } from "../../src/screens/campaign-attempts";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { CHEST, CHOOSE } from "../../src/screens/campaign-chests";
import { DIALOG } from "../../src/screens/guide-dialog";
import { SUPPORT_BUTTON } from "../../src/screens/club-support";
import { HOME_BATTLE, HUD_BACK } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { ROW, SAVED, SAVED_GAME_MODE } from "../../src/screens/saved-squads";
import { SQUAD } from "../../src/screens/squad-bindings";
import { SPELL_LIST } from "../../src/screens/spell-picker";
import { PACK } from "../../src/screens/store-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { packSummary } from "./pack";
import { ensureContent } from "../support/content";

// The campaign's Elite path, map chests and saved teams, as a player meets them. The account (a new one, tutorial
// skipped over the protocol) is given, through the server's admin import, the Hero campaign's first map won with three
// stars, its map chest waiting to be claimed, the Elite campaign's first battle open with today's attempts used up, and
// its features unlocked. Then in the browser: the map shows the chest and the Elite path; the chest's choose-reward
// popup claims it once; the Elite battle's details offer REFRESH ATTEMPTS, whose popup buys the attempts back; the
// details show the boss card; the squad select's SAVED TEAMS saves the squad (asking before replacing it) and selects
// it; a battle not open yet says so. No battle is played. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER (arcane-server's /play/ address with its admin API on: ARCANE_E2E_ADMIN_PASSWORD),
// ARCANE_CONTENT_DIR (the content set, for the campaign's gamedata), ARCANE_E2E_PROFILE / ARCANE_E2E_CONTENT_ZIP as
// the other end-to-end tests.

const SERVER = process.env.ARCANE_E2E_SERVER;
const CONTENT = process.env.ARCANE_CONTENT_DIR;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/campaign-elite";
const GEMS = 31;
const DAY = 86400;

test.skip(!SERVER || !CONTENT, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on) and ARCANE_CONTENT_DIR");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  // the place it was drawn at, read in one go (a view bound again is placed by its next draw)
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

/** Taps a tile of the sideways-scrolling world: the world is wheeled until the tile is drawn on the screen (the Elite path lies beyond the first screen). */
async function tapOnMap(page: Page, path: string): Promise<void> {
  await page.mouse.move(640, 250);
  await expect
    .poll(async () => {
      const l = await page.evaluate((p) => window.__arcaneLocate?.(0, p) ?? null, path);
      if (l?.onScreen) return true;
      await page.mouse.wheel(0, 300);
      return false;
    }, { message: `${path} scrolled on screen`, timeout: 15_000 })
    .toBe(true);
  await tap(page, 0, path);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}


interface Row {
  [k: string]: unknown;
}
/** what the account is given: the Hero campaign's first map won, its chest due, the Elite's first battle open with its attempts used */
function given(gd: Row, now: number): { player: Player; hero: number; elite: number; chest: bigint; firstMapNodes: number } {
  const campaigns = gd.campaign as Row[];
  const hero = campaigns.find((c) => c.nameKey === "HEROCAMPAIGN_NAME")!;
  const elite = campaigns.find((c) => Number(c.id) === Number(hero.hardCampaign))!;
  const maps = hero.maps as Row[];
  const first = maps[0]!;
  const nodes = (first.nodes as Row[]).length;
  const ident = (c: Row, mapIndex: number, nodeIndex: number) => ({ campaignId: BigInt(Number(c.id)), mapIndex: BigInt(mapIndex), nodeIndex: BigInt(nodeIndex), battleIndex: 0n });
  const progress = [
    ...Array.from({ length: nodes }, (_, n) => create(CampaignProgressSchema, { campaignIdentifier: ident(hero, 0, n), starLevel: 3n })),
    create(CampaignProgressSchema, { campaignIdentifier: ident(hero, 1, 0), starLevel: 0n }),
    create(CampaignProgressSchema, { campaignIdentifier: ident(elite, 0, 0), starLevel: 0n, limitedAttemptCount: 3n, limitedAttemptResetTime: BigInt(now + DAY) }),
  ];
  const chest = BigInt(Number(first.rewardPlayerActivityId));
  const player = create(PlayerSchema, {
    level: 30n,
    campaignProgress: progress,
    // every feature the content names, open (the guide steps they would unlock are dismissed before Connect)
    unlockedFeatures: Array.from({ length: 67 }, (_, i) => BigInt(i + 1)),
    // the chest claimable; its reward choices are the server's own (it gives every stored chest its definition)
    activities: [create(PlayerActivitySchema, { definitionId: chest, currentValue: 1n, requiredValue: 1n })],
    // a snapshot of tomorrow: the import's merge takes it over what the server holds
    dayEndTimestamp: BigInt(now + 2 * DAY),
  });
  return { player, hero: Number(hero.id), elite: Number(elite.id), chest, firstMapNodes: nodes };
}

test("Elite path and attempts refresh, a map chest claimed once, saved teams, a battle not open yet", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(30 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const errors: string[] = [];
  page.on("pageerror", (e) => (errors.push(String(e)), console.log("page error:", String(e))));
  page.on("console", (m) => m.type() === "error" && (errors.push(m.text()), console.log("console error:", m.text().slice(0, 300))));
  const gd = JSON.parse(readFileSync(join(CONTENT!, "gamedata", "gamedata-static.json"), "utf8")) as Row;
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);

    // --- the account: given the campaign state through the admin import ---
    const anonId = await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    const id = (await server()).id;
    conn.close();
    const now = Math.floor(Date.now() / 1000);
    const g = given(gd, now);
    g.player.id = id;
    const a = await admin(url.origin, "campaign-elite-e2e");
    await a.upload("import", toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: g.player })), { player_id: id, replace: "1" });
    await a.post(`players/${id}/items`, { item_id: GEMS, delta: 500 });
    await skipTutorialFirst(page); // the guide steps the opened features brought
    await conn.login(anonId);
    const before = await server();
    expect(before.campaignProgress.some((p) => Number(p.campaignIdentifier?.campaignId) === g.elite), "the import gave the Elite battle").toBe(true);
    conn.close();

    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await tap(page, 0, HOME_BATTLE);
    await ready(page, "battle-select");
    await tap(page, 0, SELECT.adventure);
    await ready(page, "campaigns");
    const cards = await page.evaluate(() => window.__arcaneCampaigns!);
    test.info().annotations.push({ type: "campaign cards", description: JSON.stringify(cards) });
    await snap("campaigns");
    const heroCard = cards.findIndex((c) => /HERO/.test(JSON.stringify(c)) && !c.locked);
    expect(heroCard, JSON.stringify(cards)).toBeGreaterThanOrEqual(0);
    await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${heroCard}`);
    await ready(page, "campaign");

    // --- the map: the first map's chest waits to be claimed; the Elite path shows its open battle ---
    const map = await page.evaluate(() => window.__arcaneCampaign!);
    test.info().annotations.push({ type: "map", description: JSON.stringify({ chests: map.chests, tiles: map.tiles.slice(0, 12) }) });
    expect(map.chests).toContainEqual({ marker: "1-Reward", state: "claimable" });
    expect(map.tiles.find((t) => t.marker === "1-1 H")?.locked).toBe(false);
    await snap("map_chest_elite");

    // --- the chest: choose a reward, CLAIM once ---
    await tap(page, 0, `${WORLD.content}/1-Reward/#0/${CHEST.button}`);
    await expect.poll(() => page.evaluate(() => window.__arcaneCampaign?.choose)).toBe(true);
    await snap("choose_reward");
    const goldBefore = before.itemInventory.find((i) => i.id === 13n)?.count ?? 0n;
    // the first choice, as the server holds the chest
    const choiceGold = (before.activities.find((x) => x.definitionId === g.chest)?.rewardChoices[0]?.rewards ?? []).filter((r) => r.id === 13n).reduce((n, r) => n + r.count, 0n);
    expect(choiceGold, "the chest's first choice gives gold").toBeGreaterThan(0n);
    await tap(page, 3, `${CHOOSE.options}/#0/${CHOOSE.claim}`);
    await page.mouse.click(1, 1); // a second tap while the claim is out sends nothing
    await ready(page, "pack-opening");
    await packSummary(page);
    await snap("chest_claimed");
    await conn.login(anonId);
    const afterChest = await server();
    expect(afterChest.activities.some((x) => x.definitionId === g.chest)).toBe(false);
    expect(afterChest.itemInventory.find((i) => i.id === 13n)?.count).toBe(goldBefore + choiceGold);
    conn.close();
    await tap(page, 0, PACK.continue);
    await ready(page, "campaign");
    expect((await page.evaluate(() => window.__arcaneCampaign!)).chests).toContainEqual({ marker: "1-Reward", state: "claimed" });

    // --- the Elite battle: no attempts left, REFRESH ATTEMPTS buys them back ---
    await tapOnMap(page, `${WORLD.content}/1-1 H/#0/${TILE.button}`);
    await ready(page, "node-details");
    await expect.poll(() => page.evaluate(() => window.__arcaneAttempts?.refresh)).toBe(true);
    const out = await page.evaluate(() => window.__arcaneAttempts!);
    test.info().annotations.push({ type: "attempts (none left)", description: JSON.stringify(out) });
    expect(out).toMatchObject({ shown: true, battle: false, hearts: null, vipLock: true });
    await snap("elite_out_of_attempts");
    // the club support button beside it: the player is in no club, so it offers to join one (CANCEL keeps the details)
    expect(out.clubSupport.shown).toBe(true);
    await tap(page, 0, `${ATTEMPTS.clubSupport}/${SUPPORT_BUTTON.request}`);
    await expect.poll(() => page.evaluate(() => window.__arcaneAttempts?.clubSupport.dialog ?? null)).not.toBeNull();
    await snap("club_support_join_prompt");
    await tap(page, 2, DIALOG.cancel);
    await expect.poll(() => page.evaluate(() => window.__arcaneAttempts?.clubSupport.dialog ?? null)).toBeNull();
    await tap(page, 0, ATTEMPTS.refresh);
    await expect.poll(() => page.evaluate(() => window.__arcaneAttempts?.refreshPopup?.cost)).toBe("50");
    await snap("refresh_popup");
    await tap(page, 2, REFRESH.button);
    await expect.poll(() => page.evaluate(() => window.__arcaneAttempts?.refreshPopup ?? null)).toBeNull();
    await expect.poll(() => page.evaluate(() => window.__arcaneAttempts?.hearts)).toBe("x3");
    expect(await page.evaluate(() => window.__arcaneAttempts!.battle)).toBe(true);
    await conn.login(anonId);
    const refreshed = (await server()).campaignProgress.find((p) => Number(p.campaignIdentifier?.campaignId) === g.elite)!;
    expect([refreshed.limitedAttemptCount, refreshed.limitedAttemptRefreshCount]).toEqual([0n, 1n]);
    conn.close();
    await snap("elite_refreshed");
    const node = await page.evaluate(() => window.__arcaneNode!);
    test.info().annotations.push({ type: "elite node (boss card)", description: JSON.stringify(node) });
    expect(node.boss).not.toBeNull();

    // --- saved teams from the squad select ---
    await tap(page, 0, DETAILS.battle);
    await ready(page, "squad");
    await tap(page, 0, SQUAD.saved);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.saved?.rows.length ?? 0)).toBe(20);
    await snap("saved_teams");
    const squadTree = 3;
    await tap(page, squadTree, `${SAVED.content}/#0/${ROW.save}`);
    await conn.login(anonId);
    await expect.poll(async () => (await server()).squadSelections.some((s) => s.gameMode === SAVED_GAME_MODE && s.slot === 0n && s.unitIds.length > 0)).toBe(true);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.saved?.rows[0]?.units ?? 0)).toBeGreaterThan(0);
    // over a held slot SAVE asks first
    await tap(page, squadTree, `${SAVED.content}/#0/${ROW.save}`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.saved?.dialog)).toBe(true);
    await snap("saved_teams_confirm");
    await tap(page, 4, DIALOG.confirm);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.saved?.dialog)).toBe(false);
    await tap(page, squadTree, `${SAVED.content}/#0/${ROW.load}`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.saved ?? null)).toBeNull();
    conn.close();
    await snap("saved_team_selected");

    // --- a spell slot opens the spell list; a spell tapped goes into the slot and closes it ---
    await tap(page, 0, `${SQUAD.spells}/Spell Slot`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.spellList?.length ?? 0)).toBeGreaterThan(0);
    await snap("spell_list");
    const spellList = 3; // over the squad select, its unit picker and its header
    await tap(page, spellList, `${SPELL_LIST.content}/#0`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.spellList ?? null)).toBeNull();
    expect((await page.evaluate(() => window.__arcaneSquad!)).spells[0]).not.toBeNull();

    // --- the filled slot's info button: the spell's details (its name, level and description); a tap outside closes them ---
    await tap(page, 0, `${SQUAD.spells}/Spell Slot/Info Button (2)`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.spellDetails ?? null)).not.toBeNull();
    const details = (await page.evaluate(() => window.__arcaneSquad!.spellDetails))!;
    expect(details.name).not.toBe("");
    expect(details.level).not.toBe("");
    await snap("spell_details");
    await page.mouse.click(20, 20);
    await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.spellDetails ?? null)).toBeNull();

    // --- a battle not open yet: its details say so ---
    await tap(page, 2, HUD_BACK); // the squad select's header (its saved teams popup closed)
    await ready(page, "node-details");
    await tap(page, 1, HUD_BACK);
    await ready(page, "campaign");
    const closed = (await page.evaluate(() => window.__arcaneCampaign!)).tiles.find((t) => t.locked && t.marker === "2-2");
    expect(closed, "a closed battle on the second map").toBeTruthy();
    await tap(page, 1, `${VIEW.mapButtons}/#1`); // the map opens where the player marker stands (the first map)
    await tap(page, 0, `${WORLD.content}/2-2/#0/${TILE.button}`);
    await ready(page, "node-details");
    await tap(page, 0, DETAILS.battle);
    // refused with the alert view and its negative sound
    await expect.poll(() => page.evaluate(() => window.__arcaneRefusal)).toBe("COMPLETE THE PREVIOUS BATTLE TO UNLOCK");
    await snap("closed_battle");
    expect(errors).toEqual([]);
    test.info().annotations.push({ type: "errors", description: JSON.stringify(errors) });
  } finally {
    await context.close();
  }
});

// The map's marks of where the player is, and the node details' restriction panel: the player marker over the first
// battle (no battle started yet), over the battle after the last one started once that is kept; the Hero campaign's
// restriction (its category) in the details' panel.
test("the map's player marker; the node details' restriction panel", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(30 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  let shot = 20;
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const gd = JSON.parse(readFileSync(join(CONTENT!, "gamedata", "gamedata-static.json"), "utf8")) as Row;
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
    const g = given(gd, Math.floor(Date.now() / 1000));
    g.player.id = id;
    const a = await admin(url.origin, "campaign-elite-e2e");
    const upload = () => a.upload("import", toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: g.player })), { player_id: id, replace: "1" });
    await upload();
    // the first map's chest claimed, so the second map is open (an import merges: leaving the chest out of it keeps
    // the server's)
    await conn.login(anonId);
    await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema); // the server counts the map's won battles into the chest after a call
    await conn.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: g.chest, rewardChoice: 1n }), ClaimActivityResponseSchema);
    conn.close();
    await skipTutorialFirst(page);
    const openMap = async () => {
      await tap(page, 0, HOME_BATTLE);
      await ready(page, "battle-select");
      await tap(page, 0, SELECT.adventure);
      await ready(page, "campaigns");
      const cards = await page.evaluate(() => window.__arcaneCampaigns!);
      await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${cards.findIndex((c) => /HERO/.test(JSON.stringify(c)) && !c.locked)}`);
      await ready(page, "campaign");
      return page.evaluate(() => window.__arcaneCampaign!);
    };
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    // no battle started yet: the marker stands over the first battle
    expect((await openMap()).marker).toBe("1-1");
    await snap("map_marker_first");

    // the last battle started kept (the first map's last): the marker moves to the next, open without a star
    await page.evaluate(([acct, campaign, node]) => localStorage.setItem(`arcane.campaignLastBattle.${acct}.${campaign}`, JSON.stringify({ mapIndex: 0, nodeIndex: node, battleIndex: 0 })), [String(id), g.hero, g.firstMapNodes - 1] as const);
    await tap(page, 2, HUD_BACK);
    await ready(page, "campaigns");
    await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${(await page.evaluate(() => window.__arcaneCampaigns!)).findIndex((c) => /HERO/.test(JSON.stringify(c)) && !c.locked)}`);
    await ready(page, "campaign");
    const map = await page.evaluate(() => window.__arcaneCampaign!);
    expect(map.marker).toBe("2-1");
    expect(map.revealing).toBe(false);
    await snap("map_marker_next");

    // the battle's details: the Hero campaign's restriction in the panel
    await tap(page, 0, `${WORLD.content}/2-1/#0/${TILE.button}`);
    await ready(page, "node-details");
    await expect.poll(() => page.evaluate(() => window.__arcaneNode?.panel ?? null)).not.toBeNull();
    const panel = (await page.evaluate(() => window.__arcaneNode!.panel))!;
    test.info().annotations.push({ type: "restriction panel", description: JSON.stringify(panel) });
    expect(panel.lines.join(" ")).toContain("CATEGORIES");
    await snap("node_restriction_panel");

    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
