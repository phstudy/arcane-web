import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { INVENTORY } from "../../src/screens/collection-bindings";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_COLLECTION, HUD_HOME } from "../../src/screens/home-bindings";
import { INBOX } from "../../src/screens/inbox-bindings";
import { HOME_INBOX, HOME_INBOX_BADGE } from "../../src/screens/home-quests";
import { DETAILS, DETAILS_BADGES } from "../../src/screens/unit-details-bindings";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";

// The red badges end to end, as a player meets them: a new account (its welcome mail unread) is given over the
// server's admin API a unit at 2 stars and the tokens and gold for its next star. Home shows the
// COLLECTION badge (a unit can be promoted) and the inbox's unread count; the collection's card and the unit's PROMOTE
// carry their dots; reading a mail takes the inbox's count down by one, and leaving the inbox (every mail read, as the
// game's inbox does) takes the mail out of the home count. Steps are screenshotted to
// ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server with its admin API on
// (ARCANE_ADMIN_ENABLED, password-less on a loopback-bound server or ARCANE_E2E_ADMIN_PASSWORD); the persistent
// Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that origin, else ARCANE_E2E_CONTENT_ZIP is
// imported first. No battle server is needed.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/badges";

// a unit of the v29 content set and its tokens
const UNIT = 1736798772274835;
const TOKENS = 6923411322327805;
const GOLD = 13;
const INVENTORY_BADGE = "Overlay Canvas/Left column/Inventory/Badge";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (arcane-server with its admin API on)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

/** the count a shown badge of tree `tree` at `path` shows (0: hidden) */
const badge = (page: Page, tree: number, path: string) => page.evaluate(([t, p]) => window.__arcaneBadges?.find((b) => b.tree === t && b.path.endsWith(p))?.count ?? 0, [tree, path] as const);
const count = (p: Player, id: number) => p.itemInventory.filter((i) => Number(i.id) === id).reduce((n, i) => n + Number(i.count), 0);

test("home, the collection and the unit show what the player can do; reading mail takes the inbox count down", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(20 * 60_000);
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
    await skipTutorialFirst(page); // a new account starts in the tutorial battle
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const player = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      const me = await player();
      const api = await admin(url.origin, "badges-e2e");
      await api.post(`players/${me.id}/units`, { units: [UNIT], rarity: 2, level: 30, gear_tier: 3 });
      const give = async (item: number, want: number) => {
        const have = count(await player(), item);
        if (have < want) await api.post(`players/${me.id}/items`, { item_id: item, delta: want - have });
      };
      await give(TOKENS, 25);
      await give(GOLD, 100_000);
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and every guide step (they hold back other taps)
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");

      // home: COLLECTION counts what the units can do, the inbox its unread mail (with the unread news and the daily login:
      // the home badge counts those too)
      await expect.poll(() => badge(page, 0, INVENTORY_BADGE), { timeout: 60_000 }).toBeGreaterThan(0);
      await expect.poll(() => badge(page, 0, HOME_INBOX_BADGE), { timeout: 60_000 }).toBeGreaterThan(0);
      const homeInbox = await badge(page, 0, HOME_INBOX_BADGE);
      await snap(page, "home");

      // the collection: the unit's card has its dot; its details: PROMOTE has one
      await tap(page, 0, HOME_COLLECTION);
      await ready(page, "roster");
      await expect.poll(() => badge(page, 1, `${INVENTORY.content.split("/").pop()}/UnitInventoryListItem/Badge`)).toBeGreaterThan(0);
      await snap(page, "collection");
      await tap(page, 1, `${INVENTORY.content}/#0`);
      await ready(page, "unit-details");
      await expect.poll(() => page.evaluate(() => (window.__arcaneBadges ?? []).map((b) => b.path)), { timeout: 120_000 }).toContainEqual(expect.stringContaining(DETAILS_BADGES.promote.split("/").slice(-3).join("/")));
      await snap(page, "details");
      // PROMOTE raises the collection score: the collection power toast slides down over the screen
      await tap(page, 0, DETAILS.promote);
      await expect.poll(() => page.evaluate(() => window.__arcaneToasts ?? []), { timeout: 60_000 }).toContainEqual({ kind: "power", value: expect.stringMatching(/^\d/) });
      await snap(page, "power_toast");

      // the inbox: open the first (unread) mail, then home again: one fewer
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and every guide step (they hold back other taps)
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
      await tap(page, 0, HOME_INBOX);
      await ready(page, "inbox");
      await expect.poll(() => badge(page, 0, INBOX.mailBadge)).toBeGreaterThan(0);
      const unread = await badge(page, 0, INBOX.mailBadge);
      await tap(page, 0, `${INBOX.content}/#0`);
      await expect.poll(() => badge(page, 0, INBOX.mailBadge), { timeout: 60_000 }).toBe(unread - 1);
      await snap(page, "inbox_read");
      // the open mail takes every tap: one outside it (here where the header's home button is) closes it
      await tap(page, 1, HUD_HOME);
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup ?? null)).toBeNull();
      // leaving the inbox marks every mail read, as the game's inbox does when it closes: home counts no mail then,
      // only its other inputs (the unread news, the daily login)
      await tap(page, 1, HUD_HOME);
      await ready(page, "home");
      await expect.poll(() => badge(page, 0, HOME_INBOX_BADGE), { timeout: 60_000 }).toBe(homeInbox - unread);
      await snap(page, "home_after_read");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
