import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  ClubRequestSchema,
  InstantBattleRequestSchema,
  InstantBattleResponseSchema,
  ClubResponseSchema,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  GetEventMilestoneContributionsRequestSchema,
  GetEventMilestoneContributionsResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Club,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { CONTRIBUTIONS } from "../../src/screens/contest-contributions";
import { EV, GROUP } from "../../src/screens/events-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { BOARD_TAB, LC } from "../../src/screens/leaderboard-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { startOwnServer } from "./own-server";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// A club's contributions to a leaderboard contest, as a player opens them: the page's player leads a club of its own
// and has contest points (the player XP of a campaign instant battle). It opens the running contest with a club board from the limited
// time events, its club board, and taps its club's row: the club contributions popup opens over the contest with the
// club's name and its member count of the most a club holds (as the server's club says), and
// lists the members' contributions the server sends (get_event_milestone_contributions with the club and the
// contest's milestone table, on the wire). The close button takes the popup off, back on the club board. Then a row of
// the contest group board opens that player's profile.
//
// The spec starts its own arcane-server (own-server.ts) on a fresh database whose calendar starts at a pinned game date,
// GAME_EPOCH (the player XP contest, which has a club board, runs all that day: it started the Wednesday before at
// 08:00 Pacific and runs three days in the server's contest rotation), with its admin API on,
// so the run never depends on the real date nor on how the shared server was started; that server hands its content set
// to the browser. Opt-in: ARCANE_DATA_DIR (the server's data folder with the content set) and a client built in dist/.
// Steps are screenshotted to ARCANE_E2E_SHOTS (default test-results/e2e/contest-contributions).
const GAME_EPOCH = "2024-02-08";
/** this spec's server port (its battle server takes the next one) */
const PORT = 18596;
const DATA = process.env.ARCANE_DATA_DIR;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? `${process.env.ARCANE_E2E_SHOTS_ROOT ?? "test-results/e2e"}/contest-contributions`;

test.skip(!DATA, "needs ARCANE_DATA_DIR (the server's data folder with the content set)");

