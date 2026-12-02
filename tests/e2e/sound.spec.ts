import { expect, test, type Page } from "@playwright/test";
import { HUD_SETTINGS } from "../../src/screens/home-social";
import { TOGGLES } from "../../src/screens/settings-bindings";
import { skipTutorialFirst } from "./new-account";
import { create } from "@bufbuild/protobuf";
import { SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// Sound end to end, as a player hears it: nothing plays before the first gesture (the browser's autoplay rule); the
// press on Connect starts the audio context, the home screen's view starts its music and the output carries signal;
// a tap on the settings button plays its click sound; the settings' music switch silences the music and brings it back.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server), the persistent Chromium profile with
// the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

const log = (page: Page) => page.evaluate(() => window.__arcaneSound?.log() ?? Promise.resolve([] as string[]));
const level = (page: Page) => page.evaluate(() => window.__arcaneSound?.level() ?? 0);
const music = (page: Page) => page.evaluate(() => (window.__arcaneSound?.playing() ?? []).filter((p) => p.music).map((p) => p.name));

test("the first gesture starts the sound; home plays its music; a button's tap plays its click; the music switch mutes it", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(5 * 60_000);
  const context = await launchProfile({ viewport: { width: 1280, height: 720 }, args: ["--autoplay-policy=user-gesture-required"] });
  const page = await context.newPage();
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    // a new account, its tutorial skipped on the server, then the page opened afresh (no gesture on it yet)
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)), { timeout: 60_000 }).not.toBeNull();
    const conn = new Connection(url.origin);
    await conn.login((await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!);
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    } finally {
      conn.close();
    }
    await page.goto(url.href);
    await ensureContent(page);
    expect(await page.evaluate(() => window.__arcaneSound?.running() ?? false)).toBe(false);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(page.locator(".screen.home[data-ready=\"true\"]")).toBeVisible({ timeout: 120_000 });
    expect(await page.evaluate(() => window.__arcaneSound?.running() ?? false)).toBe(true);
    // the home view's trigger starts the menu music, and the output is not silent
    await expect.poll(() => music(page), { timeout: 60_000 }).toEqual(["Mus_Menu_Main"]);
    await expect.poll(() => level(page), { timeout: 30_000 }).toBeGreaterThan(0.01);
    // a tap on the HUD's settings button plays its click sound
    const before = (await log(page)).length;
    await tap(page, 1, HUD_SETTINGS);
    await expect(page.locator('.screen.settings[data-ready="true"]')).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await log(page)).slice(before).filter((n) => !n.startsWith("music:")), { timeout: 10_000 }).not.toEqual([]);
    // the music switch off: the music plays on, silent; on again: heard again
    await tap(page, 0, TOGGLES.music);
    await expect.poll(() => level(page), { timeout: 10_000 }).toBeLessThan(0.001);
    expect(await music(page)).toEqual(["Mus_Menu_Main"]);
    await tap(page, 0, TOGGLES.music);
    await expect.poll(() => level(page), { timeout: 10_000 }).toBeGreaterThan(0.01);
  } finally {
    await context.close();
  }
});
