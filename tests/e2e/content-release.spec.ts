import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { RELEASE_NAME } from "../../src/content/release";
import { CONTENT_ZIP_ENV, ensureContent, IMPORT_TIMEOUT } from "../support/content";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";

// The content set against the release of the server it plays on, as a player meets it: a browser that never had a
// set imports the content set's zip (ARCANE_E2E_CONTENT_ZIP, built by the server's tools/data_zip.py from the data it
// serves) and connects, every language shown as the server's. Then, as after the server rebuilt a language's file
// (the set the browser imported earlier no longer has it as pinned), the connect still goes home and shows that
// language in English, as the server serves it, saying so in the console; and a set of another bundle list is refused
// on connect, telling the player to import the server's.
//
// Opt-in: ARCANE_E2E_SERVER (the client's /play/ address on a running arcane-server) and ARCANE_E2E_CONTENT_ZIP.

const SERVER = process.env.ARCANE_E2E_SERVER;
const ZIP = process.env[CONTENT_ZIP_ENV];

test.skip(!SERVER || !ZIP, `needs ARCANE_E2E_SERVER and ${CONTENT_ZIP_ENV}`);

/** the imported set's VALIDATED marker (store.ts), changed by `edit` */
async function editMarker(page: Page, edit: (sha256: Record<string, string>) => void): Promise<void> {
  const marker = await page.evaluate(async (release) => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("content")).getDirectoryHandle(release);
    return (await (await dir.getFileHandle(".validated")).getFile()).text();
  }, RELEASE_NAME);
  const parsed = JSON.parse(marker) as { sha256: Record<string, string> };
  edit(parsed.sha256);
  await page.evaluate(
    async ([release, text]) => {
      const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("content")).getDirectoryHandle(release);
      const w = await (await dir.getFileHandle(".validated")).createWritable();
      await w.write(text);
      await w.close();
    },
    [RELEASE_NAME, JSON.stringify(parsed)] as const,
  );
}

/** connects in `language` and returns home's texts that hold no digits (timers, counts) */
async function homeTexts(page: Page, url: string, language: string): Promise<string[]> {
  await page.goto(url);
  await page.evaluate((lang) => localStorage.setItem("arcane.prefs", JSON.stringify({ language: lang })), language);
  await page.reload();
  await page.getByRole("button", { name: "Connect" }).click();
  const home = page.locator('.screen.home[data-ready="true"]');
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(home.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
  await expect.poll(() => page.evaluate(() => window.__arcaneShown?.().labels.length ?? 0)).toBeGreaterThan(5);
  const labels = await page.evaluate(() => window.__arcaneShown!().labels.map((l) => l.text));
  return [...new Set(labels.filter((t) => t && !/\d/.test(t)))].sort();
}

test("the server's content set imports into a new browser and plays; a language the server rebuilt since shows in English; another release's set is refused", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium");
  test.setTimeout(IMPORT_TIMEOUT + 15 * 60_000);
  // a browser that never had a set: a clone of an empty profile (the import is what this test checks)
  const dir = mkdtempSync(join(tmpdir(), "arcane-e2e-release-"));
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } }, dir);
  const page = await context.newPage();
  const logged: string[] = [];
  page.on("console", (m) => logged.push(m.text()));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    expect((await ensureContent(page, { profile: dir })).importMs).not.toBeNull(); // a new browser: imported here
    await skipTutorialFirst(page);

    const english = await homeTexts(page, url.href, "English");
    const german = await homeTexts(page, url.href, "German");
    expect(german).not.toEqual(english); // the set's German is the server's: shown
    expect(logged.filter((t) => t.startsWith("shown in English"))).toEqual([]);

    // the server rebuilt its German after this browser imported the set
    await editMarker(page, (sha) => (sha["localization/Loc_German.txt"] = "0".repeat(64)));
    expect(await homeTexts(page, url.href, "German")).toEqual(english);
    expect(logged.filter((t) => t.startsWith("shown in English"))).toEqual([expect.stringMatching(/: German;/)]);

    // a set of another release's bundle list
    await editMarker(page, (sha) => (sha["asset_bundle_metadata.json"] = "0".repeat(64)));
    await page.goto(url.href);
    await page.getByRole("button", { name: "Connect" }).click();
    await expect(page.locator(".screen .status")).toHaveText(/^Could not connect: the imported content set is not this server's release \(bundle list .*\): import the content set of the server's release$/, { timeout: 60_000 });
  } finally {
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
