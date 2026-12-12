import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  ClubInvitePolicy,
  ClubInviteRequestSchema,
  ClubInviteResponseSchema,
  ClubSupportRequestType,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  RequestClubSupportRequestSchema,
  RequestClubSupportResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { HOME_CLUB_SUPPORT } from "../../src/screens/home-club-support";
import { admin } from "./admin";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { LOADS, tapStill } from "../support/still-tap";
import { pressConnect, reloadToForm } from "../support/connect";

// Home's club requests gift box, as a player uses it: in a club with no request waiting, home shows no box; once a
// clubmate asks for support, home (entered again) shows the box with 1; a tap opens the club's REQUESTS with that
// request to fulfil. Steps are screenshotted to test-results/e2e/club-support-box/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on an arcane-server whose admin API is open), the persistent
// Chromium profile with the content set imported for that origin (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/club-support-box";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: LOADS });
  if (await failed.count()) throw new Error(await failed.innerText());
}

async function enterHome(page: Page): Promise<void> {
  await reloadToForm(page);
  await skipTutorialFirst(page);
  await pressConnect(page);
  await ready(page, "home");
}

/** the box's count once home has asked for the club's requests (null: hidden) */
const box = (page: Page) => page.evaluate(() => (window.__arcaneHome && "clubSupport" in window.__arcaneHome ? window.__arcaneHome.clubSupport : undefined));

test("home's club requests gift box counts a clubmate's support request and opens the club's REQUESTS", async ({ browserName }) => {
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
    await reloadToForm(page);
    await ensureContent(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const other = new Connection(url.origin);
    await other.login(crypto.randomUUID());
    const playerOf = async (c: Connection): Promise<Player> => (await c.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      await other.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const me = await playerOf(conn);
      const them = await playerOf(other);
      const api = await admin(url.origin, "club-support-box-e2e");
      await api.level(me.id, 30);
      await api.level(them.id, 30);
      const settings = { invitePolicy: ClubInvitePolicy.OPEN_INVITE_POLICY, levelRequirement: 1n };
      const club = (await other.call("create_club", create(CreateClubRequestSchema, { name: `Helpers ${them.id.slice(0, 5)}`, settings }), CreateClubResponseSchema)).club!;
      expect((await conn.call("invite_to_club", create(ClubInviteRequestSchema, { clubId: club.id, playerId: me.id }), ClubInviteResponseSchema)).club?.roster.length).toBe(2);

      // --- in the club, nothing asked: no box
      await enterHome(page);
      await expect.poll(() => box(page)).toBeNull();
      await page.screenshot({ path: `${SHOTS}/00_home_no_requests.png` });

      // --- the clubmate asks for support: home entered again counts it
      await other.call("request_club_support", create(RequestClubSupportRequestSchema, { supportRequestType: ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY }), RequestClubSupportResponseSchema);
      await enterHome(page);
      await expect.poll(() => box(page)).toBe("1");
      await page.screenshot({ path: `${SHOTS}/01_home_box.png` });

      // --- the box opens the club's REQUESTS, the clubmate's request there to fulfil
      await tapStill(page, 0, HOME_CLUB_SUPPORT.button);
      await ready(page, "club-requests");
      await expect.poll(() => page.evaluate(() => window.__arcaneClubRequests?.rows.map((r) => [r.kind, r.buttons]))).toEqual([["support", ["fulfill"]]]);
      await page.screenshot({ path: `${SHOTS}/02_club_requests.png` });
      expect(errors).toEqual([]);
    } finally {
      conn.close();
      other.close();
    }
  } finally {
    await context.close();
  }
});
