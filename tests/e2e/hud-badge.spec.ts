import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { ClaimDailyLoginRequestSchema, ClaimDailyLoginResponseSchema, PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_COLLECTION } from "../../src/screens/home-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The header's home button counts what the home's daily quest button counts (finished daily quests, lifetime quests,
// passholder quests) on every screen that shows it, as a player meets it: a level-90 account claims today's check-in
// (the daily quest to collect it is then finished); home's DAILY QUESTS shows the count, and the collection's header
// shows the same count on its home button.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its admin API on; the
// persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin, else
// ARCANE_E2E_CONTENT_ZIP is imported first. No battle server is needed.

const SERVER = process.env.ARCANE_E2E_SERVER;
const DAILY_BADGE = "Overlay Canvas/Daily Activity Button/Badge";
const HOME_BUTTON_BADGE = "Overlay Canvas/Home Button/Badge";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on)");

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready], .status:has-text("Could not")`);
  await expect(shown.first()).toBeVisible({ timeout: 120_000 });
  const failed = page.locator('.status:has-text("Could not")');
  if (await failed.count()) throw new Error(await failed.innerText());
}

/** the count of the shown badge whose path ends with `path` in any of the screen's trees (0: hidden) */
const badge = (page: Page, path: string) => page.evaluate((p) => window.__arcaneBadges?.find((b) => b.path.endsWith(p))?.count ?? 0, path);

test("the header's home button counts the finished daily quests on an inner screen, as home's DAILY QUESTS does", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(20 * 60_000);
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear()); // a new account
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    try {
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      await (await admin(url.origin, "hud-badge-e2e")).post(`players/${me.id}/level`, { level: 90 });
      // today's check-in (already taken when connecting claimed it): its daily quest is finished
      await conn.call("claim_daily_login", create(ClaimDailyLoginRequestSchema, {}), ClaimDailyLoginResponseSchema).catch(() => undefined);
    } finally {
      conn.close();
    }
    await page.reload();
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await expect.poll(() => badge(page, DAILY_BADGE), { timeout: 60_000 }).toBeGreaterThan(0);
    const daily = await badge(page, DAILY_BADGE);

    const at = await page.evaluate((p) => window.__arcaneLocate?.(0, p) ?? null, HOME_COLLECTION);
    expect(at?.onScreen).toBe(true);
    await page.mouse.click(at!.x, at!.y);
    await ready(page, "roster");
    await expect.poll(() => badge(page, HOME_BUTTON_BADGE), { timeout: 60_000 }).toBe(daily);
  } finally {
    await context.close();
  }
});
