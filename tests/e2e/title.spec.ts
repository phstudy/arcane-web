import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { skipTutorialFirst } from "./new-account";
import { hasAppPackage, launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { titleOf } from "../support/title";
import { pressConnect, reloadToForm } from "../support/connect";

// The title as a player meets it after Connect. With the app package imported: on a browser that has not seen it, the
// intro plays over the first screen with SKIP (and no TAP TO CONTINUE yet); SKIP jumps to its end, TAP TO CONTINUE
// comes once home is ready behind it (the title opaque over it, home's view and HUD not shown), and the tap opens the
// case: home's view and HUD come in by their entry tweens and the title goes, leaving home. Connecting again,
// the browser has seen the intro: the title starts at its case, offering TAP TO CONTINUE without SKIP. Without the app
// package there is no title: Connect goes straight home. Each test runs on the profile it fits (the other is skipped);
// steps are screenshotted to ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server; the persistent Chromium profile
// (ARCANE_E2E_PROFILE) has the content set imported for that origin (else ARCANE_E2E_CONTENT_ZIP is imported), with
// or without the app package.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/title";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER");

type Offer = "skip" | "tap";

/** whether the title offers its SKIP or its TAP TO CONTINUE now (drawn and on screen) */
const offers = (page: Page, button: Offer) => page.evaluate((b) => window.__arcaneTitle?.()?.[b]?.onScreen ?? false, button);

async function tapOffer(page: Page, button: Offer): Promise<void> {
  await expect.poll(() => offers(page, button), { message: `the title offers ${button}`, timeout: 180_000 }).toBe(true);
  const at = (await page.evaluate((b) => window.__arcaneTitle!()![b]!, button))!;
  await page.mouse.click(at.x, at.y);
}

const homeReady = (page: Page) => page.locator('.screen.home[data-ready="true"]');

/** a new account's page (past the tutorial) on a fresh browser state, at the connect screen; whether the app package is there */
async function connectScreen(page: Page): Promise<boolean> {
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  await page.goto(url.href);
  await page.evaluate(() => localStorage.clear()); // a browser that has not seen the intro, a new account
  await page.reload();
  await ensureContent(page);
  return hasAppPackage(page);
}

async function connect(page: Page): Promise<void> {
  await skipTutorialFirst(page);
  await pressConnect(page);
}

test("with the app package: the intro plays over home, SKIP, TAP TO CONTINUE opens home; the next Connect starts at the case", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }, undefined, undefined, { passTitle: false });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    test.skip(!(await connectScreen(page)), "the profile has no app package (the test without it covers this one)");
    await connect(page);

    // the intro: SKIP, no TAP TO CONTINUE while it plays
    await expect(titleOf(page)).toBeVisible({ timeout: 120_000 });
    await expect.poll(() => offers(page, "skip"), { timeout: 180_000 }).toBe(true);
    expect(await offers(page, "tap")).toBe(false);
    await page.screenshot({ path: `${SHOTS}/00_intro.png` });
    await tapOffer(page, "skip");

    // its end: TAP TO CONTINUE once home is ready behind it; the tap opens the case and the title goes
    await expect.poll(() => offers(page, "tap"), { timeout: 180_000 }).toBe(true);
    expect(await offers(page, "skip")).toBe(false);
    await expect(homeReady(page)).toHaveCount(1);
    // the title is opaque over home (home's views are not shown in the original until the case has opened): its stage
    // fills the screen without an alpha channel, so nothing of the screens below shows through its glows
    expect(await page.evaluate(() => (document.querySelector<HTMLCanvasElement>(".title-overlay > canvas.world")?.getContext("webgl2")?.getContextAttributes()?.alpha ?? null))).toBe(false);
    // home's view and HUD are not shown under the title: they come in once the case has opened
    expect(await page.evaluate(() => window.__arcaneHome?.views ?? null)).toBe(false);
    await page.screenshot({ path: `${SHOTS}/01_tap_to_continue.png` });
    await tapOffer(page, "tap");
    await expect.poll(() => page.evaluate(() => window.__arcaneHome?.views ?? null), { timeout: 60_000 }).toBe(true);
    await page.screenshot({ path: `${SHOTS}/02_home_entry.png` }); // home's views coming in by their title entry tweens
    await expect(titleOf(page)).toHaveCount(0, { timeout: 60_000 });
    await expect(homeReady(page)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/02_home.png` });

    // Connect again: the intro was seen, the title starts at its case
    await reloadToForm(page);
    await connect(page);
    await expect(titleOf(page)).toBeVisible({ timeout: 120_000 });
    await expect.poll(() => offers(page, "tap"), { timeout: 180_000 }).toBe(true);
    expect(await offers(page, "skip")).toBe(false);
    await page.screenshot({ path: `${SHOTS}/03_case.png` });
    await tapOffer(page, "tap");
    await expect(titleOf(page)).toHaveCount(0, { timeout: 60_000 });
    await expect(homeReady(page)).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("without the app package: no title, Connect goes straight home", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(5 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }, undefined, undefined, { passTitle: false });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    test.skip(await connectScreen(page), "the profile has the app package (the test with it covers this one)");
    await connect(page);
    await expect(homeReady(page)).toBeVisible({ timeout: 180_000 });
    await expect(titleOf(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__arcaneTitle === undefined)).toBe(true);
    await page.screenshot({ path: `${SHOTS}/10_home_without_title.png` });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
