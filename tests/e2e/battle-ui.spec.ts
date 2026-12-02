import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import type { BattleExposed, TapRect } from "../../src/screens/battle";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_BATTLE } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { MODE, SELECT } from "../../src/screens/pvp-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";

// The battle screen's own views end to end, as a player meets them: a new account (tutorial skipped over the protocol)
// on a running arcane-server with its battle server starts its first campaign battle. The wipe covers the loading and
// goes; holding a card shows its tooltip; a card that is not ready says why; the menu stops the battle, keeps the
// damage numbers toggle, and FORFEIT asks first, then forfeits to the defeat view. Then an arena battle shows both
// players' names (after the VS view that covers its loading) and the menu does not stop it (FORFEIT says why while the battle holds it back). Steps are screenshotted to
// ARCANE_E2E_SHOTS (default test-results/e2e/battle-ui).
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on that server, started with a population to match the
// arena battle against (tools/e2e-server.sh with ARCANE_POPULATION_SEED, e.g. 7: without one the arena search finds
// nobody on a new database and the battle never starts); the persistent Chromium profile
// (ARCANE_E2E_PROFILE) has the content set imported for that origin, or ARCANE_E2E_CONTENT_ZIP is imported first.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/battle-ui";
const IMPORT_TIMEOUT = 60 * 60_000;
const BATTLE_TIMEOUT = 10 * 60_000;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server + battle server)");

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

const battle = (page: Page) => page.evaluate(() => window.__arcaneBattle as BattleExposed);
const click = (page: Page, r: TapRect | undefined) => {
  if (!r) throw new Error("nothing to tap there");
  return page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
};

