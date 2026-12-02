import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { GetScheduledEventsRequestSchema, GetScheduledEventsResponseSchema, PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, TowerStatusRequestSchema, TowerStatusResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { EV, EVENT } from "../../src/screens/events-bindings";
import { HUD_BACK, HUD_HOME } from "../../src/screens/home-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { HOME_TOWER } from "../../src/screens/home-tower";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SQUAD } from "../../src/screens/squad-bindings";
import { MILESTONE, MILESTONE_ITEM, SELECT, TOWER } from "../../src/screens/towers-bindings";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { DIALOG } from "../../src/screens/guide-dialog";
import { INSTANT_REWARDS } from "../../src/screens/instant-battle-rewards";
import { LC } from "../../src/screens/leaderboard-bindings";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { dragIntoView } from "../support/still-tap";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// A tower floor end to end, as a player plays it: a new account (tutorial skipped over the protocol) on a running
// arcane-server with its battle server opens the Tower tile from home, the first Tower of Endurance, the current
// floor's details, BATTLE (the squad select), BATTLE again, plays the battle on auto to its result and CONTINUEs back
// to the tower, which shows what the server holds (the floor reached; the heroes' kept health in the squad select).
// Then the limited time events: a tower event's map opens its tower, whose milestones open and claim what they can.
// Steps are screenshotted to test-results/e2e/towers/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on that server with its admin API on (raises the account to
// the tower's level; password-less on a loopback-bound server, else ARCANE_E2E_ADMIN_PASSWORD); the persistent Chromium profile
// (ARCANE_E2E_PROFILE, default test-results-persistent/e2e-chromium) has the content set imported for that origin, else
// ARCANE_E2E_CONTENT_ZIP is imported into it first (tests/e2e/content.setup.ts).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/towers";
const BATTLE_TIMEOUT = 15 * 60_000;
/** the Tower tile's lockable feature level (TOWER, v29 set) */
const TOWER_LEVEL = 22;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server + battle server)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

/** Drags the shown list until node `path` of tree 0 stands still on screen (dragIntoView). */
const scrollTo = (page: Page, path: string) => dragIntoView(page, 0, path);

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const towers = (page: Page) => page.evaluate(() => window.__arcaneTowers);

