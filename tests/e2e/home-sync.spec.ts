import { expect, test, type Page } from "@playwright/test";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_INBOX } from "../../src/screens/home-quests";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// What the home screen asks of the server each time it shows, as far as a player could see it: the quest chapters are
// synced (sync_quest_chapters) when home shows, and again when it shows after another screen; the server answers and
// nothing on the screen fails (the game does nothing with the answer, so the request on the wire is what there is to
// see).
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server), the persistent Chromium profile
// with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;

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

test("home syncs the quest chapters each time it shows", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(5 * 60_000);
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // the RPC names the page sends over its websocket (each request carries its name)
  let sent = 0;
  page.on("websocket", (ws) => ws.on("framesent", (f) => void (Buffer.from(f.payload).includes("sync_quest_chapters") && sent++)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    await expect.poll(() => sent).toBe(1);
    // another screen, then home again: synced again
    await tap(page, 0, HOME_INBOX);
    await ready(page, "inbox");
    await tap(page, 1, HUD_BACK);
    await ready(page, "home");
    await expect.poll(() => sent).toBe(2);
    await expect(page.locator(".screen.home .notice")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
