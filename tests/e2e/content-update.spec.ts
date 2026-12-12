import { mkdirSync } from "node:fs";
import { expect, test, type Page, type Route } from "@playwright/test";
import { HOME_STORE } from "../../src/screens/store-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The content update on a change of screen, as a player meets it: on home, five minutes later (the page's clock moved
// on), the STORE tile changes screen with the update due: the server's status and metadata are asked again, and the
// store is made only once the metadata has come back (held here: no store meanwhile). A day later (the clock past the
// player's day end) the change of screen back home asks for the player again. Steps are screenshotted to
// test-results/e2e/content-update/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on a running arcane-server (e.g. http://127.0.0.1:18590/play/);
// the persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/content-update";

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

test("a due content update finishes before the next screen is made", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // the requests sent over the game socket (an RPC's envelope names it: "player" as its length byte and its name)
  const rpcs: string[] = [];
  page.on("websocket", (ws) => ws.on("framesent", (f) => rpcs.push(Buffer.from(f.payload).toString("latin1"))));
  const sentPlayer = () => rpcs.some((f) => f.includes("\x06player"));
  try {
    await page.clock.install({ time: new Date("2026-11-27T10:00:00Z") });
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");

    // five minutes on: the next change of screen runs the update; its metadata answer is held
    let held: Route | null = null;
    await page.route("**/meta", (route) => {
      held = route;
    });
    await page.clock.fastForward("05:01");
    await tap(page, 0, HOME_STORE);
    await expect.poll(() => held !== null, { message: "the update asks for the metadata" }).toBe(true);
    await expect(page.locator(".screen.store")).toHaveCount(0); // not made while the update runs
    await page.screenshot({ path: `${SHOTS}/00_update_running.png` });
    // let the held answer through, then stop holding (unrouting first hands the held route on by itself)
    await held!.continue();
    await page.unroute("**/meta");
    await ready(page, "store");
    await page.screenshot({ path: `${SHOTS}/01_store_after_update.png` });

    // a day on (the page's clock past the player's day end): the next change of screen asks for the player again
    rpcs.length = 0;
    await page.clock.fastForward("24:01:00");
    await tap(page, 2, HUD_BACK);
    await ready(page, "home");
    expect(sentPlayer(), "the player asked for again").toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
