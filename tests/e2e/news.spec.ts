import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_INBOX } from "../../src/screens/home-quests";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { INBOX } from "../../src/screens/inbox-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The news end to end, as a player opens it: the inbox's NEWS shows the server's news page in the player's language
// under the header (back and home only); back returns to the inbox. Screenshotted to test-results/e2e/news/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/news";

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

test("the inbox's NEWS shows the server's news page; back returns to the inbox", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const id = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
      await (await admin(url.origin, "news-e2e")).level(id, 30);
    } finally {
      conn.close();
    }
    await page.goto(url.href);
    await skipTutorialFirst(page);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await tap(page, 0, HOME_INBOX);
    await ready(page, "inbox");
    await tap(page, 0, INBOX.newsletter);
    await ready(page, "news");
    const frame = page.frameLocator("iframe.news-page");
    await expect(frame.locator("body")).toContainText(/NEWS/i, { timeout: 30_000 });
    expect(new URL((await page.locator("iframe.news-page").getAttribute("src"))!).pathname).toBe("/news/english");
    await page.screenshot({ path: `${SHOTS}/00_news.png` });
    await tap(page, 1, HUD_BACK);
    await ready(page, "inbox");
    await expect(page.locator("iframe.news-page")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
