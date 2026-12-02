import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { VICTORY } from "../../src/screens/battle-result";
import { DIALOG } from "../../src/screens/guide-dialog";
import { BUBBLE, POINTER } from "../../src/screens/guide-runner";
import { SKIP } from "../../src/screens/tutorial";
import { HOME_BATTLE, HOME_COLLECTION } from "../../src/screens/home-bindings";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { HOME_INBOX, HOME_QUESTS } from "../../src/screens/home-quests";
import { HOME_PROFILE, HOME_SOCIAL } from "../../src/screens/home-social";
import { HOME_TOWER } from "../../src/screens/home-tower";
import { HOME_STORE } from "../../src/screens/store-bindings";
import { HOME_KOTH } from "../../src/screens/home-koth";
import { skipTutorialFirst } from "./new-account";
import { create, toBinary } from "@bufbuild/protobuf";
import { DismissContextualMessageRequestSchema, DismissContextualMessageResponseSchema, PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { admin } from "./admin";
import { anonIdKey } from "../../src/screens/connect";
import { NAME_PROMPT } from "../../src/screens/name-prompt";
import { AgeGateStatus } from "../../src/gen/serverproto_pb";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The first-time experience end to end, as a new player meets it, on a running arcane-server with its battle server:
//
// 1. a new account goes straight into the tutorial battle (no home first), plays it (on auto) to the victory view,
//    which offers SKIP TUTORIAL; SKIP TUTORIAL asks first, CANCEL keeps the result; asked again, CONFIRM SKIP? skips
//    on the server, says so, and OK goes home, where the guide's message for players past the tutorial shows;
// 2. a second new account plays the battle and CONTINUEs: home shows the tutorial's first guide message (a bubble),
//    OK leads to the next step, a pointer at the store button that holds back every other tap; tapping the store
//    button opens the store and the guide goes on.
// Steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on that server; the persistent Chromium profile
// (ARCANE_E2E_PROFILE) has the content set imported for that origin, or ARCANE_E2E_CONTENT_ZIP is imported first.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/tutorial";
const IMPORT_TIMEOUT = 30 * 60_000;
const BATTLE_TIMEOUT = 15 * 60_000;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server + battle server)");

async function locate(page: Page, tree: number, path: string) {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  return (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
}
async function tap(page: Page, tree: number, path: string): Promise<void> {
  const at = await locate(page, tree, path);
  await page.mouse.click(at.x, at.y);
}
const battle = (page: Page) => page.evaluate(() => window.__arcaneBattle);
const resultState = async (page: Page) => ((await battle(page))!.result as Record<string, unknown>).state;

/** taps SKIP TUTORIAL until the result asks (its buttons come in after the victory's own entrance and take no tap before) */
async function askSkip(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        if ((await resultState(page)) === "result") await tap(page, 0, SKIP.button);
        return resultState(page);
      },
      { timeout: 60_000, intervals: [1_000], message: "SKIP TUTORIAL asks" },
    )
    .toBe("asking");
}
const guide = (page: Page) => page.evaluate(() => window.__arcaneGuide ?? null);

async function newAccount(page: Page): Promise<void> {
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  await page.goto(url.href);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await ensureContent(page);
  await page.getByRole("button", { name: "Connect" }).click();
}

/**
 * The tutorial battle's guide, followed until the battle ends: each message's tap (its button, its pointer's target);
 * between messages the battle plays (a hand card the guide asks for is offered by the next pointer). Returns the
 * message ids seen. AUTO is not tapped: a guide message over the battle holds it back.
 */
async function followBattleGuide(page: Page, onMessage: (g: NonNullable<NonNullable<Awaited<ReturnType<typeof battle>>>["guide"]>) => Promise<void> = async () => {}): Promise<string[]> {
  const seen: string[] = [];
  const deadline = Date.now() + BATTLE_TIMEOUT;
  while ((await battle(page))?.phase === "battle" && Date.now() < deadline) {
    const g = (await battle(page))?.guide;
    if (!g?.tapAt || (g.kind === "pointer" && !g.pointing)) {
      await page.waitForTimeout(250);
      continue;
    }
    if (!seen.includes(g.id)) seen.push(g.id);
    await onMessage(g);
    await page.mouse.click(g.tapAt.x, g.tapAt.y);
    await page.waitForTimeout(300);
  }
  return seen;
}

