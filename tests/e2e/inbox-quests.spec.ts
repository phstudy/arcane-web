import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  PlayerActivityType,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { abbreviated } from "../../src/ui/number-format";
import { GEMS, HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_INBOX, HOME_QUESTS } from "../../src/screens/home-quests";
import { INBOX, POPUP } from "../../src/screens/inbox-bindings";
import { DAILY, QuestTab, TABS } from "../../src/screens/quests-bindings";
import { isComplete } from "../../src/screens/quests-data";
import { AD_REWARD } from "../../src/screens/ad-reward-popup";
import { CHOOSE } from "../../src/screens/campaign-chests";
import { PACK } from "../../src/screens/store-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { packSummary } from "./pack";
import { ensureContent } from "../support/content";
import { pressConnect, reloadToForm } from "../support/connect";

// The daily loop's claims end to end, as a player does them: a new account on a running arcane-server (no battle
// server needed) opens the inbox from the home screen, opens the welcome mail and claims its attachments (CLAIM tapped
// twice: one claim), then opens the daily quests from the DAILY QUESTS tile and claims the done check-in quest; the
// header and the server agree on the gems after each. Steps are screenshotted to test-results/e2e/inbox-quests/.
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. http://127.0.0.1:18590/play/); the
// persistent Chromium profile (ARCANE_E2E_PROFILE, default test-results-persistent/e2e-chromium) has the content set
// imported for that origin. The account skips the tutorial and checks in over the protocol (setup a player would do
// on other screens), so it has its daily quests and one of them done.

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = "test-results/e2e/inbox-quests";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

/** Turns the wheel over the screen's middle until node `path` of tree `tree` is drawn on screen (a list scrolled to it). */
async function scrollTo(page: Page, tree: number, path: string): Promise<void> {
  const shown = () => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const);
  await page.mouse.move(560, 500);
  await expect
    .poll(async () => (await shown()) || (await page.mouse.wheel(0, 200), false), { message: `${tree}:${path} scrolled on screen` })
    .toBe(true);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const gems = (p: Player) => p.itemInventory.filter((i) => i.id === BigInt(GEMS)).reduce((n, i) => n + i.count, 0n);

