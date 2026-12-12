import { mkdirSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import { InboxMessagesRequestSchema, InboxMessagesResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { EMAIL } from "../../src/screens/email-connect";
import { HUD_BACK, HUD_SETTINGS } from "../../src/screens/home-bindings";
import { HOME_INBOX } from "../../src/screens/home-quests";
import { INBOX, POPUP } from "../../src/screens/inbox-bindings";
import { SETTINGS } from "../../src/screens/settings-bindings";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";
import { ensureContent } from "../support/content";
import { LOADS, tapStill } from "../support/still-tap";
import { pressConnect } from "../support/connect";

// Settings > EMAIL, as a player signs up: the settings' button says EMAIL; the popup takes an address and, once the
// opt-in is on, SUBMIT asks the server for a PIN (the server without a mail service puts it in the inbox; the test reads
// it from there over the protocol, as the player reads the mail). A wrong PIN says PIN IS INCORRECT; the right one shows
// the first-time confirmation and the sign-up gift arrives in the inbox. The settings opened again say UPDATE EMAIL.
// The player claims the gift in the inbox; a second sign up (UPDATE EMAIL, another address) shows the second-time
// confirmation. Steps are screenshotted to test-results/e2e/email/.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server that delivers the PIN by inbox,
// its default without a mail server), the persistent Chromium profile with the content set imported for that origin
// (ARCANE_E2E_PROFILE).

const SERVER = process.env.ARCANE_E2E_SERVER;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/email";
const PIN_SUBJECT = "EMAIL_CONNECT_VERIFY_PIN";
const GIFT_SUBJECT = "INBOX_MESSAGE_EMAIL_CONNECT_SUBJECT";

test.skip(!SERVER, "needs ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server)");

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: LOADS });
  if (await failed.count()) throw new Error(await failed.innerText());
}

async function type(page: Page, text: string): Promise<void> {
  await page.locator(".view-input").fill(text);
  await page.locator(".view-input").press("Enter");
}

const popup = (page: Page) => page.evaluate(() => window.__arcaneEmail ?? null);
const button = (page: Page) => page.evaluate(() => window.__arcaneSettings?.email ?? null);

