import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { EV, EVENT, TIER } from "../../src/screens/events-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { SQUAD } from "../../src/screens/squad-bindings";
import { fieldFullSquad, skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { dragIntoView } from "../support/still-tap";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// An event battle end to end, as a player plays it: a new account (tutorial skipped over the protocol) on a running
// arcane-server with its battle server opens SUMMONER CHALLENGES (or else LIMITED TIME EVENTS) from the home screen,
// opens events until one has a tier it can battle, taps BATTLE (the squad select), BATTLE again, plays the battle on
// auto to its result and CONTINUEs back to the tiers, which show the stars won; the server holds the same stars. Steps
// are screenshotted to test-results/e2e/events/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on that server (e.g. http://localhost:18580/play/, the battle
// server reachable as the game server hands it out); the persistent Chromium profile (ARCANE_E2E_PROFILE, default
// test-results-persistent/e2e-chromium) has the content set imported for that origin, else
// ARCANE_E2E_CONTENT_ZIP is imported into it first (tests/e2e/content.setup.ts).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = "test-results/e2e/events";
const BATTLE_TIMEOUT = 15 * 60_000;

test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the spells to give the account)");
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
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const events = (page: Page) => page.evaluate(() => window.__arcaneEvents);

test("a new account wins an event tier with auto battle, and the tiers show the stars the server holds", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 10 * 60_000);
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
    const newId = await skipTutorialFirst(page); // past the tutorial and the guide steps
    // a squad the tiers' restrictions take (a level 21+ unit filter, a full squad of five units and two spells)
    await fieldFullSquad(url.origin, newId, process.env.ARCANE_CONTENT_DIR!);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await snap(page, "home");

      // the challenges, else the limited time events: the first event with a tier the account can battle
      let found: { event: number; tier: number; name: string } | null = null;
      for (const tile of [HOME_EVENTS.challenges, HOME_EVENTS.event]) {
        await tap(page, 0, tile);
        await ready(page, "events");
        await expect.poll(async () => (await events(page))?.title ?? "").not.toBe("");
        if ((await events(page))!.level === "groups") {
          await snap(page, "event_groups");
          await tap(page, 0, `${EV.groupsContent}/#0/Right Container/Enter Button`);
          await expect.poll(async () => (await events(page))?.level).toBe("events");
        }
        await expect.poll(async () => (await events(page))?.events.length ?? 0).toBeGreaterThan(0);
        await snap(page, "events");
        const count = (await events(page))!.events.length;
        for (let i = 0; i < count && !found; i++) {
          const enter = `${EV.eventsContent}/#${i}/${EVENT.enter}`;
          await scrollTo(page, enter);
          await tap(page, 0, enter);
          await expect.poll(async () => (await events(page))?.level).toBe("tiers");
          const tiers = (await events(page))!.tiers;
          const k = tiers.findIndex((t) => t.battle && t.stars === 0);
          if (k >= 0) found = { event: i, tier: k, name: tiers[k]!.name };
          else await tap(page, 1, HUD_BACK);
          await expect.poll(async () => (await events(page))?.level).toMatch(found ? /tiers/ : /events/);
        }
        if (found) break;
        await tap(page, 1, HUD_BACK); // to the groups or home
        if ((await events(page))?.level === "groups") await tap(page, 1, HUD_BACK);
        await ready(page, "home");
      }
      expect(found, "an event tier this account can battle").not.toBeNull();
      test.info().annotations.push({ type: "tier", description: found!.name });
      const before = (await events(page))!;
      await snap(page, "tiers");

      const battleButton = `${EV.tiersContent}/#${found!.tier}/${TIER.battle}`;
      await scrollTo(page, battleButton);
      await tap(page, 0, battleButton);
      await ready(page, "squad");
      await snap(page, "squad");
      await tap(page, 0, SQUAD.battle);

      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
      await expect.poll(() => page.evaluate(() => (window.__arcaneBattle?.models ?? 0) > 0 || window.__arcaneBattle?.phase === "failed"), { timeout: 120_000 }).toBe(true);
      expect(await page.evaluate(() => window.__arcaneBattle?.phase)).toBe("battle");
      await snap(page, "battle_start");
      await turnAutoOn(page);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.hud?.auto)).toBe(true);
      await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
      const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
      await snap(page, "result");
      test.info().annotations.push({ type: "result", description: JSON.stringify(battle.result) });
      expect(battle.phase, battle.notice).toBe("result");

      // CONTINUE: back on the tiers, which show what the server recorded
      await tapContinue(page);
      await ready(page, "events");
      await expect.poll(async () => (await events(page))?.level).toBe("tiers");
      const held = await server();
      const progress = held.eventProgress.filter((p) => p.starCount > 0n);
      if (battle.result!.won) {
        expect(progress.length).toBeGreaterThan(0);
        await expect.poll(async () => (await events(page))!.tiers[found!.tier]!.stars).toBe(battle.result!.stars);
      } else {
        expect((await events(page))!.tiers[found!.tier]!.stars).toBe(0);
      }
      const after = (await events(page))!;
      test.info().annotations.push({ type: "completed", description: `${before.completed} → ${after.completed}` });
      expect(after.completed).not.toBe(before.completed);
      await snap(page, "tiers_after");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