/** the tutorial battle starts at once after login and is played to its result, its guide followed */
async function playTutorialBattle(page: Page, snap: (n: string) => Promise<unknown>, name: string): Promise<void> {
  const failed = page.locator(".screen.tutorial .status", { hasText: /^Could not/ });
  await expect.poll(async () => ((await failed.count()) ? `failed: ${await failed.innerText()}` : ((await battle(page))?.phase ?? "")), { timeout: 300_000 }).toMatch(/^(battle|failed.*)$/);
  expect(await failed.count(), (await failed.count()) ? await failed.innerText() : "").toBe(0);
  expect(await page.locator(".screen.home").count()).toBe(0); // no home before the tutorial
  await snap(`${name}_battle`);
  // the battle's opening messages hold every other tap back: each is followed, then AUTO plays the battle out (auto
  // battle drops the messages still to come)
  await expect
    .poll(
      async () => {
        const b = await battle(page);
        if (!b || b.auto || b.phase !== "battle") return true;
        const g = b.guide;
        if (g?.tapAt && !(g.kind === "pointer" && !g.pointing)) await page.mouse.click(g.tapAt.x, g.tapAt.y);
        else if (b.taps.auto) await page.mouse.click(b.taps.auto.x + b.taps.auto.w / 2, b.taps.auto.y + b.taps.auto.h / 2);
        return false;
      },
      { timeout: 300_000, intervals: [1_000], message: "the opening messages followed and auto battle on" },
    )
    .toBe(true);
  await expect.poll(async () => (await battle(page))?.phase, { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
  const b = (await battle(page))!;
  expect(b.phase, b.notice).toBe("result");
  await expect.poll(async () => (await battle(page))?.wipe, { timeout: 30_000 }).toBe("gone");
}

test("a new account: the tutorial battle first, SKIP TUTORIAL asked and done; another CONTINUEs into the guide", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + 2 * BATTLE_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    // --- 1: skip ---
    await newAccount(page);
    await playTutorialBattle(page, snap, "skip");
    let r = (await battle(page))!.result as Record<string, unknown>;
    test.info().annotations.push({ type: "victory", description: JSON.stringify(r) });
    expect(r).toMatchObject({ won: true, skip: true, state: "result" });
    await snap("victory_skip_offered");

    await askSkip(page);
    await snap("skip_asked");
    await tap(page, 1, DIALOG.cancel);
    await expect.poll(async () => ((await battle(page))!.result as Record<string, unknown>).state).toBe("result");
    await askSkip(page);
    await tap(page, 1, DIALOG.confirm);
    await expect.poll(async () => ((await battle(page))!.result as Record<string, unknown>).state, { timeout: 60_000 }).toBe("skipped");
    r = (await battle(page))!.result as Record<string, unknown>;
    test.info().annotations.push({ type: "skipped", description: JSON.stringify(r) });
    await snap("skip_done");
    await tap(page, 1, DIALOG.confirm);
    await expect(page.locator('.screen.home[data-ready="true"]')).toBeVisible({ timeout: 180_000 });
    await expect.poll(() => guide(page), { timeout: 60_000 }).not.toBeNull();
    const after = (await guide(page))!;
    test.info().annotations.push({ type: "guide after skip", description: JSON.stringify(after) });
    await page.waitForTimeout(1_000); // the home world's first frames
    await snap("home_after_skip_guide");

    // --- 2: continue ---
    await newAccount(page);
    await playTutorialBattle(page, snap, "continue");
    r = (await battle(page))!.result as Record<string, unknown>;
    expect(r).toMatchObject({ won: true });
    // CONTINUE takes taps once the victory's buttons have come in
    await expect
      .poll(
        async () => {
          if ((await battle(page))?.phase === "result") await tap(page, 0, VICTORY.continue);
          return page.locator('.screen.home[data-ready="true"]').count();
        },
        { timeout: 180_000, intervals: [2_000], message: "CONTINUE goes home" },
      )
      .toBe(1);
    await expect.poll(async () => (await guide(page))?.kind ?? null, { timeout: 60_000 }).toBe("bubble");
    const first = (await guide(page))!;
    test.info().annotations.push({ type: "first guide step", description: JSON.stringify(first) });
    await page.waitForTimeout(1_000);
    await snap("home_first_guide_bubble");
    await tap(page, first.tree, BUBBLE.ok);
    await expect.poll(async () => (await guide(page))?.kind ?? null, { timeout: 60_000 }).toBe("pointer");
    const pointer = (await guide(page))!;
    test.info().annotations.push({ type: "pointer", description: JSON.stringify(pointer) });
    expect(pointer.group).not.toBe(first.group);
    await page.waitForTimeout(500);
    await snap("home_pointer_at_store");
    // a tap elsewhere is held back: still home, the pointer still shows
    await page.mouse.click(640, 700);
    await page.waitForTimeout(500);
    expect((await guide(page))?.group).toBe(pointer.group);
    expect(await page.locator(".screen.home").count()).toBe(1);
    // the pointed-at store button (under the pointer): the store opens
    await tap(page, pointer.tree, POINTER.pointer);
    await expect(page.locator(".screen.store")).toBeVisible({ timeout: 120_000 });
    await page.waitForTimeout(1_500);
    await snap("store_after_pointer");
    expect(errors.filter((e) => !/favicon|404/.test(e))).toEqual([]);
  } finally {
    await context.close();
  }
});