test("a player signs up with an email and a PIN: wrong PIN refused, the gift in the inbox, UPDATE EMAIL, a second sign up", async ({ browserName }) => {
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
    await page.evaluate(() => localStorage.setItem("arcane.prefs", JSON.stringify({ language: "English" })));
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page);
    await pressConnect(page);
    await ready(page, "home");

    // the PIN mails the server put in the inbox, read as the same account over the protocol
    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    const conn = new Connection(url.origin);
    await conn.login(anonId);
    const mails = async () => (await conn.call("get_inbox_messages", create(InboxMessagesRequestSchema, {}), InboxMessagesResponseSchema)).messages;
    const pinMails = async () => (await mails()).filter((m) => m.subjectKey === PIN_SUBJECT);
    const newPin = async (before: number): Promise<string> => {
      await expect.poll(async () => (await pinMails()).length).toBe(before + 1);
      const latest = (await pinMails()).sort((a, b) => Number(b.sentTimestamp - a.sentTimestamp) || b.id.localeCompare(a.id))[0]!;
      const pin = /<b>(\d{6})<\/b>/.exec(latest.additionalParameters[0] ?? "")?.[1];
      if (!pin) throw new Error(`no PIN in the mail: ${latest.additionalParameters[0]}`);
      return pin;
    };
    try {
      // --- the settings: EMAIL; the popup: SUBMIT waits for an address and the opt-in
      await tapStill(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await expect.poll(() => button(page)).toEqual({ label: "EMAIL", pressable: true });
      await snap(page, "settings_email");
      await tapStill(page, 0, SETTINGS.emailConnect);
      await ready(page, "email-connect");
      await expect.poll(() => popup(page)).toEqual({ step: "send", error: null, header: "EMAIL SIGN UP", email: "", optIn: false, submit: false, pin: "", enter: false });
      await snap(page, "send_state");
      await tapStill(page, 0, EMAIL.emailInput);
      await type(page, "first@example.com");
      await expect.poll(async () => (await popup(page))?.email).toBe("first@example.com");
      expect((await popup(page))!.submit).toBe(false);
      await tapStill(page, 0, EMAIL.optInOff); // the toggle's box
      await expect.poll(async () => (await popup(page))?.submit).toBe(true);
      await snap(page, "send_ready");

      // --- SUBMIT: the PIN state; the PIN arrives in the inbox
      const pins = (await pinMails()).length;
      await tapStill(page, 0, EMAIL.submit);
      await expect.poll(async () => (await popup(page))?.step).toBe("verify");
      const pin = await newPin(pins);
      await snap(page, "pin_state");

      // --- a wrong PIN: PIN IS INCORRECT, OK hides it
      const wrong = String((Number(pin) + 1) % 1_000_000).padStart(6, "0");
      await tapStill(page, 0, EMAIL.pinInput);
      await type(page, wrong);
      await expect.poll(async () => (await popup(page))?.enter).toBe(true);
      await tapStill(page, 0, EMAIL.enter);
      await expect.poll(async () => (await popup(page))?.error).toBe("PIN IS INCORRECT");
      await snap(page, "pin_incorrect");
      await tapStill(page, 0, EMAIL.errorOk);
      await expect.poll(async () => { const p = await popup(page); return p ? p.error : "no popup"; }).toBeNull();

      // --- the right PIN: the first-time confirmation; the sign-up gift is in the inbox
      await tapStill(page, 0, EMAIL.pinInput);
      await type(page, pin);
      await tapStill(page, 0, EMAIL.enter);
      await expect.poll(async () => (await popup(page))?.step).toBe("finish");
      await snap(page, "finish_first_time");
      const gift = (await mails()).find((m) => m.subjectKey === GIFT_SUBJECT);
      expect(gift?.attachments.length).toBe(1);

      // --- OK closes the popup; the settings opened again say UPDATE EMAIL
      await tapStill(page, 0, EMAIL.finishOk);
      await ready(page, "settings");
      await tapStill(page, 0, SETTINGS.close);
      await ready(page, "home");
      await tapStill(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await expect.poll(() => button(page)).toEqual({ label: "UPDATE EMAIL", pressable: true });
      await snap(page, "settings_update_email");
      await tapStill(page, 0, SETTINGS.close);
      await ready(page, "home");

      // --- the inbox: the gift claimed
      await tapStill(page, 0, HOME_INBOX);
      await ready(page, "inbox");
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.list.rows.length ?? 0)).toBeGreaterThan(0);
      const rows = await page.evaluate(() => window.__arcaneInbox!.list.rows);
      const row = rows.findIndex((r) => r.subject === "Thank you for signing up!");
      expect(row).toBeGreaterThanOrEqual(0);
      await tapStill(page, 0, `${INBOX.content}/#${row}`);
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup?.buttons ?? [])).toContain("claim");
      await snap(page, "gift_mail");
      await tapStill(page, 2, POPUP.claim);
      await expect.poll(() => page.evaluate(() => window.__arcaneInbox?.popup ?? null)).toBeNull();
      await tapStill(page, 1, HUD_BACK);
      await ready(page, "home");

      // --- a second sign up (UPDATE EMAIL, another address): the second-time confirmation
      await tapStill(page, 1, HUD_SETTINGS);
      await ready(page, "settings");
      await expect.poll(async () => (await button(page))?.pressable).toBe(true);
      await tapStill(page, 0, SETTINGS.emailConnect);
      await ready(page, "email-connect");
      await expect.poll(async () => (await popup(page))?.header).toBe("UPDATE EMAIL");
      await tapStill(page, 0, EMAIL.emailInput);
      await type(page, "second@example.com");
      await tapStill(page, 0, EMAIL.optInOff); // the toggle's box
      await expect.poll(async () => (await popup(page))?.submit).toBe(true);
      const pins2 = (await pinMails()).length;
      await tapStill(page, 0, EMAIL.submit);
      await expect.poll(async () => (await popup(page))?.step).toBe("verify");
      const pin2 = await newPin(pins2);
      await tapStill(page, 0, EMAIL.pinInput);
      await type(page, pin2);
      await tapStill(page, 0, EMAIL.enter);
      await expect.poll(async () => (await popup(page))?.step).toBe("finish2");
      await snap(page, "finish_second_time");
      expect((await mails()).filter((m) => m.subjectKey === GIFT_SUBJECT).length).toBe(1); // the gift once
      await tapStill(page, 0, EMAIL.finish2Ok);
      await ready(page, "settings");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    await context.close();
  }
});
