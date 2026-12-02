// UI motion frame by frame, as a player sees it: a button's press feedback and a popup's pop-in, each drawn at fixed
// moments (the motion clock posed at each one) and measured where the screen draws them, against the timings the
// original builds them with: a press scales the button to 1.15 over 0.25 s with an elastic ease (amplitude 1, a
// period of 0.3 of the time) and the release eases back from 1.15; a popup's window starts at 0.8 of its size and
// transparent, and over 0.5 s grows to full size (out elastic, the engine's default overshoot as its amplitude) and
// fades in (out expo). The frames are saved (ARCANE_FRAMES_OUT, default test-results/motion-frames) to look at.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server), the persistent Chromium profile with
// the content set imported for that origin (ARCANE_E2E_PROFILE).
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { SELECTOR } from "../../src/screens/campaign-bindings";
import { HOME_BATTLE, HOME_COLLECTION } from "../../src/screens/home-bindings";
import { SELECT as BATTLE_SELECT } from "../../src/screens/pvp-bindings";
import { skipTutorialFirst } from "./new-account";
import { driver } from "./drive";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

const SERVER = process.env.ARCANE_E2E_SERVER;
const PROFILE = resolve(process.env.ARCANE_E2E_PROFILE ?? "test-results-persistent/e2e-chromium");
const OUT = resolve(process.env.ARCANE_FRAMES_OUT ?? "test-results/motion-frames");

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

/** Penner's out-elastic over x in [0, 1] with amplitude `a` and period `p` (both as shares of the duration) */
function outElastic(x: number, a: number, p: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const s = a < 1 ? p / 4 : (p / (2 * Math.PI)) * Math.asin(1 / a);
  return Math.max(a, 1) * 2 ** (-10 * x) * Math.sin(((x - s) * 2 * Math.PI) / p) + 1;
}
const outExpo = (x: number) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x));

/** the times a sequence is drawn at: every 1/30 s up to `end`, and past it */
const frames = (end: number) => [...Array.from({ length: Math.round(end * 30) + 1 }, (_, i) => i / 30), end + 0.2];

interface Drawn {
  w: number;
  h: number;
  alpha: number;
  x: number;
  y: number;
}

/** node `path` of the topmost tree that draws it, posed `t` seconds into its motion */
async function posed(page: Page, path: string, t: number): Promise<Drawn> {
  await page.evaluate((s) => window.__arcaneMotion!.pose(s), t);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.waitForTimeout(300); // a headless frame of a 3D screen can take a while; the clock is stopped meanwhile
  const at = await page.evaluate((p) => {
    for (let i = 9; i >= 0; i--) {
      const l = window.__arcaneLocate?.(i, p);
      if (l?.onScreen) return l;
    }
    return null;
  }, path);
  expect(at, `${path} drawn`).not.toBeNull();
  return at!;
}

async function frame(page: Page, name: string, i: number, around: Drawn): Promise<void> {
  const pad = 0.25;
  const clip = { x: Math.max(0, around.x - around.w * (0.5 + pad)), y: Math.max(0, around.y - around.h * (0.5 + pad)), width: around.w * (1 + 2 * pad), height: around.h * (1 + 2 * pad) };
  await page.screenshot({ path: `${OUT}/${name}/${String(i).padStart(2, "0")}.png`, clip });
}

test("a button's press feedback and a popup's pop-in, frame by frame, follow the original's timings", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(`${OUT}/press`, { recursive: true });
  mkdirSync(`${OUT}/release`, { recursive: true });
  mkdirSync(`${OUT}/pop-in`, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1136, height: 540 }, deviceScaleFactor: 2 }, PROFILE);
  const page = await context.newPage();
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await ensureContent(page);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    const d = driver(page);
    await d.home();

    // the press: held on the roster button, then released
    await expect.poll(() => page.evaluate((p) => [...Array(10).keys()].some((i) => window.__arcaneLocate?.(i, p)?.onScreen), HOME_COLLECTION), { timeout: 30_000 }).toBe(true);
    // the clock stays posed from here: each change starts its settle at its start, and each frame poses it
    const rest = await posed(page, HOME_COLLECTION, 0);
    await page.mouse.move(rest.x, rest.y);
    await page.mouse.down();
    const press = frames(0.25);
    for (const [i, t] of press.entries()) {
      const at = await posed(page, HOME_COLLECTION, t);
      await frame(page, "press", i, rest);
      expect(at.w / rest.w, `pressed scale at ${t.toFixed(3)} s`).toBeCloseTo(1 + 0.15 * outElastic(t / 0.25, 1, 0.3), 2);
    }
    // the pointer leaves the button (released over it, the tap would open the roster): it eases back from the press
    // scale as a release does
    await page.mouse.move(rest.x, rest.y - rest.h * 2, { steps: 4 });
    await page.mouse.up();
    for (const [i, t] of press.entries()) {
      const at = await posed(page, HOME_COLLECTION, t);
      await frame(page, "release", i, rest);
      expect(at.w / rest.w, `released scale at ${t.toFixed(3)} s`).toBeCloseTo(1.15 - 0.15 * outElastic(t / 0.25, 1, 0.3), 2);
    }
    await page.evaluate(() => window.__arcaneMotion!.release());

    // the pop-in: a locked campaign's requirements popup
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await d.home();
    await d.tap(HOME_BATTLE);
    await d.ready("battle-select");
    await d.tap(BATTLE_SELECT.adventure);
    await d.ready("campaigns");
    // the clock posed before the tap: the pop-in starts at its start and waits there for each frame's pose
    await page.evaluate(() => window.__arcaneMotion!.pose(0));
    await d.tap(`${SELECTOR.cards}/Viewport/Content/#1`);
    const WINDOW = "Overlay Canvas/Locked Reasons Popup";
    await expect.poll(() => page.evaluate((p) => [...Array(10).keys()].some((i) => window.__arcaneLocate?.(i, p)?.onScreen), WINDOW), { timeout: 30_000 }).toBe(true);
    // each frame from the pop-in's start (a pose never goes back past a finished tween); the last is past its end
    const frameTimes = frames(0.5);
    const drawn: Drawn[] = [];
    for (const [i, t] of frameTimes.entries()) {
      const at = await posed(page, WINDOW, t);
      drawn.push(at);
      await frame(page, "pop-in", i, { ...at, w: at.w * 1.3, h: at.h * 1.3 });
    }
    const full = drawn.at(-1)!;
    for (const [i, t] of frameTimes.entries()) {
      expect(drawn[i]!.w / full.w, `window scale at ${t.toFixed(3)} s`).toBeCloseTo(0.8 + 0.2 * outElastic(t / 0.5, 1.70158, 0.3), 2);
      expect(drawn[i]!.alpha / full.alpha, `window alpha at ${t.toFixed(3)} s`).toBeCloseTo(outExpo(t / 0.5), 2);
    }
    await page.evaluate(() => window.__arcaneMotion!.release());
  } finally {
    await context.close();
  }
});