const locate = (page: Page, tree: number, path: string) => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p) ?? null, [tree, path] as const);

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(async () => (await locate(page, tree, path))?.onScreen ?? false, { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await locate(page, tree, path))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

test("a club's row on the contest's club board opens its contributions; a player's row their profile", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(8 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const server = await startOwnServer(PORT, { ARCANE_GAME_EPOCH: GAME_EPOCH, ARCANE_ADMIN_ENABLED: "1", ARCANE_PROFILE: "multiplayer" });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }).catch(async (e: unknown) => {
    await server.stop();
    throw e;
  });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const asked: string[] = [];
  page.on("websocket", (ws) => ws.on("framesent", (f) => void (Buffer.from(f.payload).includes("get_event_milestone_contributions") && asked.push("contributions"))));
  const url = new URL(server.url);
  url.searchParams.set("e2e", "");
  const conn = new Connection(url.origin);
  try {
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await (await admin(url.origin, "contest-contributions-e2e")).level(me.id, 30);
    const club: Club = (await conn.call("create_club", create(CreateClubRequestSchema, { name: `C${me.id.slice(0, 8)}`, settings: { avatarId: 0n, levelRequirement: 1n } }), CreateClubResponseSchema)).club!;
    // contest points for the club: the player XP of an instant battle of a campaign node won with three stars
    const won = me.campaignProgress.find((p) => p.starLevel >= 3n);
    expect(won, "a node won with three stars after the tutorial").toBeDefined();
    await conn.call("instant_battle", create(InstantBattleRequestSchema, { campaignIdentifier: won!.campaignIdentifier, numBattles: 1n }), InstantBattleResponseSchema);
    conn.close();

    await page.goto(url.href);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 0, HOME_EVENTS.event);
    await ready(page, "events");
    // the groups once bound (a first visit on this origin decodes the cards' art first: as long as a screen's load)
    await expect.poll(() => page.evaluate(() => window.__arcaneEvents?.groups.length ?? 0), { timeout: 120_000 }).toBeGreaterThan(0);
    const names = (await page.evaluate(() => window.__arcaneEvents!.groups))!;
    const contests = names.flatMap((n, i) => (/CONTEST/.test(n) ? [i] : []));
    expect(contests.length, `a running leaderboard contest on ${GAME_EPOCH} among ${JSON.stringify(names)}`).toBeGreaterThan(0);
    // the running contest with a club board
    let withClubs = false;
    for (const at of contests) {
      const card = `${EV.groupsContent}/#${at}/${GROUP.enter}`;
      for (let i = 0; i < 20 && !((await locate(page, 0, card))?.onScreen ?? false); i++) {
        await page.mouse.move(900, 360);
        await page.mouse.down();
        await page.mouse.move(300, 360, { steps: 8 });
        await page.mouse.up();
      }
      await tap(page, 0, card);
      await ready(page, "contest");
      await expect.poll(() => page.evaluate(() => window.__arcaneContest?.tabs.length ?? 0)).toBeGreaterThan(0);
      if ((await page.evaluate(() => window.__arcaneContest!.tabs)).includes("club")) {
        withClubs = true;
        break;
      }
      await tap(page, 1, HUD_BACK);
      await ready(page, "events");
    }
    expect(withClubs, "a running contest with a club board").toBe(true);

    // the club board: a club's row opens its contributions popup
    await tap(page, 0, BOARD_TAB.club);
    await expect.poll(() => page.evaluate(() => window.__arcaneContest!.board)).toBe("club");
    await expect.poll(() => page.evaluate(() => window.__arcaneContest!.rows.length)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate((n) => window.__arcaneContest!.rows.findIndex((r) => r.name === n), club.name)).toBeGreaterThanOrEqual(0);
    const row = await page.evaluate((n) => window.__arcaneContest!.rows.findIndex((r) => r.name === n), club.name);
    const listed = club.name;
    // the clubs' rows show their badges (those whose badge item has an icon)
    const rows = await page.evaluate(() => window.__arcaneContest!.rows);
    test.info().annotations.push({ type: "club badges", description: JSON.stringify(rows.map((r) => [r.name, r.avatar])) });
    expect(rows.some((r) => r.avatar)).toBe(true);
    // the player's club's row is pinned: below the board's view, its copy stands at the board's bottom edge
    const before = (await locate(page, 0, `${LC.listContent}/#${row}/Player/Club/Level/Name/Name`))?.onScreen ?? false;
    if (!before) {
      await expect.poll(() => page.evaluate(() => window.__arcaneContest!.pinned?.[0] ?? null)).toBe("bottom");
      await snap("club_board_pinned");
    } else test.info().annotations.push({ type: "pinned", description: "the club's row is in view from the start" });
    // the club's row stands below the board's top: scrolled into view as a player does
    const name = `${LC.listContent}/#${row}/Player/Club/Level/Name/Name`;
    const board = (await locate(page, 0, LC.listViewport))!;
    await page.mouse.move(board.x, board.y);
    await expect
      .poll(async () => {
        await page.mouse.wheel(0, 600);
        return (await locate(page, 0, name))?.onScreen ?? false;
      }, { message: "the club's row scrolled into view", timeout: 60_000 })
      .toBe(true);
    // wholly in view: no copy
    await expect
      .poll(async () => {
        const pinned = await page.evaluate(() => window.__arcaneContest!.pinned?.[0] ?? null);
        if (pinned === "bottom") await page.mouse.wheel(0, 100);
        if (pinned === "top") await page.mouse.wheel(0, -100);
        return pinned;
      })
      .toBeNull();
    await snap("club_board");
    await tap(page, 0, name);
    await ready(page, "contributions");
    const shown = (await page.evaluate(() => window.__arcaneContributions!))!;
    expect(shown.club).toBe(listed);
    expect(shown.table).not.toBe("0");
    expect(asked).toEqual(["contributions"]);
    // the club's member count of the most a club holds; the rows are the server's contributions for that club and table
    const check = new Connection(url.origin);
    try {
      await check.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
      const listedClub = (await check.call("get_club", create(ClubRequestSchema, { id: shown.clubId }), ClubResponseSchema)).club!;
      expect(listedClub.name).toBe(listed);
      expect(shown.members).toBe(`${listedClub.roster.length} / 50`);
      const res = await check.call("get_event_milestone_contributions", create(GetEventMilestoneContributionsRequestSchema, { rewardTableId: BigInt(shown.table), clubId: shown.clubId }), GetEventMilestoneContributionsResponseSchema);
      expect(shown.rows.map((r) => r.name)).toEqual(res.clubMembers.map((m) => m.player?.username ?? ""));
    } finally {
      check.close();
    }
    await snap("contributions");
    await tap(page, 0, CONTRIBUTIONS.close);
    await ready(page, "contest");
    await expect.poll(() => page.evaluate(() => window.__arcaneContest!.board)).toBe("club");

    // a player's row on the contest group board: their profile
    await tap(page, 0, BOARD_TAB.personal);
    await expect.poll(() => page.evaluate(() => window.__arcaneContest!.board)).toBe("personal");
    await expect.poll(() => page.evaluate(() => window.__arcaneContest!.rows.length)).toBeGreaterThan(0);
    const first = (await page.evaluate(() => window.__arcaneContest!.rows[0]!.name))!;
    await tap(page, 0, `${LC.listContent}/#0/Player/Club/Level/Name/Name`);
    await ready(page, "profile");
    await expect.poll(() => page.evaluate(() => window.__arcaneProfile?.name ?? "")).toBe(first);
    await snap("profile");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    conn.close();
    await server.stop();
  }
});
