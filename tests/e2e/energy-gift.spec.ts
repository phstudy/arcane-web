import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_QUESTS } from "../../src/screens/home-quests";
import { DAILY } from "../../src/screens/quests-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// The daily energy gifts end to end, as a player meets them: an account past the gifts' unlock level whose day has the
// afternoon gifts open opens the daily quests from home. The open gifts head the list (their timer
// says how long they stay open, AVAILABLE FOR), the first is selected with its energy as the reward and CLAIM; CLAIM
// (tapped twice: one claim) takes it: the server marks the gift claimed and grants the energy, the header follows, and
// the energy's next gift (opening later) moves below the quests with AVAILABLE IN. Steps are screenshotted to
// test-results/e2e/energy-gift/.
//
// The gifts open at set times of the player's day (17:00 for two hours, among others): the test asks the server what
// time of day it is in UTC and plays the account in the time zone where it is between 17:00 and 18:00 (an Etc/GMT
// zone; the browser runs in the same zone), so the result does not depend on when it runs.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/energy-gift";
/** the energies' afternoon gifts open at 17:00 of the player's day */
const GIFT_HOUR = 17;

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

/** The Etc/GMT zone in which the server's time of day is between GIFT_HOUR and GIFT_HOUR + 1 (its day end in UTC asked of a throwaway account). */
async function zoneForGift(origin: string): Promise<string> {
  const probe = new Connection(origin, { device: () => ({ timezone: "UTC", language: "English" }) });
  try {
    await probe.login(crypto.randomUUID());
    const dayEnd = Number((await probe.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.dayEndTimestamp);
    const utcHour = Math.floor((86400 - (dayEnd - Date.now() / 1000)) / 3600);
    let offset = GIFT_HOUR - utcHour;
    if (offset > 14) offset -= 24;
    if (offset < -12) offset += 24;
    // Etc/GMT zones carry the inverted sign: Etc/GMT-5 is UTC+5
    return offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
  } finally {
    probe.close();
  }
}

const held = (p: Player, id: bigint) => p.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
const quests = (page: Page) => page.evaluate(() => window.__arcaneQuests ?? null);

test("a daily energy gift: listed first while open, claimed once, its next gift listed after the quests", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(10 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  const timezone = await zoneForGift(url.origin);
  test.info().annotations.push({ type: "time zone", description: timezone });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 }, timezoneId: timezone });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  // the account is made in that zone (its day, and so its gifts' times, are counted there from its first login)
  const anonId = crypto.randomUUID();
  const conn = new Connection(url.origin, { device: () => ({ timezone, language: "English" }) });
  try {
    await conn.login(anonId);
    await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    await (await admin(url.origin, "energy-gift-e2e")).level((await server()).id, 30);

    await page.goto(url.href);
    await page.evaluate(([key, id]) => (localStorage.clear(), localStorage.setItem(key, id)), [anonIdKey(url.origin), anonId] as const);
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");
    // the browser's own login (its zone) left the account's day as it was
    expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe(timezone);

    await tap(page, 0, HOME_QUESTS.tile);
    await ready(page, "quests");
    await expect.poll(async () => (await quests(page))?.gifts.length ?? 0).toBeGreaterThan(0);
    const before = (await quests(page))!;
    await snap(page, "gifts");
    // the open gifts head the list; the first is selected: its energy is the reward, CLAIM
    const first = before.gifts[0]!;
    // (the campaign energy's gift shows once a campaign is open; a new account's first open gift is another energy's)
    expect(first).toMatchObject({ index: 0, prefix: "AVAILABLE FOR:" });
    expect(first.title).toMatch(/^FREE .*ENERGY$/);
    expect(first.time).toMatch(/^1h \d+m$/); // open until 19:00, an hour or more from now
    expect(before.buttons).toEqual(["claim"]);
    expect(before.rewards).toHaveLength(1);
    const energy = BigInt(first.itemId);
    const p0 = await server();
    const tracker = (p: Player) => p.energyTrackers.find((t) => t.itemId === energy)!;
    const claimed0 = tracker(p0).dailyGifts.filter((g) => g.claimed).length;

    // CLAIM twice: one claim
    const claim = (await page.evaluate((p) => window.__arcaneLocate!(1, p), DAILY.claim))!;
    await page.mouse.click(claim.x, claim.y);
    await page.mouse.click(claim.x, claim.y);
    await expect.poll(async () => (await quests(page))?.gifts.find((g) => g.itemId === first.itemId)?.prefix).toBe("AVAILABLE IN:");
    await expect(page.locator(".screen.quests .notice")).toHaveCount(0);
    const p1 = await server();
    expect(tracker(p1).dailyGifts.filter((g) => g.claimed).length).toBe(claimed0 + 1);
    expect(held(p1, energy)).toBeGreaterThan(held(p0, energy));
    // the energy's next gift (19:00) is listed after the quests now, opening in an hour or more
    const after = (await quests(page))!;
    const next = after.gifts.find((g) => g.itemId === first.itemId)!;
    expect(next.index).toBeGreaterThan(after.rows.length - after.gifts.filter((g) => g.prefix === "AVAILABLE IN:").length - 1);
    expect(next.time).toMatch(/^1h \d+m$/);
    await snap(page, "claimed");
    expect(errors).toEqual([]);
  } finally {
    conn.close();
    await context.close();
  }
});