test("a new account fights a tower floor with auto battle; the tower and the squad select show what the server keeps", async ({ browserName }) => {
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
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      // the Tower tile opens at its lockable feature's level (22 in the v29 set): below it home neither asks for the
      // tower's status nor shows its progress, as the game's home does
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      await (await admin(url.origin, "towers-e2e")).level(me.id, TOWER_LEVEL);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.tower ?? null), { timeout: 60_000 }).not.toBeNull();
      test.info().annotations.push({ type: "home tile", description: String(await page.evaluate(() => window.__arcaneHome?.tower)) });
      await snap(page, "home");

      // the tower select: five towers of endurance, the first open
      await tap(page, 0, HOME_TOWER.tile);
      await ready(page, "towers");
      await expect.poll(async () => (await towers(page))?.select?.names.length ?? 0).toBeGreaterThan(0);
      const select = (await towers(page))!.select!;
      test.info().annotations.push({ type: "select", description: JSON.stringify(select) });
      await snap(page, "tower_select");

      await tap(page, 0, `${SELECT.content}/#0`);
      await ready(page, "tower");
      await expect.poll(async () => (await towers(page))?.tower?.details?.title ?? "").not.toBe("");
      await page.waitForTimeout(1500); // the scene's first frames
      const view = (await towers(page))!.tower!;
      test.info().annotations.push({ type: "tower", description: JSON.stringify({ title: view.title, floors: view.floors, details: view.details }) });
      expect(view.floors[0]!.shown).toBe(true);
      await snap(page, "tower_floor_details");

      // a drag climbs the camera
      const t0 = view.time;
      await page.mouse.move(300, 300);
      await page.mouse.down();
      await page.mouse.move(300, 600, { steps: 8 });
      await page.mouse.up();
      await expect.poll(async () => (await towers(page))!.tower!.time).toBeGreaterThan(t0);
      await snap(page, "tower_climbed");
      await page.mouse.move(300, 600);
      await page.mouse.down();
      await page.mouse.move(300, 300, { steps: 8 });
      await page.mouse.up();

      await tap(page, 1, DETAILS.battle);
      await ready(page, "squad");
      await snap(page, "squad");
      await tap(page, 0, SQUAD.battle);

      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
      expect(await page.evaluate(() => window.__arcaneBattle?.phase), await page.evaluate(() => window.__arcaneBattle?.notice ?? "")).toBe("battle");
      await snap(page, "battle_start");
      await turnAutoOn(page);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
      const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
      await snap(page, "result");
      test.info().annotations.push({ type: "result", description: JSON.stringify(battle.result) });
      expect(battle.phase, battle.notice).toBe("result");

      // CONTINUE: back on the tower, which shows the server's status
      await tapContinue(page);
      await ready(page, "tower");
      const towerId = select && (await conn.call("tower_status", create(TowerStatusRequestSchema, {}), TowerStatusResponseSchema)).statuses[0]!;
      const held = towerId;
      test.info().annotations.push({ type: "server status", description: JSON.stringify({ currentNode: String(held.currentNode), states: held.unitStates.map((u) => [String(u.definitionId), u.isEnemy, u.isAlive, u.healthPercent.toFixed(2)]) }) });
      await expect.poll(async () => (await towers(page))?.tower?.floors[1]?.locked).toBe(held.currentNode < 1n);
      if (battle.result!.won) expect(held.currentNode).toBe(1n);
      else expect(held.unitStates.some((u) => u.isEnemy && u.healthPercent < 1)).toBe(true);
      await page.waitForTimeout(1500);
      await snap(page, "tower_after");

      // the squad select shows the heroes' kept health (a fallen hero cannot join); with every hero down BATTLE says so
      await expect.poll(async () => (await towers(page))?.tower?.details?.title ?? "").not.toBe("");
      await tap(page, 1, DETAILS.battle);
      const everyHeroDown = held.unitStates.filter((u) => !u.isEnemy && u.definitionId).every((u) => !u.isAlive);
      if (everyHeroDown) {
        await expect.poll(async () => (await towers(page))?.notice ?? "").toBe("ALL OF YOUR CHARACTERS HAVE BEEN DEFEATED");
        await snap(page, "all_down");
      } else {
        await ready(page, "squad");
        await snap(page, "squad_after");
        await tap(page, 2, HUD_BACK);
        await ready(page, "tower");
      }
      await tap(page, 2, HUD_HOME);
      await ready(page, "home");

      // a tower event among the limited time events, when the server serves one now
      const sched = await conn.call("get_scheduled_events", create(GetScheduledEventsRequestSchema, {}), GetScheduledEventsResponseSchema);
      const tower = sched.towerEvents[0];
      test.info().annotations.push({ type: "tower event", description: tower ? `${tower.contentId} (${tower.maps.length} maps)` : "none served now" });
      if (tower) {
        await tap(page, 0, HOME_EVENTS.event);
        await ready(page, "events");
        await expect.poll(async () => (await page.evaluate(() => window.__arcaneEvents))?.title ?? "").not.toBe("");
        // the groups as the screen orders them (sort order), the tower's among them
        const order = [...sched.eventGroups].sort((x, y) => (x.sortOrder < y.sortOrder ? -1 : x.sortOrder > y.sortOrder ? 1 : x.contentId < y.contentId ? -1 : 1));
        const shown = order.filter((g) => sched.scheduledEvents.some((e) => e.eventGroupId === g.contentId) || sched.towerEvents.some((t) => t.eventGroupId === g.contentId));
        const g = shown.findIndex((x) => x.contentId === tower.eventGroupId);
        await scrollTo(page, `${EV.groupsContent}/#${g}/Right Container/Enter Button`);
        await tap(page, 0, `${EV.groupsContent}/#${g}/Right Container/Enter Button`);
        await expect.poll(async () => (await page.evaluate(() => window.__arcaneEvents))?.level).toBe("events");
        const k = sched.scheduledEvents.filter((e) => e.eventGroupId === tower.eventGroupId).length; // the first map's card follows the group's events
        await snap(page, "tower_event_maps");
        await scrollTo(page, `${EV.eventsContent}/#${k}/${EVENT.enter}`);
        await tap(page, 0, `${EV.eventsContent}/#${k}/${EVENT.enter}`);
        await ready(page, "tower");
        await page.waitForTimeout(1500);
        await snap(page, "tower_event");
        // AUTO COMPLETE (when the account can pay for it): asks first, then says the tower is won and opens the
        // instant battle rewards popup over the tower (trees: view, details, header, alert, popup); CONTINUE closes it
        if (await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, TOWER.autoComplete)) {
          await tap(page, 0, TOWER.autoComplete);
          const asked = await expect
            .poll(async () => (await towers(page))?.tower?.dialog ?? null, { timeout: 5000 })
            .not.toBeNull()
            .then(() => true)
            .catch(() => false); // not enough of the cost item: the refusal instead
          if (asked) {
            await tap(page, 3, DIALOG.confirm);
            await expect.poll(async () => (await towers(page))?.tower?.rewards ?? null).toMatchObject({ rebattle: false });
            expect((await towers(page))!.tower!.rewards!.rewards.length).toBeGreaterThan(0);
            await snap(page, "tower_event_auto_rewards");
            await tap(page, 4, INSTANT_REWARDS.done);
            await expect.poll(async () => (await towers(page))?.tower?.rewards ?? null).toBeNull();
          }
        }
        // the progression chest, claimable once the tower was completed often enough: its tap opens the chest in the
        // scene and its rewards show in the pack opening a moment later
        if (await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, TOWER.chest)) {
          await tap(page, 0, TOWER.chest);
          await snap(page, "tower_chest_opening");
          await ready(page, "pack-opening");
          await expect.poll(async () => (await page.evaluate(() => window.__arcanePack))?.granted.length ?? 0).toBeGreaterThan(0);
          await snap(page, "tower_chest_rewards");
        }
        if (await page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, TOWER.milestone)) {
          await tap(page, 0, TOWER.milestone);
          await ready(page, "milestones");
          await expect.poll(async () => (await towers(page))?.milestones?.rows.length ?? 0).toBeGreaterThan(0);
          const ms = (await towers(page))!.milestones!;
          test.info().annotations.push({ type: "milestones", description: JSON.stringify(ms) });
          await snap(page, "milestones");
          const c = ms.rows.findIndex((r) => r.claimable);
          if (c >= 0) {
            await tap(page, 0, `Overlay Canvas/Personal Rewards/Scroll View Canvas/Scroll View/Viewport/Content/#${c}/${MILESTONE_ITEM.claim}`);
            await expect.poll(async () => (await towers(page))?.milestones?.rows[c]?.claimed).toBe(true);
            await snap(page, "milestone_claimed");
          }
        }
      }
      // a leaderboard contest among the events (when one runs): MILESTONES opens its milestone rewards
      if (sched.lcDefinitions.length) {
        await page.goto(url.href);
        await page.getByRole("button", { name: "Connect" }).click();
        await ready(page, "home");
        await tap(page, 0, HOME_EVENTS.event);
        await ready(page, "events");
        const order = [...sched.eventGroups].sort((x, y) => (x.sortOrder < y.sortOrder ? -1 : x.sortOrder > y.sortOrder ? 1 : x.contentId < y.contentId ? -1 : 1));
        const groups = order.filter((g) => sched.scheduledEvents.some((e) => e.eventGroupId === g.contentId) || sched.towerEvents.some((t) => t.eventGroupId === g.contentId)).length;
        await scrollTo(page, `${EV.groupsContent}/#${groups}/Right Container/Enter Button`);
        await tap(page, 0, `${EV.groupsContent}/#${groups}/Right Container/Enter Button`);
        await ready(page, "contest");
        await tap(page, 0, LC.milestones);
        await ready(page, "milestones");
        await expect.poll(async () => (await towers(page))?.milestones?.rows.length ?? 0).toBeGreaterThan(0);
        await snap(page, "contest_milestones");
        // the info button: how contest milestones work (the contest's own title and text); a tap closes it
        await tap(page, 0, MILESTONE.info);
        await expect.poll(async () => (await towers(page))?.info?.title ?? "").not.toBe("");
        await snap(page, "contest_milestone_info");
        await tap(page, 0, MILESTONE.info);
        await expect.poll(async () => (await towers(page))?.info ?? null).toBeNull();
      }
      const server = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      test.info().annotations.push({ type: "player level", description: String(server.level) });
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
