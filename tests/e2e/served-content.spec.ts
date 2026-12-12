import { spawn, type ChildProcess } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import { CONTENT_STATUS } from "../../src/screens/connect-status";
import { contentSeen } from "../support/content";
import { skipTutorialFirst } from "./new-account";
import { launchProfile } from "./profile";

// The desktop program's first run, as a player meets it: the server already imported the content set (its setup
// page), serves it to this computer's browser (ARCANE_LOCAL_WEB_CONTENT, arcane-server web_content.py), and opens
// /play/?connect. A browser that never had a set goes straight home: nothing to import, no Connect to press; the set's
// files are read from the server. Opt-in: ARCANE_DATA_DIR (the server's data folder with the content set).

const DATA = process.env.ARCANE_DATA_DIR;
const PORT = 18594;

function serverUrl(child: ChildProcess): Promise<string> {
  return new Promise((done, fail) => {
    createInterface({ input: child.stdout! }).on("line", (line) => line.startsWith("URL ") && done(line.slice(4).trim()));
    child.once("exit", (code) => fail(new Error(`tools/e2e-server.sh exited (${code}) before printing its URL`)));
  });
}

test.skip(!DATA, "needs ARCANE_DATA_DIR (the server's data folder with the content set)");

test("a browser without a content set plays the set the desktop program's server imported: no import, straight home", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium");
  test.setTimeout(10 * 60_000);
  const child = spawn(resolve("tools/e2e-server.sh"), { env: { ...process.env, ARCANE_PORT: String(PORT), ARCANE_LOCAL_WEB_CONTENT: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  try {
    const server = await serverUrl(child);
    // no profile has a content set for this port's origin (the browser keeps one per origin), nor gets one: a clone
    const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
    const page = context.pages()[0] ?? (await context.newPage());
    const served: string[] = [];
    page.on("request", (r) => r.url().includes("/web/content") && served.push(new URL(r.url()).pathname));
    // the account first, past the tutorial (as other end-to-end tests); the desktop's player meets the tutorial battle
    await page.goto(server);
    expect((await contentSeen(page)).status).toBe(CONTENT_STATUS.served);
    await skipTutorialFirst(page);
    const url = new URL(server);
    url.searchParams.set("connect", "");
    await page.goto(url.href);
    const home = page.locator('.screen.home[data-ready="true"]');
    const failed = page.locator(".screen .status", { hasText: /^Could not/ });
    await expect(home.or(failed)).toBeVisible({ timeout: 300_000 });
    if (await failed.count()) throw new Error(await failed.innerText());
    expect(new URL(page.url()).searchParams.has("connect")).toBe(false); // once: back on the connect screen, the player connects
    expect(served).toContain("/web/content");
    expect(served.some((p) => p.startsWith("/web/content/assets/"))).toBe(true); // the bundles come from the server
    // a refresh goes back into the game: the tab was playing on this server, nothing to import, no Connect to press
    await page.reload();
    const form = page.locator('.screen.connect[data-connect="form"]');
    await expect(home.or(failed).or(form)).toBeVisible({ timeout: 300_000 });
    if (await failed.count()) throw new Error(await failed.innerText());
    expect(await form.count(), "the refresh stopped on the connect screen's form").toBe(0);
    await context.close();
  } finally {
    child.kill("SIGTERM");
  }
});
