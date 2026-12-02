import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { SPECIAL_OFFER } from "../../src/screens/special-offer-popup";
import { STORE_DETAILS } from "../../src/screens/store-details";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// Home's special offer popup, as a player meets it: a new account enters home (today's daily login taken) and home
// shows the server's first special offer in its window (the large special offer window). Its info opens the offer's
// details over the popup, which close again; the close button closes the popup and home takes taps; home entered again
// soon after shows no popup of that offer (shown within its frequency). A last entry with the popup buys the offer: its
// price asks for CONFIRM, the second tap opens the store, which buys it, then its pack opening. Steps are screenshotted
// to test-results/e2e/special-offers/.
//
// Opt-in: ARCANE_E2E_SERVER, ARCANE_CONTENT_DIR, the persistent Chromium profile with the content set imported
// (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const CONTENT = process.env.ARCANE_CONTENT_DIR;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/special-offers";

test.skip(!SERVER || !CONTENT, "needs ARCANE_E2E_SERVER and ARCANE_CONTENT_DIR");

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

test("home's special offer popup: details, close, not again soon; buying it through the store", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    const anonId = await skipTutorialFirst(page, { keepOffers: true });
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await ready(page, "special-offer");
    const first = await page.evaluate(() => window.__arcaneSpecialOffer);
    expect(first).toMatchObject({ window: "special", details: false });
    expect(first!.name.length).toBeGreaterThan(0);
    await snap(page, "popup");

    // its details over the popup, closed again
    await tap(page, 0, `${SPECIAL_OFFER.specialWidget}/PackNameContainer`);
    await expect.poll(() => page.evaluate(() => window.__arcaneSpecialOffer?.details)).toBe(true);
    await snap(page, "details");
    await tap(page, 1, STORE_DETAILS.close);
    await expect.poll(() => page.evaluate(() => window.__arcaneSpecialOffer?.details)).toBe(false);

    // closed: home takes taps; that offer does not show again soon
    await tap(page, 0, SPECIAL_OFFER.specialClose);
    await expect(page.locator(".screen.special-offer")).toHaveCount(0);
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");
    await expect.poll(() => page.evaluate(() => window.__arcaneHomePopup)).toBe("none");
    // a second popup in the window may show another offer, never the one shown
    const again = await page.evaluate(() => window.__arcaneSpecialOffer);
    if (again) expect(again.name).not.toBe(first!.name);
    await snap(page, "home_again");

    // buying from the popup: CONFIRM, then the store buys it and opens its pack
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("arcane.specialOffers.")) localStorage.removeItem(k);
    });
    // the account can pay the offer's price (it may cost a currency a new account does not hold, e.g. an event's)
    const cost = first!.cost;
    if (cost) {
      const conn = new Connection(url.origin);
      await conn.login(anonId);
      const id = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
      conn.close();
      await (await admin(url.origin, "special-offers-e2e")).post(`players/${id}/items`, { item_id: cost.itemId, delta: cost.count });
    }
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "special-offer");
    expect((await page.evaluate(() => window.__arcaneSpecialOffer))?.name, "the offer bought is the one first shown").toBe(first!.name);
    await tap(page, 0, `${SPECIAL_OFFER.specialWidget}/StoreBuyButtons/CostButton`);
    await tap(page, 0, `${SPECIAL_OFFER.specialWidget}/StoreBuyButtons/CostButton`);
    await ready(page, "pack-opening");
    await snap(page, "bought");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
