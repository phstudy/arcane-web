// The verification CLI: drives the client the way a player does (start, act, read state / screenshot), for tests,
// skills and agents alike. Feature names and routes: tools/web/features.ts (docs/FEATURES.md).
//
//   npm run web -- start [--url URL | --data-dir DIR] [--port 18590] [--no-build] [--profile DIR] [--size 1280x720]
//                        [--headed] [--tutorial] [--scenario SPEC [--guides]]
//       a server (tools/e2e-server.sh on --data-dir / ARCANE_DATA_DIR, a new database, with its battle server on
//       --port + 1, so battles play; or the running one at --url),
//       a Chromium on a clone of the end-to-end profile (ARCANE_E2E_PROFILE, default test-results-persistent/
//       e2e-chromium; the content set is imported from ARCANE_E2E_CONTENT_ZIP when the clone has none for the origin),
//       a new account past the tutorial (--tutorial: left in it), Connect, until the home screen is ready (past the
//       title, which stands over it with the app package)
//       --scenario: the server's quick-entry scenario SPEC ("name[:key=value,...]", e.g. raid-reward:raid=ursula) is applied
//       to the new account before Connect (the server started single-player with its scenario route on); the guides it
//       unlocked (a raised level's feature unlocks and their steps) are dismissed first, as an account that got there
//       playing has seen them, unless --guides keeps them to show (as `scenario` does)
//   npm run web -- scenario SPEC [--guides]   applies a scenario to the session's account and connects again (a server
//                                         this CLI started with --scenario, or one given by --url with the route on);
//                                         --guides: the guides the scenario unlocked stay to show, as a player meets them
//                                         (else they are dismissed before connecting)
//   npm run web -- scenarios              the server's scenarios (name, parameters, where the client goes next)
//   npm run web -- goto "<feature>"       taps from home along the feature's route (or opens its deep link); home is the
//                                         shown screen's home button, else the client opened again
//   npm run web -- tap "<node path>" [--tree N] | tap --label "TEXT" | tap X Y   (X Y: page pixels)
//   npm run web -- hold X Y [--ms 800] [--shot out.png]   a press at page pixel X Y held --ms milliseconds (a battle
//                                         unit's details, a card's tooltip); --shot: a screenshot while it is still
//                                         down; prints the state while held (the battle's unit popup), then lets go
//   npm run web -- title [--link NAME]    connects again (by deep link NAME, e.g. Raids, as a link opens the client) and
//                                         leaves the Title screen standing once it offers its tap (to shoot or check it);
//                                         ARCANE_E2E_APP_PACKAGE (the app's .apk) is imported first when the profile lacks it
//   npm run web -- state [--all]          the screens shown (class, feature, ready), the top view's labels as JSON; in a
//                                         battle also its phase, units (where to tap them), their effects' icon types,
//                                         target, HUD, the effect visuals it played / had not loaded, and result
//   npm run web -- wait "<expression>" [--timeout 120] [--shot out.png]   polls a page expression (every 0.1 s)
//                                         until it is truthy (--shot: then a screenshot at once)
//   npm run web -- shot out.png           a screenshot of the page
//   npm run web -- features               the feature names, their screens and routes
//   npm run web -- doc [--write]          checks (or renders) docs/FEATURES.md's tables from the list
//   npm run web -- stop [--keep]          closes the browser, stops the server it started, deletes the profile clone
//                                         (--keep: a named session keeps it, with its imported content set)
//
// One session per working tree by default: its state (PIDs, the CDP port, the address) and the profile clone are in
// test-results-persistent/web-cli/. Another at the same time: WEB_CLI_SESSION=<name> on every command, and its own
// --port on start (e.g. WEB_CLI_SESSION=battle npm run web -- start --port 18601 ...; the next port is its battle
// server's); `stop` only stops its own.
// Its start imports the content set into its profile (set ARCANE_E2E_CONTENT_ZIP); `stop` deletes the profile unless
// --keep, and every start removes the other named sessions whose browser and server are gone and that were not used
// for a while (tools/web/sessions.ts), so their profiles (tens of GB each) do not pile up.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Page } from "@playwright/test";
import { cloneProfile, E2E_PROFILE } from "../../tests/e2e/profile";
import { skipTutorialFirst } from "../../tests/e2e/new-account";
import { ensureContent } from "../../tests/support/content";
import { LOADS, stillAt } from "../../tests/support/still-tap";
import { passTitle } from "../../tests/support/title";
import type { ShownView } from "../../src/screens/view-canvas";
import { feature, featureOfScreen, FEATURES, HOME_BUTTON, type Feature, type Step } from "./features";
import { renderedDoc, writeDoc, DOC } from "./features-doc";
import { applyScenario, scenarios } from "./scenario";
import { removeSessions, staleSessions } from "./sessions";
import { anonIdKey } from "../../src/screens/connect";
import { gotoForm, pressConnect, reloadToForm } from "../../tests/support/connect";
import { GPU_ARGS } from "../../tests/support/gpu";