test("the welcome mail and a done daily quest are claimed once each, and the header shows the server's gems", async ({ browserName }) => {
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
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await pressConnect(page);
    await ready(page, "home");

    // setup over the protocol, as the same account: daily quests (no tutorial); the check-in quest is done by today's
      // daily login, which the account claimed (new-account.ts)
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const server = async () => (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);

      await reloadToForm(page);
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await pressConnect(page);
      await ready(page, "home");
      await snap(page, "home");
      const start = gems(await server());

      // inbox → the welcome mail → CLAIM (twice) → the mail leaves the list
      await tap(page, 0, HOME_INBOX);
      await ready(page, "inbox");
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.list.rows.length ?? 0)).toBeGreaterThan(0);
      await snap(page, "inbox");
      const rows = await page.evaluate(() => window.__arcaneInbox!.list.rows);
      const withItems = await (async () => {
        for (let i = 0; i < rows.length; i++) {
          await tap(page, 0, `${INBOX.content}/#${i}`);
          await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup !== null)).toBe(true);
          const popup = (await page.evaluate(() => window.__arcaneInbox!.popup))!;
          if (popup.buttons.includes("claim")) return { i, popup };
          await page.mouse.click(4, 716); // outside the popup: closes it
          await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup ?? null)).toBeNull();
        }
        throw new Error("no mail with attachments");
      })();
      expect(withItems.popup.attachments.length).toBeGreaterThan(0);
      await snap(page, "mail");
      const claimAt = (await page.evaluate((p) => window.__arcaneLocate!(2, p), POPUP.claim))!;
      await page.mouse.click(claimAt.x, claimAt.y);
      await page.mouse.click(claimAt.x, claimAt.y);
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup ?? null)).toBeNull();
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox!.list.rows.length)).toBe(rows.length - 1);
      await expect(page.locator(".screen.inbox .notice")).toHaveCount(0);
      await snap(page, "inbox_claimed");
      const afterMail = gems(await server());
      expect(afterMail).toBeGreaterThan(start);

      // home → INBOX again: the server lists the claimed mail again; it shows no attachments and no CLAIM, only DELETE
      await tap(page, 1, HUD_BACK);
      await ready(page, "home");
      expect((await page.evaluate(() => window.__arcaneHome!)).gems).toBe(abbreviated(afterMail));
      await tap(page, 0, HOME_INBOX);
      await ready(page, "inbox");
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.list.rows.length ?? 0)).toBe(rows.length);
      const again = await page.evaluate(() => window.__arcaneInbox!.list.rows);
      const claimedRow = again.findIndex((r) => withItems.popup.subject.endsWith(r.subject));
      expect(claimedRow).toBeGreaterThanOrEqual(0);
      expect(again[claimedRow]!.unread).toBe(false);
      await tap(page, 0, `${INBOX.content}/#${claimedRow}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup?.buttons ?? null)).toEqual(["delete"]);
      expect((await page.evaluate(() => window.__arcaneInbox!.popup!)).attachments).toEqual([]);
      await snap(page, "mail_claimed_reopened");
      await page.mouse.click(4, 716);
      await tap(page, 1, HUD_BACK);
      await ready(page, "home");

      // home → DAILY QUESTS → the done check-in quest → CLAIM (twice)
      await tap(page, 0, HOME_QUESTS.tile);
      await ready(page, "quests");
      await expect.poll(() => page.evaluate(() => window.__arcaneQuests?.rows.length ?? 0)).toBeGreaterThan(0);
      await snap(page, "quests");
      const quests = await page.evaluate(() => window.__arcaneQuests!);
      const done = quests.rows.findIndex((r) => r.done);
      expect(done).toBeGreaterThanOrEqual(0);
      await tap(page, 1, `${DAILY.content}/#${done}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneQuests!.buttons)).toEqual(["claim"]);
      await snap(page, "quest_selected");
      const before = await server();
      const claim = (await page.evaluate((p) => window.__arcaneLocate!(1, p), DAILY.claim))!;
      await page.mouse.click(claim.x, claim.y);
      await page.mouse.click(claim.x, claim.y);
      await expect.poll(() => page.evaluate(() => window.__arcaneQuests!.rows.length)).toBe(quests.rows.length - 1);
      await expect(page.locator(".screen.quests .notice")).toHaveCount(0);
      await snap(page, "quest_claimed");
      const after = await server();
      expect(after.activities.length).toBe(before.activities.length - 1);

      // a done quest with reward choices (when the day has one): CLAIM opens the choose-reward popup, an option per
      // choice; an option's CLAIM takes that choice and shows the granted items
      const choosing = after.activities.find((a) => a.rewardChoices.length > 0 && a.currentValue >= a.requiredValue);
      test.info().annotations.push({ type: "reward choice quest", description: String(choosing?.definitionId ?? "none") });
      if (choosing) {
        const shown = await page.evaluate(() => window.__arcaneQuests!);
        const row = shown.withChoices.find((i) => shown.rows[i]!.done) ?? -1;
        if (row >= 0) {
          await scrollTo(page, 1, `${DAILY.content}/#${row}`);
          await tap(page, 1, `${DAILY.content}/#${row}`);
          await page.mouse.click(claim.x, claim.y);
          await expect.poll(() => page.evaluate(() => window.__arcaneQuests?.choosing ?? null)).toBe(choosing.rewardChoices.length);
          await snap(page, "quest_choose_reward");
          await tap(page, 3, `${CHOOSE.options}/#0/${CHOOSE.claim}`);
          await ready(page, "pack-opening");
          await packSummary(page);
          await tap(page, 0, PACK.continue);
          await ready(page, "quests");
        }
      }

      // the watch-a-video quest (listed last): one CLAIM is one video, 0 / 3 → 1 / 3, here and on the server
      const watchAd = (p: Player) => p.activities.find((a) => a.type === PlayerActivityType.DAILY_WATCH_AD_PLAYER_ACTIVITY);
      expect(watchAd(after)?.currentValue).toBe(0n);
      const last = (await page.evaluate(() => window.__arcaneQuests!.rows.length)) - 1;
      await scrollTo(page, 1, `${DAILY.content}/#${last}`);
      await tap(page, 1, `${DAILY.content}/#${last}`);
      await expect.poll(() => page.evaluate((i) => window.__arcaneQuests!.rows[i]!.progress, last)).toBe("0 / 3");
      await expect.poll(() => page.evaluate(() => window.__arcaneQuests!.buttons)).toEqual(["claim"]);
      await page.mouse.click(claim.x, claim.y);
      await expect.poll(() => page.evaluate((i) => window.__arcaneQuests!.rows[i]!.progress, last)).toBe("1 / 3");
      expect(watchAd(await server())?.currentValue).toBe(1n);
      await expect(page.locator(".screen.quests .notice")).toHaveCount(0);
      // the video's reward popup lists what it gave; CONTINUE closes it
      await expect.poll(() => page.evaluate(() => window.__arcaneQuests?.adReward?.items?.length ?? 0)).toBeGreaterThan(0);
      await snap(page, "video_quest_claimed");
      await tap(page, 3, AD_REWARD.continue); // the popup is drawn over the tabs, the daily view and the header

      await expect.poll(() => page.evaluate(() => window.__arcaneQuests?.adReward ?? null)).toBeNull();
      const afterVideo = await server();

      // the LIFETIME tab: a row for each lifetime quest the server holds (a new account starts every quest line), the
      // done ones checked; DAILY comes back
      const lifetime = afterVideo.activities.filter((a) => a.type === PlayerActivityType.LIFETIME_PLAYER_ACTIVITY);
      expect(lifetime.length).toBeGreaterThan(0);
      await tap(page, 0, TABS[QuestTab.Achievements]);
      await ready(page, "achievements");
      await expect.poll(() => page.evaluate(() => window.__arcaneAchievements?.rows.length ?? 0)).toBe(lifetime.length);
      const achievements = (await page.evaluate(() => window.__arcaneAchievements))!;
      expect(achievements.allComplete).toBe(false);
      expect(achievements.rows.filter((r) => r.done)).toHaveLength(lifetime.filter(isComplete).length);
      await snap(page, "lifetime_quests");
      await tap(page, 0, TABS[QuestTab.Daily]);
      await ready(page, "quests");

      await tap(page, 2, HUD_BACK);
      await ready(page, "home");
      expect((await page.evaluate(() => window.__arcaneHome!)).gems).toBe(abbreviated(gems(afterVideo)));
      await snap(page, "home_after");
    } finally {
      conn.close();
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
