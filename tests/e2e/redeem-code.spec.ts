import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { GOLD, HUD_SETTINGS } from "../../src/screens/home-bindings";
import { REDEEM } from "../../src/screens/redeem-code";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { LOADS, tapStill } from "../support/still-tap";

// Settings > REDEEM CODE, as a player uses it: the server's admin makes a code granting 500 gold; the player opens the
// settings, types it with a space and a dash (the field keeps letters and digits), SUBMIT: the gold opens as a pack
// and the server holds 500 more. The same code again is refused: the alert says the code is invalid or has expired.
// Steps are screenshotted to test-results/e2e/redeem-code/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/redeem-code";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: LOADS });
  if (await failed.count()) throw new Error(await failed.innerText());
}

async function type(page: Page, text: string): Promise<void> {
  await page.locator(".view-input").fill(text);
  await page.locator(".view-input").press("Enter");
}

const gold = (p: Player) => p.itemInventory.filter((i) => i.id === BigInt(GOLD)).reduce((n, i) => n + i.count, 0n);
const redeem = (page: Page) => page.evaluate(() => window.__arcaneSettings?.redeem ?? null);

test("a code from the server's admin is redeemed once from the settings: its items open as a pack; again, it is refused", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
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
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      // before Connect: the guide steps the skip brings are dismissed then, not shown over home when the tap comes
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const code = `E2E${Date.now().toString(36).toUpperCase()}`;
      await (await admin(url.origin, "redeem-code-e2e")).post("redemption-codes", { code, items: [{ item_id: GOLD, count: 500 }] });
      const before = gold(await server());
      await skipTutorialFirst(page);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // --- the settings: the REDEEM CODE row, its field empty
      await tapStill(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await expect.poll(() => redeem(page)).toEqual({ shown: true, code: "", placeholder: true, submit: true });
      await page.screenshot({ path: `${SHOTS}/00_settings.png` });

      // --- typed with a space and a dash: the field keeps the letters and digits; SUBMIT opens the gold as a pack
      await tapStill(page, 0, REDEEM.input);
      await type(page, `${code.slice(0, 3)} ${code.slice(3, 5)}-${code.slice(5)}`);
      await expect.poll(async () => (await redeem(page))?.code).toBe(code);
      await page.screenshot({ path: `${SHOTS}/01_code_typed.png` });
      await tapStill(page, 0, REDEEM.button);
      await ready(page, "pack-opening");
      await expect.poll(async () => gold(await server())).toBe(before + 500n);
      await page.screenshot({ path: `${SHOTS}/02_pack_opening.png` });

      // --- the same code again: refused, the alert says so
      await page.goto(url.href);
      await skipTutorialFirst(page);
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await tapStill(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await tapStill(page, 0, REDEEM.input);
      await type(page, code);
      await tapStill(page, 0, REDEEM.button);
      await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.dialog ?? null)).toBe("The code you have entered is invalid or has expired. Please try again momentarily.");
      await page.screenshot({ path: `${SHOTS}/03_refused.png` });
      expect(gold(await server())).toBe(before + 500n);
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
