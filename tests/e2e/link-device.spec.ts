import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { UpdatePlayerProfileRequestSchema, UpdatePlayerProfileResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { DIALOG } from "../../src/screens/guide-dialog";
import { HUD_SETTINGS } from "../../src/screens/home-social";
import { LINK, SETTINGS } from "../../src/screens/settings-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile, prepareProfile } from "./profile";
import { ensureContent } from "../support/content";
import { pressConnect } from "../support/connect";

// Linking a second browser to an account through the settings, as two players' browsers do it: two browser profiles,
// each a new account on a running arcane-server. The first (the account to share) opens SETTINGS → LINK ACCOUNTS →
// GENERATE CODE and shows the server's link code with the time it has left; the second opens ENTER CODE, types that
// code and gets a verification code; the first, told the code was entered, shows the verification code field, takes
// the code and says it is done; the second, told so, keeps the first's account id and, after its OK, starts over as
// the first's account. Steps are screenshotted to ARCANE_E2E_SHOTS (default test-results/e2e/link-device).
//
// Opt-in: ARCANE_E2E_SERVER is the client's address on that server (e.g. tools/e2e-server.sh); the persistent Chromium
// profiles (ARCANE_E2E_PROFILE and ARCANE_E2E_PROFILE_2, default the first's path + "-second") have the content set
// imported for that origin, else ARCANE_E2E_CONTENT_ZIP is imported into them first.
const SERVER = process.env.ARCANE_E2E_SERVER;
const PROFILE = process.env.ARCANE_E2E_PROFILE ?? "test-results-persistent/e2e-chromium";
const PROFILE_2 = process.env.ARCANE_E2E_PROFILE_2 ?? `${PROFILE}-second`;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/link-device";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

const locate = (page: Page, tree: number, path: string) => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p) ?? null, [tree, path] as const);

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(async () => (await locate(page, tree, path))?.onScreen ?? false, { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await locate(page, tree, path))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const link = (page: Page) => page.evaluate(() => window.__arcaneSettings?.link ?? null);

/** a new account in its own browser profile, at home with the link popup open */
async function newAccountAtLink(profile: string, url: URL): Promise<{ context: BrowserContext; page: Page; anonId: string }> {
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }, profile);
  const page = await context.newPage();
  await page.goto(url.href);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
  await page.reload();
  await ensureContent(page, { profile });
  const anonId = await skipTutorialFirst(page);
  await pressConnect(page);
  await ready(page, "home");
  await tap(page, 1, HUD_SETTINGS);
  await ready(page, "settings");
  await tap(page, 0, SETTINGS.accountLink);
  await expect.poll(() => page.evaluate(() => window.__arcaneSettings?.open)).toBe("link");
  return { context, page, anonId };
}

async function typeInto(page: Page, field: string, text: string): Promise<void> {
  await tap(page, 3, field);
  await page.locator(".view-input").fill(text);
  await page.locator(".view-input").press("Enter");
}

test("a second browser links to an account with the server's link code and verification code", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(30 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const url = new URL(SERVER!);
  url.searchParams.set("e2e", "");
  const primary = await newAccountAtLink(PROFILE, url);
  // the setup step prepares the first profile only: the second gets the set here (kept for later runs)
  await prepareProfile(SERVER!, PROFILE_2);
  const secondary = await newAccountAtLink(PROFILE_2, url);
  const errors: string[] = [];
  for (const p of [primary.page, secondary.page]) {
    p.on("pageerror", (e) => errors.push(String(e)));
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  }
  try {
    expect(secondary.anonId).not.toBe(primary.anonId);
    await snap(primary.page, "primary_link");

    // the primary: GENERATE CODE → the server's link code and the time it has left
    await tap(primary.page, 3, LINK.generate);
    await expect.poll(() => link(primary.page).then((l) => l?.window)).toBe("generated");
    const generated = (await link(primary.page))!;
    expect(generated.code).toMatch(/^ARC[A-Z2-9]{6}$/);
    expect(generated.codeTimer).toMatch(/^(10m 0s|9m \d+s)$/);
    await snap(primary.page, "primary_code");

    // the secondary: ENTER CODE, the code typed, ENTER → its verification code
    await tap(secondary.page, 3, LINK.enter);
    await typeInto(secondary.page, LINK.input, generated.code.toLowerCase());
    await snap(secondary.page, "secondary_code_typed");
    await tap(secondary.page, 3, LINK.enterGo);
    await expect.poll(() => link(secondary.page).then((l) => l?.window)).toBe("verifyCode");
    const verification = (await link(secondary.page))!;
    expect(verification.verification).toMatch(/^[A-Z2-9]{6}$/);
    expect(verification.verificationTimer).toMatch(/m \d+s$/);
    await snap(secondary.page, "secondary_verification_code");

    // the primary, told the code was entered: the verification code field (the link code's time beside it)
    await expect.poll(() => link(primary.page).then((l) => l?.window)).toBe("verifyInput");
    await snap(primary.page, "primary_verify_field");
    await typeInto(primary.page, LINK.verifyField, "ZZZZZZ"); // a wrong code: the server refuses it, said in an alert
    await tap(primary.page, 3, LINK.verifyGo);
    await expect.poll(() => primary.page.evaluate(() => window.__arcaneSettings?.dialog ?? null)).toContain("verification code that was entered does not exist");
    await snap(primary.page, "primary_wrong_code");
    await tap(primary.page, 4, DIALOG.confirm);
    await expect.poll(() => primary.page.evaluate(() => window.__arcaneSettings?.dialog ?? null)).toBeNull();
    await typeInto(primary.page, LINK.verifyField, verification.verification);
    await tap(primary.page, 3, LINK.verifyGo);
    await expect.poll(() => link(primary.page).then((l) => l?.window)).toBe("primaryDone");
    await snap(primary.page, "primary_done");

    // the secondary, told it now has the account: it keeps the account's id; OK starts it over as that account
    await expect.poll(() => link(secondary.page).then((l) => l?.window)).toBe("secondaryDone");
    await snap(secondary.page, "secondary_done");
    await expect.poll(() => secondary.page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin))).toBe(primary.anonId);
    // the shared account renamed (over the protocol, as the first browser): the second browser's home shows that name
    const conn = new Connection(url.origin);
    try {
      await conn.login(primary.anonId);
      await conn.call("update_player_profile", create(UpdatePlayerProfileRequestSchema, { newUsername: "Linked 7" }), UpdatePlayerProfileResponseSchema);
    } finally {
      conn.close();
    }
    // OK reloads the page: the tab was playing, so it goes back into the game by itself, as the linked account
    await tap(secondary.page, 3, LINK.secondaryDoneButton);
    await pressConnect(secondary.page);
    await ready(secondary.page, "home");
    await expect.poll(() => secondary.page.evaluate(() => window.__arcaneHome?.name ?? null)).toBe("Linked 7");
    await snap(secondary.page, "secondary_home_as_primary");
    // the first browser's OK closes the link
    await tap(primary.page, 3, LINK.primaryDoneButton);
    await expect.poll(() => primary.page.evaluate(() => window.__arcaneSettings?.open)).toBe("settings");
    expect(errors.filter((e) => !e.includes("wrong or expired verification code"))).toEqual([]); // the wrong code's refusal is logged
  } finally {
    await primary.context.close();
    await secondary.context.close();
  }
});