const REPO = resolve(import.meta.dirname, "..", "..");
/** not under test-results/: a Playwright run empties that folder when it starts. WEB_CLI_SESSION=<name> keeps a
 *  separate session (its own state and profile clone) so several agents can drive browsers at once; each such session
 *  starts its own server on its own --port (the content set is imported once per port: it is kept per origin). */
const SESSION = process.env.WEB_CLI_SESSION ?? "";
if (SESSION && !/^[A-Za-z0-9_-]{1,32}$/.test(SESSION)) throw new Error("WEB_CLI_SESSION: letters, digits, - and _ only");
const SESSIONS = join(REPO, "test-results-persistent", "web-cli", "sessions");
const RUN = SESSION ? join(SESSIONS, SESSION) : join(REPO, "test-results-persistent", "web-cli");
const STATE = join(RUN, "state.json");
/** the port the end-to-end profile keeps the content set for (tests/e2e/home.spec.ts: Chromium's) */
const PROFILE_PORT = 18590;

interface State {
  url: string;
  /** the e2e-server.sh this CLI started (null: a server given by --url) */
  serverPid: number | null;
  browserPid: number;
  cdp: string;
  profile: string;
}

/** a command's own problem, said without a stack */
class Usage extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function args(argv: string[]): { pos: string[]; opt: Map<string, string | true> } {
  const pos: string[] = [];
  const opt = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) pos.push(a);
    else if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--") && !["--headed", "--tutorial", "--no-build", "--write", "--all", "--guides", "--keep"].includes(a)) opt.set(a.slice(2), argv[++i]!);
    else opt.set(a.slice(2), true);
  }
  return { pos, opt };
}

const str = (v: string | true | undefined): string | undefined => (typeof v === "string" ? v : undefined);

function readState(): State {
  if (!existsSync(STATE)) throw new Usage("no session: run `npm run web -- start` first");
  return JSON.parse(readFileSync(STATE, "utf8")) as State;
}

