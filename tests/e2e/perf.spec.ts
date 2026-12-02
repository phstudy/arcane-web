import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { chromium, expect, test, type Page } from "@playwright/test";
import type { PerfEntry } from "../../src/content/perf";
import { BattleLib_BootstrapSchema, BattleLib_UpdateResultListSchema, type BattleLib_UpdateResult } from "../../src/gen/serverproto_pb";
import { SELECTOR, TILE, VIEW, WORLD } from "../../src/screens/campaign-bindings";
import { INVENTORY } from "../../src/screens/collection-bindings";
import { HOME_BATTLE, HOME_COLLECTION, HUD_BACK } from "../../src/screens/home-bindings";
import { DETAILS } from "../../src/screens/node-details-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { parseRecording } from "../support/battle-recording";
import { HOME_CLUB_WAR } from "../../src/screens/home-club-war";
import { PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { joinClub } from "./club";
import { devPort } from "../../tools/dev-server.ts";
import { ensureContent } from "../support/content";
import { passTitleWhenShown } from "../support/title";
import { withGpu } from "../support/gpu";

// The performance profile (not a pass / fail test): the real client in desktop Chromium over the real content set,
// timed as a player meets it. Each step's wall time, the asset calls and bundle loads it caused (window.__arcanePerf:
// round trips, worker time, read and decode per bundle), frame times of the home world, the main thread's heap.
// Written as JSON to ARCANE_PERF_OUT (default test-results/perf/profile.json) for the report.
//
// Opt-in, desktop Chromium only:
//   app: ARCANE_PERF_SERVER, the client's /play/ address on a running arcane-server (no battle server needed); the
//        browser profile ARCANE_PERF_PROFILE (default test-results-persistent/perf-chromium) keeps the imported set,
//        else ARCANE_E2E_CONTENT_ZIP is imported first and timed (a new profile folder measures the import).
//   battle: ARCANE_CONTENT_DIR and ARCANE_BATTLE_RECORDING (tools/record-battle.mjs): the battle test page (dev
//        server ARCANE_PERF_DEV, default the test's own) loads a recorded battle over the real set and times its load
//        and its frames.

const SERVER = process.env.ARCANE_PERF_SERVER;
const PROFILE = resolve(process.env.ARCANE_PERF_PROFILE ?? "test-results-persistent/perf-chromium");
const OUT = resolve(process.env.ARCANE_PERF_OUT ?? "test-results/perf/profile.json");
const CONTENT = process.env.ARCANE_CONTENT_DIR;
const RECORDING = process.env.ARCANE_BATTLE_RECORDING;
/** a vite dev server of this checkout started with ARCANE_CONTENT_DIR (the test route serves the set) */
const DEV = process.env.ARCANE_PERF_DEV ?? `http://localhost:${devPort()}`;
const IMPORT_TIMEOUT = 60 * 60_000;
/** a folder for a screenshot after each step (to compare drawings between builds) */
const SHOTS = process.env.ARCANE_PERF_SHOTS;
/** a visible window: Chromium draws on the machine's GPU (headless draws with a software GL, far slower for 3D) */
const HEADED = !!process.env.ARCANE_PERF_HEADED;
/** device pixels per CSS pixel (a high-density display draws 4× the pixels at 2) */
const SCALE = Number(process.env.ARCANE_PERF_SCALE ?? 1);

interface Step {
  step: string;
  ms: number;
  /** asset calls the step made: count, summed round trip and worker time, by method */
  calls: Record<string, { n: number; ms: number; workerMs: number }>;
  /** bundles the worker read and decoded during the step */
  bundles: { n: number; bytes: number; ms: number; readMs: number; slowest: { name: string; ms: number; bytes: number }[] };
  workerHeldMB?: number;
  /** whole 2D draws during the step (layout and drawing) and their summed and longest time */
  draws?: { n: number; ms: number; maxMs: number };
}

const results: Record<string, unknown> = {};

function save(): void {
  mkdirSync(dirname(OUT), { recursive: true });
  const before = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")) as Record<string, unknown>) : {};
  writeFileSync(OUT, JSON.stringify({ ...before, ...results }, null, 2));
}

function summarize(step: string, ms: number, taken: { main: PerfEntry[]; worker: { entries: PerfEntry[]; bytesHeld: number } }): Step {
  const calls: Step["calls"] = {};
  for (const e of taken.main) {
    const c = (calls[e.name] ??= { n: 0, ms: 0, workerMs: 0 });
    c.n++;
    c.ms += e.ms;
  }
  for (const e of taken.worker.entries.filter((w) => w.kind === "handler")) (calls[e.name] ??= { n: 0, ms: 0, workerMs: 0 }).workerMs += e.ms;
  for (const c of Object.values(calls)) [c.ms, c.workerMs] = [Math.round(c.ms), Math.round(c.workerMs)];
  const loads = taken.worker.entries.filter((w) => w.kind === "bundle");
  const sum = (f: (e: PerfEntry) => number) => Math.round(loads.reduce((n, e) => n + f(e), 0));
  return {
    step,
    ms: Math.round(ms),
    calls,
    bundles: {
      n: loads.length,
      bytes: sum((e) => e.bytes ?? 0),
      ms: sum((e) => e.ms),
      readMs: sum((e) => e.readMs ?? 0),
      slowest: loads
        .sort((a, b) => b.ms - a.ms)
        .slice(0, 5)
        .map((e) => ({ name: e.name, ms: Math.round(e.ms), bytes: e.bytes ?? 0 })),
    },
    workerHeldMB: Math.round(taken.worker.bytesHeld / 2 ** 20),
  };
}

const take = (page: Page) => page.evaluate(() => window.__arcanePerf!.take());
const draws = (page: Page) => page.evaluate(() => ({ ...(window.__arcaneDraw ?? { draws: 0, ms: 0, maxMs: 0 }) }));

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen`, timeout: 120_000 }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

/** Taps the shown screen's HUD back button, in whichever of its trees the HUD is. */
async function back(page: Page): Promise<void> {
  const find = () => page.evaluate((path) => [0, 1, 2, 3, 4, 5].find((t) => window.__arcaneLocate?.(t, path)?.onScreen) ?? -1, HUD_BACK);
  await expect.poll(find, { message: "the HUD's back button on screen", timeout: 120_000 }).toBeGreaterThanOrEqual(0);
  await tap(page, await find(), HUD_BACK);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 300_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

/** frame intervals (ms) over `seconds` of requestAnimationFrame, as percentiles */
async function frames(page: Page, seconds: number): Promise<{ n: number; p50: number; p95: number; max: number }> {
  const gaps = await page.evaluate(
    (s) =>
      new Promise<number[]>((done) => {
        const out: number[] = [];
        let last = performance.now();
        const end = last + s * 1000;
        const tick = (t: number) => {
          out.push(t - last);
          last = t;
          if (t < end) requestAnimationFrame(tick);
          else done(out.slice(1));
        };
        requestAnimationFrame(tick);
      }),
    seconds,
  );
  return percentiles(gaps);
}

function percentiles(xs: number[]): { n: number; p50: number; p95: number; max: number } {
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => Math.round((s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0) * 10) / 10;
  return { n: s.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

async function heapMB(page: Page): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const { metrics } = await cdp.send("Performance.getMetrics");
  await cdp.detach();
  return Math.round((metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0) / 2 ** 20);
}

test.describe.configure({ mode: "serial" });

test("profile: import, home, collection, unit details, campaign map, squad select", async ({ browserName }) => {
  test.skip(!SERVER, "needs ARCANE_PERF_SERVER (the client's /play/ address on a running arcane-server)");
  test.skip(browserName !== "chromium", "desktop Chromium");
  test.setTimeout(IMPORT_TIMEOUT + 20 * 60_000);
  mkdirSync(PROFILE, { recursive: true });
  const context = await chromium.launchPersistentContext(PROFILE, withGpu({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: SCALE, headless: !HEADED }));
  const page = await context.newPage();
  await passTitleWhenShown(page); // with the app package the title stands over the first screen after each Connect
  const steps: Step[] = [];
  results.steps = steps;
  const timed = async (step: string, act: () => Promise<void>) => {
    await take(page).catch(() => undefined); // what came before is not this step's
    const d0 = await draws(page);
    const t = Date.now();
    await act();
    const ms = Date.now() - t;
    const d1 = await draws(page);
    steps.push({ ...summarize(step, ms, await take(page)), draws: { n: d1.draws - d0.draws, ms: Math.round(d1.ms - d0.ms), maxMs: Math.round(d1.maxMs) } });
    console.log(`${step}: ${ms} ms`);
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: `${SHOTS}/${String(steps.length).padStart(2, "0")}_${step.replace(/\W+/g, "_")}.png` });
    }
  };
  /** the drawing's cost while the collection scrolls: wheel turns, each followed by its redraw */
  const scrolling = async () => {
    const d0 = await draws(page);
    await page.evaluate(() => window.__arcaneDraw && (window.__arcaneDraw.maxMs = 0));
    for (let i = 0; i < 20; i++) {
      await page.mouse.move(640, 400);
      await page.mouse.wheel(0, i < 10 ? 120 : -120);
      await page.waitForTimeout(50);
    }
    const d1 = await draws(page);
    const n = d1.draws - d0.draws;
    return { draws: n, avgMs: n ? Math.round(((d1.ms - d0.ms) / n) * 10) / 10 : 0, maxMs: Math.round(d1.maxMs * 10) / 10 };
  };
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("perf", "");
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    const { importMs } = await ensureContent(page, { profile: PROFILE });
    if (importMs !== null) {
      results.importMs = importMs;
      console.log(`import: ${results.importMs} ms`);
    }
    await skipTutorialFirst(page);
    // which GL draws the frames: a software renderer (SwiftShader) times the CPU, not the GPU
    results.scale = SCALE;
    results.renderer = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "unknown";
    });

    const homeWorld = () => expect.poll(() => page.evaluate(() => window.__arcaneHome?.world?.shown ?? false), { timeout: 300_000 }).toBe(true);
    await timed("home (first open)", async () => {
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
    });
    await timed("home world (first, after the view)", homeWorld);
    results.homeFrames = await frames(page, 4);

    const roster = async () => {
      await tap(page, 0, HOME_COLLECTION);
      await ready(page, "roster");
      await expect.poll(() => page.evaluate(() => window.__arcaneRoster?.cards.length ?? 0), { timeout: 120_000 }).toBeGreaterThan(0);
    };
    const details = async () => {
      await tap(page, 1, `${INVENTORY.content}/#0`);
      await ready(page, "unit-details");
    };
    await timed("collection (first open)", roster);
    results.rosterFrames = await frames(page, 2);
    results.rosterScroll = await scrolling();
    await timed("unit details (first open)", details);
    results.detailsFrames = await frames(page, 3);
    await timed("back to collection", async () => {
      await back(page);
      await ready(page, "roster");
    });
    await timed("home (second open)", async () => {
      await back(page);
      await ready(page, "home");
      await homeWorld();
    });
    await timed("collection (second open)", roster);
    await timed("unit details (second open)", details);
    await back(page);
    await ready(page, "roster");
    await back(page);
    await ready(page, "home");

    await timed("battle select", async () => {
      await tap(page, 0, HOME_BATTLE);
      await ready(page, "battle-select");
    });
    await timed("campaigns", async () => {
      await tap(page, 0, SELECT.adventure);
      await ready(page, "campaigns");
    });
    const cards = await page.evaluate(() => window.__arcaneCampaigns!);
    const card = cards.findIndex((c) => !c.locked);
    await timed("campaign map", async () => {
      await tap(page, 0, `${SELECTOR.cards}/Viewport/Content/#${card}`);
      await ready(page, "campaign");
    });
    results.campaignFrames = await frames(page, 2);
    const node = (await page.evaluate(() => window.__arcaneCampaign!)).tiles.find((t) => !t.locked && t.stars === 0)!;
    await timed("node details", async () => {
      await tap(page, 1, `${VIEW.mapButtons}/#${Number(node.marker.split("-")[0]) - 1}`); // the map opens where the player marker stands
      await tap(page, 0, `${WORLD.content}/${node.marker}/#0/${TILE.button}`);
      await ready(page, "node-details");
    });
    await timed("squad select", async () => {
      await tap(page, 0, DETAILS.battle);
      await ready(page, "squad");
    });
    results.squadFrames = await frames(page, 3);

    // the club conquest: a club member's home opens it (the account joins a club (club.ts joinClub) and is raised to the level
    // that unlocks it; the server's admin API is open on loopback)
    const origin = new URL(SERVER!).origin;
    const conn = new Connection(origin);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(origin)))!);
    const playerId = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
    const api = await admin(origin, "perf");
    await api.level(playerId, 90);
    await joinClub({ conn, playerId, admin: api });
    conn.close();
    await page.goto(url.href);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await homeWorld();
    await timed("club conquest", async () => {
      await tap(page, 0, HOME_CLUB_WAR.tile);
      await ready(page, "club-war");
    });
    results.clubWarFrames = await frames(page, 3);
    results.heapMB = await heapMB(page);
  } finally {
    save();
    await context.close();
  }
});

