import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  ClubWarRegisterMemberRequestSchema,
  ClubWarRegisterMemberResponseSchema,
  ClubWarRewardsRequestSchema,
  ClubWarRewardsResponseSchema,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { CHEST, REWARDS, WAR } from "../../src/screens/club-war-bindings";
import { HOME_CLUB_WAR } from "../../src/screens/home-club-war";
import { ITEM_DETAILS } from "../../src/screens/item-details";
import { PACK } from "../../src/screens/store-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { startOwnServer } from "./own-server";
import { launchProfile } from "./profile";
import { packSummary } from "./pack";
import { ensureContent } from "../support/content";
import { pressConnect, reloadToForm } from "../support/connect";

// The club conquest's reward chests, as a member who took part opens one after the war: REWARDS lists the club's
// chests (none opened); tapping one opens it (club_war_open_reward): the pack opening shows what it held, the
// player's items grow by it, and back on the war the chest shows the player's name. Tapping a chest again says the
// player already took one; the opened chest shows what it held and its image (the chest popup), and an item there
// opens its details. The server holds the chest as the player's, with what it held. Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// A chest is a registered member's: the spec starts its own arcane-server (own-server.ts) whose club wars follow the
// schedule (ARCANE_CLUB_WAR_ALWAYS_ON=0, ARCANE_CLUB_WAR_MIN_MEMBERS=0, ARCANE_CLUB_WAR_HUMAN_OPPONENTS=0, server-played
// clubs to match against) on a fresh database, its calendar standing in a war's registration phase (REGISTER_EPOCH);
// the player's new club registers the player, then the server starts again on the same database after that war's
// battles (CHESTS_EPOCH: the chests are out), so the run never depends on the real date. It hands its content set to the
// browser. Opt-in: ARCANE_DATA_DIR (the server's data folder with the content set) and a client built in dist/.

/** a Monday noon, Pacific: a war's registration */
const REGISTER_EPOCH = "1701720000";
/** the Wednesday 10 pm after: that war's battles are over, its chests are out */
const CHESTS_EPOCH = "1701928800";
/** this spec's server port (its battle server takes the next one) */
const PORT = 18598;
const DATA = process.env.ARCANE_DATA_DIR;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? `${process.env.ARCANE_E2E_SHOTS_ROOT ?? "test-results/e2e"}/club-war-chests`;

test.skip(!DATA, "needs ARCANE_DATA_DIR (the server's data folder with the content set)");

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

const texts = async (page: Page) => (await page.evaluate(() => window.__arcaneClubWar))?.texts as Record<string, unknown> | undefined;
const rewardsOf = async (page: Page) => (await texts(page))?.rewards as { chests: number; opened: string[] } | null;