/** the home tiles a player at level 1 can open (tree 0 of home), and the screen each opens */
const TILES: [string, string][] = [
  [HOME_COLLECTION, "roster"],
  [HOME_STORE, "store"],
  [HOME_BATTLE, "battle-select"],
  [HOME_INBOX, "inbox"],
  [HOME_QUESTS.tile, "quests"],
  [HOME_TOWER.tile, "towers"],
  [HOME_EVENTS.challenges, "events"],
  [HOME_EVENTS.event, "events"],
  [HOME_SOCIAL, "clubs"],
  [HOME_PROFILE, "profile"],
];

test("an account that skipped the tutorial: home points at DAILY QUESTS and holds other taps back until followed; then every home tile opens", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page, { keepGuide: true });
    const connect = async () => {
      await page.reload();
      await ensureContent(page);
      await page.getByRole("button", { name: "Connect" }).click();
      await expect(page.locator('.screen.home[data-ready="true"]')).toBeVisible({ timeout: 180_000 });
    };
    await connect();
    await expect.poll(async () => (await guide(page))?.kind ?? null, { timeout: 60_000 }).toBe("pointer");
    const pointer = (await guide(page))!;
    test.info().annotations.push({ type: "after skip", description: JSON.stringify(pointer) });
    await page.waitForTimeout(1_000); // placed and kept inside the screen over the next frames
    const shown = (await guide(page))!;
    test.info().annotations.push({ type: "pointer bubble", description: JSON.stringify({ bubble: shown.bubble, screen: shown.screen }) });
    expect(shown.pointing).toBe(true);
    // the whole text bubble on screen
    expect(shown.bubble!.y).toBeGreaterThanOrEqual(shown.screen!.y - 1);
    expect(shown.bubble!.y + shown.bubble!.h).toBeLessThanOrEqual(shown.screen!.y + shown.screen!.h + 1);
    expect(shown.bubble!.x).toBeGreaterThanOrEqual(shown.screen!.x - 1);
    expect(shown.bubble!.x + shown.bubble!.w).toBeLessThanOrEqual(shown.screen!.x + shown.screen!.w + 1);
    await page.screenshot({ path: `${SHOTS}/20_skipped_home_pointer.png` });
    // held back: COLLECTION does nothing while the pointer shows
    await tap(page, 0, HOME_COLLECTION);
    await page.waitForTimeout(1_000);
    expect(await page.locator(".screen.home").count()).toBe(1);
    // followed: DAILY QUESTS opens the quests and the step is done on the server
    await tap(page, 0, HOME_QUESTS.tile);
    await expect(page.locator(".screen.quests")).toBeVisible({ timeout: 60_000 });
    expect(await guide(page)).toBeNull();
    const opened: string[] = [];
    for (const [path, screen] of TILES) {
      await connect();
      await page.waitForTimeout(500);
      expect(await guide(page), `no guide step on home before ${screen}`).toBeNull();
      await tap(page, 0, path);
      await expect(page.locator(`.screen.${screen}`), `${path} opens ${screen}`).toBeVisible({ timeout: 60_000 });
      opened.push(screen);
    }
    test.info().annotations.push({ type: "tiles opened", description: opened.join(", ") });
    await page.screenshot({ path: `${SHOTS}/21_last_tile_opened.png` });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