/** waits for the battle to run (models in the arena) and the wipe to go */
async function battleUnderWay(page: Page): Promise<void> {
  await expect.poll(async () => (await battle(page))?.phase, { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
  await expect.poll(async () => ((await battle(page)).models ?? 0) > 0 || (await battle(page)).phase === "failed", { timeout: 120_000 }).toBe(true);
  expect((await battle(page)).phase, (await battle(page)).notice).toBe("battle");
  await expect.poll(async () => (await battle(page)).wipe, { timeout: 120_000 }).toBe("gone");
  // the HUD back after the encounter's intro (it leaves while a cinematic plays)
  await expect.poll(async () => (await battle(page)).hudShown && !(await battle(page)).cinematic, { timeout: 120_000 }).toBe(true);
}

/** opens the menu, FORFEIT (asked first, in the game's dialog), YES FORFEIT: the defeat view */
async function forfeit(page: Page, snap: (name: string) => Promise<unknown>, name: string): Promise<BattleExposed> {
  await click(page, (await battle(page)).taps.menu);
  await expect.poll(async () => (await battle(page)).menu?.forfeit).toBe(true);
  await click(page, (await battle(page)).taps.forfeit);
  await expect.poll(async () => (await battle(page)).taps.question).toBeTruthy();
  await snap(`${name}_forfeit_asked`);
  await click(page, (await battle(page)).taps.question!.yes);
  await expect.poll(async () => (await battle(page)).phase, { timeout: BATTLE_TIMEOUT, intervals: [1_000] }).toMatch(/^(result|failed)$/);
  const b = await battle(page);
  expect(b.phase, b.notice).toBe("result");
  await expect.poll(async () => (await battle(page)).wipe, { timeout: 30_000 }).toBe("gone");
  await snap(`${name}_result`);
  return battle(page);
}

test("the battle's own views: wipe, tooltip, cast alert, menu with pause and toggles, forfeit asked first; the arena shows both players", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + 2 * BATTLE_TIMEOUT + 10 * 60_000);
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
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // --- a campaign battle ---
      await tap(page, 0, HOME_BATTLE);
      await ready(page, "battle-select");
      await tap(page, 0, SELECT.adventure);
      await ready(page, "campaigns");
      const cards = await page.evaluate(() => window.__arcaneCampaigns!);
      await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${cards.findIndex((c) => !c.locked)}`);
      await ready(page, "campaign");
      const map = await page.evaluate(() => window.__arcaneCampaign!);
      const node = map.tiles.find((t) => !t.locked && t.stars === 0)!;
      // the map opens where the player marker stands: its map button scrolls to the battle's map
      await tap(page, 1, `${VIEW.mapButtons}/#${Number(node.marker.split("-")[0]) - 1}`);
      await tap(page, 0, `${WORLD.content}/${node.marker}/#0/${TILE.button}`);
      await ready(page, "node-details");
      await tap(page, 0, DETAILS.battle);
      await ready(page, "squad");
      await tap(page, 0, SQUAD.battle);

      // the wipe covers the loading, then goes when the first encounter starts
      await expect.poll(async () => (await battle(page))?.wipe, { timeout: 300_000 }).toMatch(/^(covered|out|gone)$/);
      await snap("campaign_wipe");
      await battleUnderWay(page);
      await snap("campaign_battle");

      // the player's turn: the hand shows
      await expect.poll(async () => (await battle(page)).handShown, { timeout: 120_000, intervals: [200] }).toBe(true);
      let b = await battle(page);
      // holding a card shows its tooltip; letting go casts nothing
      const card = b.taps.cards[0]!;
      await page.mouse.move(card.x + card.w / 2, card.y + card.h / 2);
      await page.mouse.down();
      await expect.poll(async () => (await battle(page)).tooltip?.name ?? "").not.toBe("");
      b = await battle(page);
      test.info().annotations.push({ type: "tooltip", description: JSON.stringify(b.tooltip) });
      expect(b.tooltip!.description).not.toMatch(/^\*|\{\d/);
      await snap("campaign_tooltip");
      await page.mouse.up();
      await expect.poll(async () => (await battle(page)).tooltip).toBeUndefined();
      expect((await battle(page)).lastTap).toBe("");

      // a card that is not ready says why
      b = await battle(page);
      const notReady = b.hud!.ready.findIndex((r) => !r);
      if (notReady >= 0) {
        await click(page, b.taps.cards[notReady]);
        await expect.poll(async () => (await battle(page)).alert ?? "").not.toBe("");
        test.info().annotations.push({ type: "alert", description: String((await battle(page)).alert) });
        await snap("campaign_alert");
      } else test.info().annotations.push({ type: "alert", description: "every card was ready: no alert to show" });

      // the menu stops the battle; the damage numbers toggle is kept
      await click(page, (await battle(page)).taps.menu);
      await expect.poll(async () => (await battle(page)).paused).toBe(true);
      b = await battle(page);
      expect(b.menu).toMatchObject({ toggles: { damageNumbers: true }, forfeit: true });
      await click(page, b.taps.toggles!.damageNumbers);
      await expect.poll(async () => (await battle(page)).menu?.toggles.damageNumbers).toBe(false);
      await snap("campaign_menu");
      await click(page, (await battle(page)).taps.resume);
      await expect.poll(async () => (await battle(page)).paused).toBe(false);
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem("arcane.prefs") ?? "{}").damageNumbers)).toBe(false);

      const lost = await forfeit(page, snap, "campaign");
      expect(lost.result!.won).toBe(false);
      await tapContinue(page);
      await ready(page, "campaign");

      // --- an arena battle: both players shown ---
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await tap(page, 0, HOME_BATTLE);
      await ready(page, "battle-select");
      await tap(page, 0, SELECT.pvp);
      await ready(page, "pvp-modes");
      await tap(page, 0, `${MODE.content}/#0/${MODE.arena}`);
      await ready(page, "squad");
      await tap(page, 0, SQUAD.battle);
      // the VS view covers the loading: both squads, the arena's league and score, the cards flying in
      await expect.poll(async () => (await battle(page))?.vs?.sides.length ?? 0, { timeout: 120_000 }).toBe(2);
      await expect.poll(async () => (await battle(page))?.vs?.sides[0]?.cards ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
      const vs = (await battle(page)).vs!;
      test.info().annotations.push({ type: "vs", description: JSON.stringify(vs) });
      expect(vs.sides[0]!.name).toBe(me.username);
      expect(vs.sides.every((x) => x.pvpStats && !x.kothStats)).toBe(true);
      await snap("arena_vs");
      await battleUnderWay(page);
      // the VS view went as the battle started
      await expect.poll(async () => (await battle(page)).vs ?? null, { timeout: 30_000 }).toBeNull();
      b = await battle(page);
      test.info().annotations.push({ type: "players", description: JSON.stringify(b.players) });
      expect(b.players!.one.name).toBe(me.username);
      expect(b.players!.two.name).not.toBe("");
      expect(b.players!.two.name).not.toBe("PLAYERNAME1234");
      await snap("arena_battle");

      // the player's own turn: the hand shows, and a ready card tapped casts (on the reticle's enemy)
      await expect
        .poll(async () => ((await battle(page)).handShown && (await battle(page)).hud!.ready.some(Boolean)) || (await battle(page)).phase !== "battle", {
          timeout: 180_000,
          intervals: [200],
          message: "the arena hand on the player's turn",
        })
        .toBe(true);
      b = await battle(page);
      test.info().annotations.push({ type: "arena turn", description: JSON.stringify({ turn: b.turn, hud: b.hud }) });
      expect(b.phase).toBe("battle");
      await snap("arena_hand");
      await click(page, b.taps.cards[b.hud!.ready.findIndex(Boolean)]);
      await expect.poll(async () => (await battle(page)).lastTap).toMatch(/^(cast|aim|spawn)$/);
      b = await battle(page);
      if (b.lastTap === "aim") {
        // an ally-targeted card: tap one of the player's units
        const ally = Object.entries(b.taps.units).find(([, u]) => !u.enemy)![1];
        await page.mouse.click(ally.x, ally.y);
        await expect.poll(async () => (await battle(page)).lastTap).toBe("cast");
      }
      test.info().annotations.push({ type: "arena cast", description: (await battle(page)).lastTap });

      // emotes: the keyboard lists the player's emotes; one sent plays in the player's bubble (the server's echo)
      expect(b.emotes).toMatchObject({ open: false, muted: false });
      await click(page, b.taps.emoteToggle);
      await expect.poll(async () => (await battle(page)).emotes?.open).toBe(true);
      b = await battle(page);
      test.info().annotations.push({ type: "emotes", description: JSON.stringify(b.emotes) });
      await snap("arena_emote_keyboard");
      if (b.emotes!.choices > 0) {
        await click(page, b.taps.emotes![0]);
        await expect.poll(async () => (await battle(page)).emotes?.local, { timeout: 30_000 }).toBe(true);
        expect((await battle(page)).emotes!.open).toBe(false);
        await snap("arena_emote_played");
      }

      // the turn timer's fuse and status effect icons, as the battle brings them
      const seen = { fuse: false, buffs: false };
      const until = Date.now() + 90_000;
      while (Date.now() < until && !(seen.fuse && seen.buffs)) {
        b = await battle(page);
        if (b.phase !== "battle") break;
        if (!seen.fuse && b.fuse) {
          seen.fuse = true;
          test.info().annotations.push({ type: "fuse", description: JSON.stringify(b.fuse) });
          await snap("arena_fuse");
        }
        if (!seen.buffs && Object.values(b.buffs).some((n) => n > 0)) {
          seen.buffs = true;
          test.info().annotations.push({ type: "buffs", description: JSON.stringify(b.buffs) });
          await snap("arena_buffs");
        }
        await page.waitForTimeout(250);
      }
      test.info().annotations.push({ type: "seen", description: JSON.stringify(seen) });

      // holding a finger on a unit with status effects opens its detail popup; a tap closes it
      b = await battle(page);
      const withEffects = Object.entries(b.buffs).find(([id, n]) => n > 0 && b.taps.units[Number(id)]);
      if (b.phase === "battle" && withEffects) {
        const at = b.taps.units[Number(withEffects[0])]!;
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await expect.poll(async () => (await battle(page)).unitPopup?.rows.length ?? 0, { timeout: 5_000 }).toBeGreaterThan(0);
        await page.mouse.up();
        b = await battle(page);
        test.info().annotations.push({ type: "unit popup", description: JSON.stringify(b.unitPopup) });
        expect(b.unitPopup!.name).not.toBe("");
        expect(b.unitPopup!.rows.every((t) => t !== "" && !t.includes("{"))).toBe(true);
        await snap("arena_unit_popup");
        await page.mouse.click(at.x, at.y);
        await expect.poll(async () => (await battle(page)).unitPopup).toBeUndefined();
      } else test.info().annotations.push({ type: "unit popup", description: "no unit with effects on screen" });
      b = await battle(page);
      await click(page, b.taps.menu);
      await expect.poll(async () => (await battle(page)).menu?.forfeit).toBe(true);
      b = await battle(page);
      expect(b.paused).toBe(false); // nothing stops a battle against another player
      // the battle may hold forfeiting back for a while: then FORFEIT cannot be pressed and says why
      test.info().annotations.push({ type: "arena forfeit", description: JSON.stringify(b.menu) });
      if (!b.menu!.forfeitPressable) expect(b.menu!.quitDisabled ?? "").not.toBe("");
      await snap("arena_menu");
      await click(page, b.taps.resume);
      await expect.poll(async () => (await battle(page)).menu).toBeUndefined();
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    const b = await page.evaluate(() => window.__arcaneBattle).catch(() => undefined);
    writeFileSync(`${SHOTS}/page.log`, [...log, `battle: ${JSON.stringify(b)}`].join("\n"));
    await context.close();
  }
});