test("a member opens one of the club's chests after the war and sees what an opened chest held", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const db = test.info().outputPath("arcane.sqlite3");
  const serve = (epoch: string) =>
    startOwnServer(PORT, {
      ARCANE_E2E_DB: db,
      ARCANE_GAME_EPOCH: epoch,
      ARCANE_GAME_FROZEN: "1",
      ARCANE_ADMIN_ENABLED: "1",
      ARCANE_PROFILE: "multiplayer",
      ARCANE_POPULATION_SEED: "7",
      ARCANE_CLUB_WAR_ALWAYS_ON: "0",
      ARCANE_CLUB_WAR_MIN_MEMBERS: "0",
      ARCANE_CLUB_WAR_HUMAN_OPPONENTS: "0",
    });
  let server = await serve(REGISTER_EPOCH);
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }).catch(async (e: unknown) => {
    await server.stop();
    throw e;
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const url = new URL(server.url);
  url.searchParams.set("e2e", "");
  let conn = new Connection(url.origin);
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
    await conn.call("create_club", create(CreateClubRequestSchema, { name: `Victors ${Date.now() % 100000}` }), CreateClubResponseSchema);
    const api = await admin(url.origin, "club-war-chests-e2e");
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await api.post(`players/${me.id}/level`, { level: 35 }); // the war's lockable feature opens at level 20
    // the player registers for the war (its REGISTER); then the war's time passes until its chests are out
    await conn.call("club_war_register_member", create(ClubWarRegisterMemberRequestSchema, {}), ClubWarRegisterMemberResponseSchema);
    conn.close();
    await server.stop();
    server = await serve(CHESTS_EPOCH);
    conn = new Connection(url.origin);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    // the war the club took part in is over: its chests are out, none opened, the player may open one
    const before = await conn.call("club_war_rewards", create(ClubWarRewardsRequestSchema, {}), ClubWarRewardsResponseSchema);
    expect(before.isPlayerEligible).toBe(true);
    expect(before.clubWarRewards.length).toBeGreaterThan(0);
    expect(before.clubWarRewards.every((c) => !c.profile)).toBe(true);
    await reloadToForm(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 0, HOME_CLUB_WAR.tile);
    await ready(page, "club-war");

    // --- REWARDS: the club's chests, none opened; the first one opens: the pack opening of what it held
    await tap(page, 0, WAR.rewards);
    await expect.poll(async () => (await texts(page))?.popup).toBe("rewards");
    expect(await rewardsOf(page)).toMatchObject({ chests: before.clubWarRewards.length, opened: [] });
    await snap(page, "chests");
    await tap(page, 4, `${REWARDS.content}/#0`);
    await ready(page, "pack-opening");
    const granted = await packSummary(page);
    expect(granted.length).toBeGreaterThan(0);
    await snap(page, "pack");
    const after = await conn.call("club_war_rewards", create(ClubWarRewardsRequestSchema, {}), ClubWarRewardsResponseSchema);
    const mine = after.clubWarRewards.find((c) => c.profile?.id === me.id)!;
    expect(mine.id).toBe(before.clubWarRewards[0]!.id);
    expect(mine.items.length).toBeGreaterThan(0);

    // back on the war: the rewards again, the chest with the player's name
    await tap(page, 0, PACK.continue);
    await ready(page, "club-war");
    await expect.poll(async () => (await texts(page))?.popup).toBe("rewards");
    await expect.poll(async () => (await rewardsOf(page))?.opened).toEqual([me.username]);
    await snap(page, "chest_opened");

    // another chest: the player already took one
    if (after.clubWarRewards.length > 1) {
      const other = after.clubWarRewards.findIndex((c) => !c.profile);
      if (other >= 0) {
        await page.evaluate(() => delete window.__arcaneRefusal);
        await tap(page, 4, `${REWARDS.content}/#${other}`);
        await expect.poll(() => page.evaluate(() => window.__arcaneRefusal ?? "")).not.toBe("");
      }
    }

    // the opened chest: who opened it, what it held; an item opens its details
    await tap(page, 4, `${REWARDS.content}/#0`);
    await expect.poll(async () => (await texts(page))?.popup).toBe("chest");
    const chest = (await texts(page))!.chest as { player: string; name: string; items: string[]; image: string | null };
    expect(chest.player).toBe(me.username);
    // the chest's image: the club war chest prefab the server's image names (an image that is no prefab: none)
    expect(chest.image).toBe(mine.image.startsWith("ui_club_war/") ? mine.image.split("/")[1] : null);
    expect(chest.name).not.toBe("");
    expect(chest.items.length).toBe(mine.items.length);
    await snap(page, "chest_popup");
    await tap(page, 7, `${CHEST.list}/Viewport/Content/#0`);
    await expect.poll(async () => (await page.evaluate(() => window.__arcaneHeaderDetails ?? null))?.vip ?? null).toBe(false);
    await snap(page, "item_details");
    // the details popup is drawn over the war's views (its tree follows theirs)
    const detailsTree = await page.evaluate((p) => [8, 9, 10].find((t) => window.__arcaneLocate?.(t, p)?.onScreen) ?? -1, ITEM_DETAILS.close);
    await tap(page, detailsTree, ITEM_DETAILS.close);
    await expect.poll(() => page.evaluate(() => window.__arcaneHeaderDetails ?? null)).toBeNull();
    await tap(page, 7, CHEST.close);
    await expect.poll(async () => (await texts(page))?.popup).toBe("rewards");
    expect(errors).toEqual([]);
  } finally {
    conn.close();
    await context.close();
    await server.stop();
  }
});