/** the tournament's guide steps: a bubble, a pointer at the tile, a dialog in the lobby, a tap-anywhere pointer */
const KOTH_GROUP = 1682175146026236n;

test("the tournament's guide: a dialog step goes on with its button, a tap-anywhere pointer with any tap", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    const anonId = await skipTutorialFirst(page, { keepGuide: true });
    // the tournament opens at level 11: every other guide step followed over the protocol, the tournament's kept
    const conn = new Connection(url.origin);
    const { publicId } = await conn.login(anonId);
    try {
      await (await admin(url.origin, "tutorial-e2e")).post(`players/${publicId}/level`, { level: 11 });
      let quiet = 0;
      for (let round = 0; round < 20 && quiet < 2; round++) {
        const ids = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.unlockedContextualMessageGroupIds.filter((id) => id !== KOTH_GROUP);
        quiet = ids.length ? 0 : quiet + 1;
        for (const id of ids) await conn.call("dismiss_contextual_message", create(DismissContextualMessageRequestSchema, { messageGroupId: id }), DismissContextualMessageResponseSchema);
      }
      const held = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.unlockedContextualMessageGroupIds;
      expect(held).toContain(KOTH_GROUP);
    } finally {
      conn.close();
    }
    await page.reload();
    await ensureContent(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(page.locator('.screen.home[data-ready="true"]')).toBeVisible({ timeout: 180_000 });

    // home: the bubble, then the pointer at the tournament's tile
    await expect.poll(async () => (await guide(page))?.group ?? null, { timeout: 60_000 }).toBe(String(KOTH_GROUP));
    expect((await guide(page))!.kind).toBe("bubble");
    await tap(page, (await guide(page))!.tree, BUBBLE.ok);
    await expect.poll(async () => (await guide(page))?.kind ?? null).toBe("pointer");
    await expect.poll(async () => (await guide(page))?.pointing ?? false, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/29_koth_pointer.png` });
    await tap(page, 0, HOME_KOTH.tile);
    await expect(page.locator(".screen.koth")).toBeVisible({ timeout: 120_000 });
    // the lobby: a dialog; a tap beside its button is held back, its button goes on
    await expect.poll(async () => (await guide(page))?.kind ?? null, { timeout: 60_000 }).toBe("dialog");
    const dialog = (await guide(page))!;
    test.info().annotations.push({ type: "dialog", description: JSON.stringify(dialog) });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/30_koth_dialog.png` });
    await page.mouse.click(20, 700);
    await page.waitForTimeout(300);
    expect((await guide(page))!.index).toBe(dialog.index);
    await tap(page, dialog.tree, DIALOG.confirm);
    // then a pointer that any tap follows (and takes)
    await expect.poll(async () => (await guide(page))?.index ?? -1).toBe(dialog.index + 1);
    const anywhere = (await guide(page))!;
    expect(anywhere.kind).toBe("pointer");
    await expect.poll(async () => (await guide(page))?.pointing ?? false, { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/31_koth_tap_anywhere.png` });
    await page.mouse.click(640, 700);
    await expect.poll(async () => (await guide(page))?.index ?? null, { timeout: 30_000 }).not.toBe(anywhere.index);
    expect(await page.locator(".screen.koth").count()).toBe(1); // the tap was taken: still the lobby
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("the tutorial battle's guide messages: each shows over the battle (a pointer holds other taps back) and following it goes on, to the victory", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + BATTLE_TIMEOUT + 5 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 50;
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const snap = (name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    await newAccount(page);
    await expect.poll(async () => (await battle(page))?.phase ?? "", { timeout: 300_000 }).toBe("battle");
    const shown: string[] = [];
    const seen = await followBattleGuide(page, async (g) => {
      if (!shown.includes(g.id)) {
        shown.push(g.id);
        test.info().annotations.push({ type: `guide ${g.id}`, description: JSON.stringify(g) });
        await snap(`battle_guide_${g.id}`);
      }
      if (g.kind === "pointer" && !g.target?.startsWith("unit:") && g.target !== "*health_bar") {
        // a tap away from the target is held back while the pointer shows
        const auto = (await battle(page))!.taps.auto;
        if (auto && g.target !== "*auto_toggle") {
          await page.mouse.click(auto.x + auto.w / 2, auto.y + auto.h / 2);
          expect((await battle(page))?.guide?.id).toBe(g.id);
          expect((await battle(page))?.hud?.auto).toBe(false);
        }
      }
    });
    test.info().annotations.push({ type: "messages seen", description: seen.join(", ") });
    expect(seen.length).toBeGreaterThan(2);
    await expect.poll(async () => (await battle(page))?.phase, { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toBe("result");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("the name prompt: asked for by the server, the screen entered next (home after login) gives way to it; OK with a valid name renames the player and goes home", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(IMPORT_TIMEOUT + 10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    // the server asks for the prompt (as its tutorial step does)
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const p = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    conn.close();
    p.ageGateStatus = AgeGateStatus.NEEDS_TO_SEE_AGE_GATE;
    const a = await admin(url.origin, "name-prompt-e2e");
    await page.goto("about:blank");
    await expect.poll(() => a.merge(p.id, toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { player: p }))), { timeout: 60_000 }).toBe(200);
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    // the first screen after login (home) gives way to the prompt at once, as any screen entered while it is due
    await expect(page.locator(".screen.name-prompt")).toBeVisible({ timeout: 180_000 });
    await expect.poll(() => page.evaluate(() => window.__arcaneNamePrompt?.name ?? null)).toBe(p.username.slice(0, 14));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/70_name_prompt.png` });
    // a short name: the warning, OK greyed
    await tap(page, 0, NAME_PROMPT.input);
    await page.locator("input.view-input").fill("ab");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.__arcaneNamePrompt?.valid)).toBe(false);
    await page.screenshot({ path: `${SHOTS}/71_name_prompt_invalid.png` });
    const name = `Tester${Date.now() % 100000}`;
    await tap(page, 0, NAME_PROMPT.input);
    await page.locator("input.view-input").fill(`${name} <`);
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.__arcaneNamePrompt?.name)).toBe(name);
    await tap(page, 0, NAME_PROMPT.accept);
    await expect(page.locator('.screen.home[data-ready="true"]')).toBeVisible({ timeout: 60_000 });
    const c2 = new Connection(url.origin);
    await c2.login(anonId);
    const after = (await c2.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    c2.close();
    expect(after.username).toBe(name);
    expect(after.ageGateStatus).toBe(AgeGateStatus.PASSED_AGE_GATE);
    // the prompt is not asked again
    await tap(page, 0, HOME_COLLECTION);
    await expect(page.locator(".screen.roster")).toBeVisible({ timeout: 60_000 });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