test("profile: a recorded battle's load and frames over the real set", async ({ page, browserName }) => {
  test.skip(!CONTENT || !RECORDING || !existsSync(RECORDING), "needs ARCANE_CONTENT_DIR and ARCANE_BATTLE_RECORDING");
  test.skip(browserName !== "chromium", "desktop Chromium");
  test.setTimeout(10 * 60_000);
  const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
  const rec = parseRecording(readFileSync(RECORDING!));
  await page.goto(`${DEV}/tests/browser/battle.html?perf`);
  await expect(page).toHaveTitle("ready");
  const t = Date.now();
  await page.evaluate((b) => window.battlePage.real(b), b64(toBinary(BattleLib_BootstrapSchema, rec.bootstrap)));
  await expect.poll(() => page.evaluate(() => window.battlePage.ready()), { timeout: 300_000, intervals: [50] }).toBe(true);
  const loadMs = Date.now() - t;
  const load = summarize("battle load", loadMs, await take(page));
  const results_ = (r: BattleLib_UpdateResult[]) => b64(toBinary(BattleLib_UpdateResultListSchema, create(BattleLib_UpdateResultListSchema, { results: r })));
  // the first frames: units spawn; then the frame cost while the battle plays
  const costs: number[] = [];
  for (const f of rec.frames.slice(0, 12)) {
    await page.evaluate(([r, c]) => window.battlePage.frame(r as string, c as boolean), [results_(f.results), f.catchUp]);
    costs.push(...(await page.evaluate(() => window.battlePage.frameCosts(20, 1 / 60))));
  }
  const after = summarize("battle frames", 0, await take(page));
  results.battle = { loadMs, load, frameCpuMs: percentiles(costs), framesLoads: after.bundles, heapMB: await heapMB(page) };
  console.log(`battle load: ${loadMs} ms; frame cpu: ${JSON.stringify(percentiles(costs))}`);
  save();
});
