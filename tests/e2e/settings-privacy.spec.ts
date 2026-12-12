import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { HUD_SETTINGS } from "../../src/screens/home-social";
import { CCPA, PRIVACY } from "../../src/screens/privacy-popups";
import { SETTINGS } from "../../src/screens/settings-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect, reloadToForm } from "../support/connect";

// The settings' privacy popups end to end, as a player uses them: PRIVACY SETTINGS shows the three choices ON; CHANGE
// turns one OFF, and it stays OFF when the popup opens again; PRIVACY / TERMS opens the privacy links, whose privacy
// policy opens its page (the page's address the hook lists). Steps are screenshotted to test-results/e2e/settings-privacy/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server), the persistent Chromium profile
// with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/settings-privacy";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const privacy = (page: Page) => page.evaluate(() => window.__arcanePrivacy ?? null);

test("privacy settings: a choice changed stays changed; the privacy links open their pages", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    const anonId = await skipTutorialFirst(page);
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    conn.close();
    await reloadToForm(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await tap(page, 1, HUD_SETTINGS);
    await ready(page, "settings");
    await snap(page, "settings");

    await tap(page, 0, SETTINGS.privacySettings);
    await ready(page, "privacy-settings");
    const on = "Current status: ON";
    expect(await privacy(page)).toEqual({ thirdPartyAds: on, internalAds: on, usageSharing: on });
    await snap(page, "privacy_settings");
    await tap(page, 0, PRIVACY.internalAds.change);
    await expect.poll(async () => (await privacy(page))?.internalAds).toBe("Current status: OFF");
    await tap(page, 0, PRIVACY.close);
    await expect(page.locator(".screen.privacy-settings")).toHaveCount(0);
    await tap(page, 0, SETTINGS.privacySettings);
    await ready(page, "privacy-settings");
    expect((await privacy(page))!.internalAds).toBe("Current status: OFF");
    await snap(page, "privacy_changed");
    await tap(page, 0, PRIVACY.close);
    await expect(page.locator(".screen.privacy-settings")).toHaveCount(0);

    await tap(page, 0, SETTINGS.privacyPolicy);
    await ready(page, "privacy-links");
    await snap(page, "privacy_links");
    await tap(page, 0, CCPA.privacy);
    await expect.poll(() => page.evaluate(() => window.__arcanePrivacyLinks?.length ?? 0)).toBe(1);
    expect((await page.evaluate(() => window.__arcanePrivacyLinks!))[0]).toMatch(/^https:\/\//);
    await tap(page, 0, CCPA.close);
    await expect(page.locator(".screen.privacy-links")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
