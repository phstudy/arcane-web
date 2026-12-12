// The persistent browser profiles of the end-to-end tests. A profile keeps the content set imported for the server's
// origin (and what the client baked from it), so the tests reuse one; but a profile folder can be open in one browser
// only, so tests that ran in parallel workers on it shut each other out. Every test opens a copy-on-write clone of it
// instead (instant whatever its size), deleted when its browser closes; the profile itself is only read, except in a
// warming run (ARCANE_E2E_WARM=1 with --workers=1), which opens it itself.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { chromium, test, type BrowserContext, type BrowserType, type Page } from "@playwright/test";
import { CONTENT_STATUS } from "../../src/screens/connect-status.ts";
import { CONTENT_ZIP_ENV, contentSeen, contentStep, ensureContent, type ContentSeen } from "../support/content.ts";
import { passTitleWhenShown } from "../support/title.ts";
import { withGpu } from "../support/gpu.ts";

/** the profile the end-to-end tests clone: ARCANE_E2E_PROFILE, else the one kept under test-results-persistent/ */
export const E2E_PROFILE = process.env.ARCANE_E2E_PROFILE ?? "test-results-persistent/e2e-chromium";

/** a copy-on-write clone of the profile folder (APFS clonefile; reflink elsewhere): instant, whatever its size */
export function cloneProfile(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  execFileSync("cp", process.platform === "darwin" ? ["-cR", from, to] : ["-R", "--reflink=auto", from, to]);
  // a profile that was open when copied carries the lock of the browser that had it
  for (const lock of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) rmSync(`${to}/${lock}`, { force: true });
}

let clones = 0;
/** the profiles a warming run has open itself */
const openDirect = new Set<string>();

/**
 * A browser on a clone of the profile (default E2E_PROFILE), so tests in parallel workers each have their own. The
 * clone goes when the browser closes; what the test changes in it (accounts, baked assets) does not reach the profile.
 * Its pages pass the title on their own whenever it shows (tests/support/title.ts), unless `passTitle` is false (a
 * spec of the title itself).
 */
export async function launchProfile(
  options: Parameters<BrowserType["launchPersistentContext"]>[1] = {},
  profile: string = E2E_PROFILE,
  browser: BrowserType = chromium,
  { passTitle = true }: { passTitle?: boolean } = {},
): Promise<BrowserContext> {
  const titled = (c: BrowserContext) => (passTitle ? passingTitle(c) : c);
  // Chromium draws with the machine's GPU (tests/support/gpu.ts)
  if (browser === chromium) options = withGpu(options);
  const base = resolve(profile);
  // a warming run (ARCANE_E2E_WARM, one worker): the profile itself, so what the client bakes on first visits stays in
  // it for the clones of the runs after (a never-warmed profile makes every clone decode every asset it meets). One
  // browser at a time: a test's second browser (two players) gets a clone, as two browsers on one folder spoil it.
  if (process.env.ARCANE_E2E_WARM && !openDirect.has(base)) {
    openDirect.add(base);
    const context = await browser.launchPersistentContext(base, options);
    context.on("close", () => openDirect.delete(base));
    return lastLook(titled(context));
  }
  const clone = `${base}-run-${process.pid}-${clones++}`;
  removeOrphanClones(base);
  cloneProfile(base, clone);
  const context = await browser.launchPersistentContext(clone, options);
  context.on("close", () => rmSync(clone, { recursive: true, force: true }));
  return lastLook(titled(context));
}

/**
 * Removes the clones of `base` left by test processes that are gone (a run stopped or timed out before its browser
 * closed): a clone is a full copy where the file system cannot share blocks (ext4: over 10 GB each), so leftovers
 * fill the disk run after run.
 */
function removeOrphanClones(base: string): void {
  const dir = dirname(base);
  for (const name of readdirSync(dir)) {
    // the test clones (<base>-run-<pid>-<n>) and prepareProfile's check clones (<base>-check-<pid>)
    const kind = [`${basename(base)}-run-`, `${basename(base)}-check-`].find((p) => name.startsWith(p));
    if (!kind) continue;
    const pid = Number(name.slice(kind.length).split("-")[0]);
    if (Number.isInteger(pid) && pid > 0 && !alive(pid)) rmSync(join(dir, name), { recursive: true, force: true });
  }
}