/** waits until `ready` gives a value (polling: a CLI waits on a real process, not on a test clock) */
async function until<T>(what: string, timeoutMs: number, ready: () => T | null | undefined | Promise<T | null | undefined>): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await ready();
    if (v !== null && v !== undefined) return v;
    if (Date.now() > end) throw new Usage(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

async function startServer(dataDir: string, port: number, build: boolean, scenarios: boolean): Promise<{ url: string; pid: number }> {
  mkdirSync(RUN, { recursive: true });
  const log = join(RUN, "server.log");
  const out = openSync(log, "w");
  // the scenario route is for a single-player test server only (the server refuses it on the multiplayer profile)
  const scenarioEnv = scenarios ? { ARCANE_PROFILE: "single", ARCANE_SCENARIO_ROUTE: "1" } : {};
  const env = { ...process.env, ARCANE_DATA_DIR: dataDir, ARCANE_PORT: String(port), ...scenarioEnv, ...(build ? {} : { ARCANE_E2E_NO_BUILD: "1" }) };
  const child = spawn(join(REPO, "tools", "e2e-server.sh"), [], { env, detached: true, stdio: ["ignore", out, out] });
  child.unref();
  const pid = child.pid!;
  const url = await until(`the server (log: ${log})`, 10 * 60_000, () => {
    if (!alive(pid)) throw new Usage(`the server exited: see ${log}`);
    return /^URL (\S+)$/m.exec(readFileSync(log, "utf8"))?.[1];
  });
  return { url, pid };
}

async function startBrowser(profile: string, size: string, headed: boolean): Promise<{ pid: number; cdp: string }> {
  const [w, h] = size.split("x");
  // a kept profile (a named session's) still has the port file of its last browser: read only the new one's
  rmSync(join(profile, "DevToolsActivePort"), { force: true });
  const child = spawn(
    chromium.executablePath(),
    [
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      `--window-size=${w},${h}`,
      "--no-first-run",
      "--no-default-browser-check",
      // as Playwright launches its Chromium (chromiumSandbox off): Linux distributions that restrict unprivileged user
      // namespaces (Ubuntu 23.10+, AppArmor) leave the sandbox no way to start, and the browser exits at once
      "--no-sandbox",
      ...GPU_ARGS, // the machine's GPU, as every test browser (tests/support/gpu.ts)
      // a headless window is clipped to the screen it reports (this machine's display unless told): a screen as large
      // as any page size asked for
      ...(headed ? [] : ["--headless=new", `--screen-info={0,0 ${Math.max(Number(w), 3840)}x${Math.max(Number(h), 2160)}}`]),
      "about:blank",
    ],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  const pid = child.pid!;
  const port = await until("the browser's DevTools port", 60_000, () => {
    if (!alive(pid)) throw new Usage("the browser exited");
    const file = join(profile, "DevToolsActivePort");
    return existsSync(file) ? readFileSync(file, "utf8").split("\n")[0] || null : null;
  });
  return { pid, cdp: `http://127.0.0.1:${port}` };
}

/** Sizes the browser window so the page itself is `size` (the window's own frame comes on top of --window-size); the
 *  bounds stay with the window, unlike a viewport override, which ends with the CLI's connection. */
async function fitWindow(page: Page, size: string): Promise<void> {
  const [w, h] = size.split("x").map(Number) as [number, number];
  const cdp = await page.context().newCDPSession(page);
  // the frame around the page can change with the window's size (a headless window's does): measured again each time
  for (let i = 0; i < 5; i++) {
    const { windowId, bounds } = await cdp.send("Browser.getWindowForTarget");
    const inner = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
    if (inner.w === w && inner.h === h) break;
    await cdp.send("Browser.setWindowBounds", { windowId, bounds: { width: bounds.width! + w - inner.w, height: bounds.height! + h - inner.h } });
    await page.waitForFunction(([a, b]) => window.innerWidth !== a || window.innerHeight !== b, [inner.w, inner.h] as const, { timeout: 2000 }).catch(() => undefined);
  }
  await until(`the page at ${size}`, 10_000, () => page.evaluate(([w, h]) => (window.innerWidth === w && window.innerHeight === h ? true : null), [w, h] as const));
}

/** the session's page (the one on the server, else the first) */
async function attach(state: State): Promise<Page> {
  const browser = await chromium.connectOverCDP(state.cdp);
  const context = browser.contexts()[0]!;
  const origin = new URL(state.url).origin;
  return context.pages().find((p) => p.url().startsWith(origin)) ?? context.pages()[0] ?? (await context.newPage());
}

/** opens the client as a deep link opens it, past the connect screen, until the link's screen `screen` is ready (home
 *  follows the link as soon as it is entered, so home itself is left before it is ready) */
async function openLink(page: Page, url: string, link: string, screen: string): Promise<void> {
  const u = new URL(url);
  u.searchParams.set("e2e", "");
  u.searchParams.set("link", `app://deeplink/${link}`);
  await page.goto(u.href);
  await ensureContent(page);
  await pressConnect(page);
  await ready(page, screen);
  await passTitle(page); // with the app package the title stands over it
}

/** waits until the title stands offering its tap (its intro skipped as a player skips it) */
async function titleStanding(page: Page): Promise<void> {
  // the title comes over the first screen as the session begins: it or a ready screen without it
  await page.locator(".screen.title").or(page.locator('.screen[data-ready="true"]')).first().waitFor({ timeout: LOADS });
  for (;;) {
    const offer = await page
      .waitForFunction(() => {
        const t = window.__arcaneTitle?.();
        if (!document.querySelector(".screen.title")) return "gone";
        return t?.tap?.onScreen ? "tap" : t?.skip?.onScreen ? { x: t.skip.x, y: t.skip.y } : null;
      }, null, { timeout: LOADS })
      .then((h) => h.jsonValue() as Promise<"gone" | "tap" | { x: number; y: number }>);
    if (offer === "gone") throw new Usage("no Title screen: the profile has no app package (set ARCANE_E2E_APP_PACKAGE to the app's .apk)");
    if (offer === "tap") return;
    await page.mouse.click(offer.x, offer.y);
  }
}

/** waits until screen `cls` is shown and ready; a screen that failed to load says why */
async function ready(page: Page, cls: string): Promise<void> {
  const shown = page.locator(`.screen.${cls}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await shown
    .or(failed)
    .first()
    .waitFor({ timeout: LOADS })
    .catch(async () => {
      const now = (await screensOf(page).catch(() => [])).map((s) => `${s.class}${s.ready ? "" : " (loading)"}`).join(", ") || "none";
      throw new Usage(`screen "${cls}" not shown ready after ${LOADS / 1000} s; shown: ${now}`);
    });
  if (await failed.count()) throw new Usage(await failed.first().innerText());
}

interface ShownScreen {
  class: string;
  ready: boolean;
}

/** the screens on the page, bottom first (the last is the one on top) */
const screensOf = (page: Page): Promise<ShownScreen[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".screen")].flatMap((el) => {
      const cls = [...el.classList].find((c) => !["screen", "view", "layered"].includes(c));
      return cls ? [{ class: cls, ready: el.dataset.ready === "true" }] : [];
    }),
  );

/** the tree of the shown screen that has node `path` (topmost first), once one has it */
async function treeOf(page: Page, step: Step): Promise<number> {
  if (step.tree !== undefined) return step.tree;
  return until(`node "${step.path}" in a view of the shown screen (none draws it: hidden for this account's state, or not this screen; npm run web -- state shows what is drawn)`, LOADS, () =>
    page.evaluate((path) => {
      const n = window.__arcaneShown?.().trees.length ?? 0;
      for (let t = -1; t >= -n; t--) if (window.__arcaneLocate?.(t, path)) return t;
      return null;
    }, step.path),
  );
}

async function tapStep(page: Page, step: Step): Promise<void> {
  const tree = await treeOf(page, step);
  const at = await stillAt(page, tree, step.path);
  await page.mouse.click(at.x, at.y);
}

const plain = (s: string) => s.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

async function state(page: Page, all: boolean) {
  const screens = await screensOf(page);
  const shown: ShownView | null = await page.evaluate(() => window.__arcaneShown?.() ?? null);
  const top = screens.at(-1);
  return {
    url: page.url(),
    top: top ? { ...top, feature: featureOfScreen(top.class)?.name ?? null } : null,
    screens: screens.map((s) => ({ ...s, feature: featureOfScreen(s.class)?.name ?? null })),
    views: shown?.trees ?? [],
    labels: (shown?.labels ?? []).filter((l) => all || l.onScreen).map((l) => ({ tree: l.tree, path: l.path, text: plain(l.text), x: Math.round(l.x), y: Math.round(l.y) })),
    // in a battle: its phase, the units (where to tap them), the target, the HUD's texts, the effect visuals named, the result
    ...(await page.evaluate(() => {
      const b = window.__arcaneBattle;
      if (!b) return {};
      const { phase, target, auto, speed, living, hudShown, alert, notice, result, hud, taps, unitPopup, effects, visuals } = b;
      return { battle: { phase, target, auto, speed, living, hudShown, alert, notice, result, hud, unitPopup: unitPopup ?? null, units: taps.units, effects, cards: taps.cards, visuals } };
    })),
  };
}

/**
 * Waits until screen `cls` is shown ready after a route's taps left screen `from`; another screen standing ready on top
 * instead (for this account's state the route leads elsewhere) fails within seconds, saying where it went.
 */
async function arrived(page: Page, cls: string, from: string): Promise<void> {
  let elsewhere: { cls: string; since: number } | null = null;
  await until(`screen "${cls}"`, LOADS, async () => {
    const screens = await screensOf(page);
    if (screens.some((s) => s.class === cls && s.ready)) return true;
    const top = screens.at(-1);
    if (!top || !top.ready || top.class === from) return void (elsewhere = null);
    if (elsewhere?.cls !== top.class) elsewhere = { cls: top.class, since: Date.now() };
    else if (Date.now() - elsewhere.since > 3000) throw new Usage(`the route to "${cls}" went to "${top.class}" (${featureOfScreen(top.class)?.name ?? "no feature"}) for this account; npm run web -- state shows it`);
    return null;
  });
  await ready(page, cls); // a screen that failed to load says why
}

/** the tree of the shown screen that draws node `path` now (topmost first), null: none does */
const drawnTree = (page: Page, path: string): Promise<number | null> =>
  page.evaluate((path) => {
    const n = window.__arcaneShown?.().trees.length ?? 0;
    for (let t = -1; t >= -n; t--) if (window.__arcaneLocate?.(t, path)) return t;
    return null;
  }, path);

/** Home, as a player gets there: the shown screen's home button, else (a popup, a battle: no home button) the client
 *  opened again, which lands on home. Never waits for a home button a screen does not draw. */
async function goHome(page: Page, url: string): Promise<void> {
  if ((await screensOf(page)).at(-1)?.class === "home") return;
  const tree = await drawnTree(page, HOME_BUTTON);
  if (tree !== null) {
    await tapStep(page, { path: HOME_BUTTON, tree });
    return ready(page, "home");
  }
  const u = new URL(url);
  u.searchParams.set("e2e", "");
  await gotoForm(page, u.href);
  await ensureContent(page);
  await pressConnect(page);
  await ready(page, "home");
  await passTitle(page);
}

async function goto(page: Page, url: string, f: Feature): Promise<void> {
  if (f.route) {
    await goHome(page, url);
    for (const step of f.route.taps) await tapStep(page, step);
    return arrived(page, f.route.shows, "home");
  }
  if (f.link) return openLink(page, url, f.link, f.screens[0] ?? "home");
  throw new Usage(`"${f.name}" has no route from home here${f.missing ? " (not in this client yet)" : ""}: ${f.where}`);
}

async function start(opt: Map<string, string | true>): Promise<void> {
  if (existsSync(STATE)) {
    const old = readState();
    if (alive(old.browserPid)) throw new Usage(`a session is running here${SESSION ? ` (${SESSION})` : ""}: stop it first, or use another WEB_CLI_SESSION=<name> with its own --port`);
    rmSync(STATE);
  }
  const given = str(opt.get("url"));
  const dataDir = str(opt.get("data-dir")) ?? process.env.ARCANE_DATA_DIR;
  if (!given && !dataDir) throw new Usage("give the server: --url <its /play/ address>, or --data-dir / ARCANE_DATA_DIR (the server's data folder) to start one");
  // other sessions left behind (their browser and server gone, unused for a while) go with their profiles
  removeSessions(staleSessions(SESSIONS, Date.now(), alive, { keep: SESSION }), Date.now());
  mkdirSync(RUN, { recursive: true });
  const scenario = str(opt.get("scenario"));
  const server = given ? { url: given, pid: null } : await startServer(resolve(dataDir!), Number(str(opt.get("port")) ?? PROFILE_PORT), !opt.has("no-build"), scenario !== undefined);
  const profile = join(RUN, "profile");
  const base = resolve(str(opt.get("profile")) ?? E2E_PROFILE);
  // a named session stopped with --keep keeps its profile: its port is another origin than the base profile's, so the
  // content set imported into it (ARCANE_E2E_CONTENT_ZIP) is found there the next time
  if (SESSION && existsSync(profile)) { /* kept */ }
  else if (existsSync(base)) cloneProfile(base, profile);
  else mkdirSync(profile, { recursive: true });
  const browser = await startBrowser(profile, str(opt.get("size")) ?? "1280x720", opt.has("headed"));
  const s: State = { url: server.url, serverPid: server.pid, browserPid: browser.pid, cdp: browser.cdp, profile };
  writeFileSync(STATE, JSON.stringify(s, null, 2));
  const page = await attach(s);
  await fitWindow(page, str(opt.get("size")) ?? "1280x720");
  const u = new URL(s.url);
  u.searchParams.set("e2e", "");
  await page.goto(u.href);
  // a new account (the server's database is new; an id the profile kept would be unknown to it)
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await ensureContent(page);
  if (!opt.has("tutorial")) {
    const anonId = await skipTutorialFirst(page);
    if (scenario !== undefined) {
      console.log(JSON.stringify(await applyScenario(u.origin, anonId, scenario)));
      // past the guide steps the scenario unlocked, as the scenario command goes (unless --guides keeps them)
      if (!opt.has("guides")) await skipTutorialFirst(page);
    }
  }
  await pressConnect(page);
  await ready(page, opt.has("tutorial") ? "tutorial" : "home");
  await passTitle(page); // with the app package the title stands over the first screen
  console.log(JSON.stringify({ url: s.url, cdp: s.cdp, top: (await screensOf(page)).at(-1) ?? null }));
}

async function stop(keep: boolean): Promise<void> {
  if (!existsSync(STATE)) return void console.log("no session");
  const s = readState();
  const pids = [s.browserPid, s.serverPid].filter((p): p is number => !!p && alive(p));
  for (const pid of pids) process.kill(pid, "SIGTERM");
  // the profile goes once the browser has let go of it (it writes while it shuts down)
  await until("the browser and the server to stop", 30_000, () => (pids.some(alive) ? null : true)).catch(() => pids.filter(alive).forEach((p) => process.kill(p, "SIGKILL")));
  // the profile goes (a named session's with its imported content set, unless --keep)
  if (!SESSION || !keep) rmSync(s.profile, { recursive: true, force: true, maxRetries: 5 });
  rmSync(STATE);
  console.log("stopped");
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { pos, opt } = args(rest);
  try {
    switch (cmd) {
      case "start":
        await start(opt);
        break;
      case "stop":
        await stop(opt.has("keep"));
        break;
      case "features":
        for (const f of FEATURES) console.log(`${f.name}${f.missing ? " (not yet)" : ""}\t${f.screens.join(" ") || "-"}\t${f.route ? "goto" : f.link ? "goto (link)" : "-"}`);
        break;
      case "doc":
        if (opt.has("write")) console.log(writeDoc() ? `wrote ${DOC}` : `${DOC} is current`);
        else if (renderedDoc() !== readFileSync(DOC, "utf8")) throw new Usage(`${DOC} differs from tools/web/features.ts: npm run web -- doc --write`);
        else console.log(`${DOC} is current`);
        break;
      case "goto": {
        const name = pos.join(" ");
        const f = feature(name);
        if (!f) throw new Usage(`no feature "${name}": npm run web -- features lists them`);
        const s = readState();
        const page = await attach(s);
        await goto(page, s.url, f);
        console.log(JSON.stringify((await state(page, false)).top));
        break;
      }
      case "scenarios":
        for (const sc of await scenarios(new URL(readState().url).origin)) console.log(`${sc.name}\t${Object.keys(sc.params).map((p) => `${p}=`).join(",") || "-"}\t${sc.lands}`);
        break;
      case "scenario": {
        const spec = pos.join(" ");
        if (!spec) throw new Usage("scenario <name[:key=value,...]>: npm run web -- scenarios lists them");
        const s = readState();
        const page = await attach(s);
        const origin = new URL(s.url).origin;
        const anonId = await page.evaluate((key) => localStorage.getItem(key), anonIdKey(origin));
        if (!anonId) throw new Usage("the page has no account yet: npm run web -- start first");
        console.log(JSON.stringify(await applyScenario(origin, anonId, spec)));
        // the client reads the account again: connect anew (past any guide step the scenario's level unlocked, unless
        // --guides keeps them)
        await reloadToForm(page);
        await skipTutorialFirst(page, { keepGuide: opt.has("guides") });
        await pressConnect(page);
        await ready(page, "home");
        await passTitle(page);
        break;
      }
      case "tap": {
        const page = await attach(readState());
        const label = str(opt.get("label"));
        if (label) {
          const at = (await state(page, false)).labels.find((l) => l.text === label) ?? (await state(page, false)).labels.find((l) => l.text.toLowerCase().includes(label.toLowerCase()));
          if (!at) throw new Usage(`no label "${label}" on screen: npm run web -- state lists them`);
          await tapStep(page, { path: at.path, tree: at.tree });
        } else if (pos.length === 2 && pos.every((p) => /^\d+(\.\d+)?$/.test(p))) {
          if (opt.has("hold")) throw new Usage("a held press: hold X Y [--ms MS] [--shot out.png]");
          await page.mouse.click(Number(pos[0]), Number(pos[1]));
        }
        else if (pos.length === 1) await tapStep(page, { path: pos[0]!, ...(opt.has("tree") ? { tree: Number(opt.get("tree")) } : {}) });
        else throw new Usage('tap "<node path>" [--tree N] | tap --label TEXT | tap X Y');
        break;
      }
      case "hold": {
        // one process presses, shoots and lets go: a press is the connection's, so another command cannot see it held
        if (pos.length !== 2 || !pos.every((p) => /^\d+(\.\d+)?$/.test(p))) throw new Usage("hold X Y [--ms 800] [--shot out.png]");
        const ms = Number(str(opt.get("ms")) ?? 800);
        if (!(ms > 0)) throw new Usage("--ms: the milliseconds to hold (more than 0)");
        const page = await attach(readState());
        await page.mouse.move(Number(pos[0]), Number(pos[1]));
        await page.mouse.down();
        try {
          // the page's own frames count the hold: wait in page time, then one more frame so the hold's frame drew
          await page.evaluate((ms) => new Promise<void>((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => r())), ms)), ms);
          const out = str(opt.get("shot"));
          if (out) await page.screenshot({ path: out });
          const s = await state(page, false);
          console.log(JSON.stringify({ shot: out ? resolve(out) : null, top: s.top, ...(s.battle ? { unitPopup: s.battle.unitPopup ?? null } : {}) }, null, 2));
        } finally {
          await page.mouse.up();
        }
        break;
      }
      case "title": {
        const s = readState();
        const page = await attach(s);
        const u = new URL(s.url);
        u.searchParams.set("e2e", "");
        const link = str(opt.get("link"));
        if (link) u.searchParams.set("link", `app://deeplink/${link}`);
        await gotoForm(page, u.href);
        await ensureContent(page);
        // the title comes from the app package: imported into the session's profile once (ARCANE_E2E_APP_PACKAGE)
        const apk = process.env.ARCANE_E2E_APP_PACKAGE;
        if (apk && !/^App package imported/.test((await page.locator(".player-status").textContent()) ?? "")) {
          // the browser runs on this machine: it reads the file by its path (Playwright will not send one over 50 MB)
          const cdp = await page.context().newCDPSession(page);
          const { root } = await cdp.send("DOM.getDocument");
          const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "input[name=player]" });
          await cdp.send("DOM.setFileInputFiles", { nodeId, files: [resolve(apk)] });
          await page.waitForFunction(() => /^App package imported/.test(document.querySelector(".player-status")?.textContent ?? ""), null, { timeout: 30 * 60_000 });
        }
        await pressConnect(page);
        await titleStanding(page);
        console.log(JSON.stringify((await state(page, false)).top));
        break;
      }
      case "state":
        console.log(JSON.stringify(await state(await attach(readState()), opt.has("all")), null, 2));
        break;
      case "wait": {
        // a page expression polled until it is truthy, e.g. a battle unit spawned:
        // wait "window.__arcaneBattle?.living.includes(7)" --timeout 300
        const expr = pos.join(" ");
        if (!expr) throw new Usage('wait "<page expression>" [--timeout SECONDS]');
        const page = await attach(readState());
        await page.waitForFunction(expr, undefined, { timeout: Number(str(opt.get("timeout")) ?? 120) * 1000, polling: 100 });
        // --shot: a screenshot right then (a separate shot command comes seconds later)
        const out = str(opt.get("shot"));
        if (out) await page.screenshot({ path: out });
        console.log(out ? resolve(out) : "true");
        break;
      }
      case "shot": {
        if (!pos[0]) throw new Usage("shot <out.png>");
        await (await attach(readState())).screenshot({ path: pos[0] });
        console.log(resolve(pos[0]));
        break;
      }
      default:
        console.log(readFileSync(import.meta.filename, "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
        return cmd && cmd !== "help" && cmd !== "--help" ? 2 : 0;
    }
    return 0;
  } catch (e) {
    console.error(e instanceof Usage ? e.message : e);
    return 1;
  }
}