/** whether process `pid` is running (signal 0 checks without sending one; EPERM: running as another user) */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** every page of the context, open now or later, passes the title whenever it shows, as a player does */
function passingTitle(context: BrowserContext): BrowserContext {
  for (const page of context.pages()) void passTitleWhenShown(page);
  context.on("page", (page) => void passTitleWhenShown(page));
  return context;
}

/**
 * The context's pages as they were when the test closed it, saved in the test's output folder (last-page-<n>.png):
 * what a failed test left on the screen (the tests close their browser in a finally, before Playwright's own
 * failure screenshot could be taken). The blank page a persistent context opens with is left out while a test has not
 * used it (the tests open their own): its picture was a white last-page-0.png beside every test's real one.
 */
function lastLook(context: BrowserContext): BrowserContext {
  const close = context.close.bind(context);
  const opening = new Set(context.pages());
  context.close = async (...args) => {
    const info = test.info();
    const shown = context.pages().filter((page) => !(opening.has(page) && page.url() === "about:blank"));
    for (const [i, page] of shown.entries()) await page.screenshot({ path: info.outputPath(`last-page-${i}.png`) }).catch(() => {});
    return close(...args);
  };
  return context;
}

/**
 * Makes sure the profile itself has the content set for the server's origin (tests/support/content.ts: the profile's
 * set when the client accepts it, else ARCANE_E2E_CONTENT_ZIP, else a failure naming it): clones inherit it, where an
 * import inside a test's clone would be lost with the clone. With ARCANE_E2E_APP_PACKAGE (the app's package, .apk) the
 * app package is imported too when it is not there (the global backdrop, the scrims, the pipeline assets and the
 * engine's built-in resources come from it). The profile is looked at in a clone first and opened itself only to import,
 * so a run that finds it ready leaves it untouched for other runs cloning it.
 */
export async function prepareProfile(server: string, profile: string = E2E_PROFILE): Promise<void> {
  const base = resolve(profile);
  const apk = process.env.ARCANE_E2E_APP_PACKAGE;
  // a set whose languages are not all the server's (they show in English) is imported again when there is a zip
  const ready = (s: ProfileState) => contentStep(s.content, { origin: new URL(server).origin, profile }, process.env[CONTENT_ZIP_ENV]).kind === "ready" && s.content.status === CONTENT_STATUS.imported && (s.appPackage || !apk);
  if (existsSync(base)) {
    removeOrphanClones(base);
  const clone = `${base}-check-${process.pid}`;
    cloneProfile(base, clone);
    try {
      if (ready(await onConnect(clone, server, profileState))) return;
    } finally {
      rmSync(clone, { recursive: true, force: true });
    }
  }
  mkdirSync(base, { recursive: true });
  await onConnect(base, server, async (page) => {
    await ensureContent(page, { profile });
    if (apk && !(await profileState(page)).appPackage) {
      await page.locator("input[name=player]").setInputFiles(apk);
      await page.waitForFunction(() => /^App package imported/.test(document.querySelector(".player-status")?.textContent ?? ""), null, { timeout: 30 * 60_000 });
    }
  });
}

interface ProfileState {
  /** what the connect screen shows about the content set */
  content: ContentSeen;
  appPackage: boolean;
}

/** whether the profile the page runs on has the app package imported (the connect screen says so once it checked) */
export const hasAppPackage = async (page: Page): Promise<boolean> => (await profileState(page)).appPackage;

/** what the connect screen shows once it finished checking */
async function profileState(page: Page): Promise<ProfileState> {
  const content = await contentSeen(page);
  await page.waitForFunction(() => (document.querySelector(".player-status")?.textContent ?? "") !== "", null, { timeout: 60_000 });
  const appPackage = ((await page.locator(".player-status").textContent()) ?? "").startsWith("App package imported");
  return { content, appPackage };
}

/** the connect screen of the server in a browser on profile folder `dir` (opened directly: a clone, or to import) */
async function onConnect<T>(dir: string, server: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await chromium.launchPersistentContext(dir, withGpu({}));
  try {
    const page = await context.newPage();
    await page.goto(new URL("?e2e", server).href);
    return await use(page);
  } finally {
    await context.close();
  }
}

// node tests/e2e/profile.ts <server's /play/ address>…: imports the content set into the profile for each origin
// (run once before the suite; the tests' clones then have it)
if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  for (const server of process.argv.slice(2)) await prepareProfile(server);
}
