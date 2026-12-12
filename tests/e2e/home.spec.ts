import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { create } from "@bufbuild/protobuf";
import { chromium, expect, test as base, webkit, type BrowserContext } from "@playwright/test";
import { PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { abbreviated } from "../../src/ui/number-format";
import { GEMS, GOLD } from "../../src/screens/home-bindings";
import { HOME_TOWER } from "../../src/screens/home-tower";
import { anonIdKey } from "../../src/screens/connect";
import { skipTutorialFirst } from "./new-account";
import { ensureContent } from "../support/content";
import { passTitleWhenShown } from "../support/title";
import { withGpu } from "../support/gpu";
import { pressConnect } from "../support/connect";

// End to end, as a player does it: the client built and served by arcane-server at /play/ (tools/e2e-server.sh, a new
// database each run), the real content set imported through the connect screen, a new account logged in, and the
// home screen drawn with the account's name, level, gold and gems. Opt-in: needs ARCANE_E2E_CONTENT_ZIP (the content
// set as a zip) and ARCANE_DATA_DIR (the server's data folder with the same set).
//
// The browser profile persists under test-results-persistent/ and the server port is fixed per browser, so the origin
// (and the content set imported into its storage) stays the same: only the first run imports the 1.6 GB zip.

const ZIP = process.env.ARCANE_E2E_CONTENT_ZIP;
const DATA = process.env.ARCANE_DATA_DIR;
const PORTS: Record<string, number> = { chromium: 18590, webkit: 18591 };
const IMPORT_TIMEOUT = 60 * 60_000;

const test = base.extend<{}, { server: string; profile: BrowserContext }>({
  server: [
    async ({ browserName }, use) => {
      const child = spawn(resolve("tools/e2e-server.sh"), {
        env: { ...process.env, ARCANE_PORT: String(PORTS[browserName]) },
        stdio: ["ignore", "pipe", "inherit"],
      });
      try {
        await use(await serverUrl(child));
      } finally {
        await stop(child);
      }
    },
    { scope: "worker", timeout: 180_000 },
  ],
  profile: [
    async ({ browserName }, use) => {
      // WebKit offers OPFS only to persistent profiles; the same folder each run keeps the imported set. A folder of
      // its own (this test imports into it), not the profile the other tests clone (profile.ts)
      const dir = resolve(`test-results-persistent/home-${browserName}`);
      mkdirSync(dir, { recursive: true });
      const options = { viewport: { width: 1280, height: 720 } };
      const context = await (browserName === "webkit" ? webkit.launchPersistentContext(dir, options) : chromium.launchPersistentContext(dir, withGpu(options)));
      await use(context);
      await context.close();
    },
    { scope: "worker" },
  ],
});

function serverUrl(child: ChildProcess): Promise<string> {
  return new Promise((done, fail) => {
    const lines = createInterface({ input: child.stdout! });
    lines.on("line", (line) => {
      if (line.startsWith("URL ")) done(line.slice(4).trim());
    });
    child.once("exit", (code) => fail(new Error(`tools/e2e-server.sh exited (${code}) before printing its URL`)));
  });
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    child.once("exit", () => done());
    child.kill("SIGTERM");
  });
}

test.skip(!ZIP || !DATA, "needs ARCANE_E2E_CONTENT_ZIP (the content set zip) and ARCANE_DATA_DIR (the server's data)");

test("import the content set, log in, and the home screen shows the account", async ({ server, profile, browserName }) => {
  test.setTimeout(IMPORT_TIMEOUT + 300_000);
  const page = await profile.newPage();
  await passTitleWhenShown(page); // a profile with the app package: the title stands over home after Connect
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  // a new account each run, as the database is new: forget the anonymous id (the imported set stays). ?e2e makes the
  // home screen publish what it draws (window.__arcaneHome).
  const pageUrl = new URL(server);
  pageUrl.searchParams.set("e2e", "");
  await page.goto(pageUrl.href);
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  const { importMs } = await ensureContent(page);
  if (importMs !== null) {
    const seconds = Math.round(importMs / 1000);
    test.info().annotations.push({ type: "import", description: `${browserName}: ${seconds} s` });
    console.log(`content set imported in ${seconds} s (${browserName})`);
  }

  await expect(page.locator("input[name=server]")).toHaveValue(new URL(server).origin);
  await expect(page.locator("input[name=account]")).toHaveValue(""); // no account yet: one is made on connect
  await skipTutorialFirst(page); // past the tutorial and the guide steps
  await pressConnect(page);
  const home = page.locator('.screen.home[data-ready="true"]');
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(home.or(failed)).toBeVisible({ timeout: 120_000 });
  if (await failed.count()) throw new Error(await failed.innerText());

  const shown = await page.evaluate(() => window.__arcaneHome!);
  test.info().annotations.push({ type: "home", description: JSON.stringify(shown) });
  // what the server holds for this account, asked over the protocol as the same anonymous id
  const anonId = await page.evaluate((key) => localStorage.getItem(key), anonIdKey(new URL(server).origin));
  expect(anonId).toBeTruthy();
  const conn = new Connection(new URL(server).origin);
  await conn.login(anonId!);
  const { player } = await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema);
  conn.close();
  const count = (id: number) => player!.itemInventory.filter((i) => i.id === BigInt(id)).reduce((n, i) => n + i.count, 0n);

  expect(player!.username).not.toBe("");
  expect(shown).toMatchObject({
    name: player!.username,
    level: `PLAYER LEVEL ${player!.level}`,
    gold: abbreviated(count(GOLD)),
    gems: abbreviated(count(GEMS)),
  });
  // the home world loads behind the view: the islands, the tower being climbed, the event portal
  await page.waitForFunction(() => window.__arcaneHome?.world?.shown === true, null, { timeout: 120_000 });
  mkdirSync("test-results/e2e", { recursive: true });
  await page.locator(".screen.home").screenshot({ path: `test-results/e2e/home-${browserName}.png` });
  // the TOWERS OF ENDURANCE tile stands on its island (its pivot on the island's marker): a tap there opens the tower select
  const tower = await page.evaluate((p) => window.__arcaneLocate?.(0, p) ?? null, HOME_TOWER.tile);
  expect(tower?.onScreen).toBe(true);
  await page.mouse.click(tower!.x, tower!.y);
  await expect(page.locator('.screen.towers[data-ready="true"]')).toBeVisible({ timeout: 60_000 });
  // a new tab of the game: the connect screen, the account id shown for the player to note down
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await expect(tab.locator('.screen.connect[data-connect="form"]')).toBeVisible({ timeout: 60_000 });
  await expect(tab.locator("input[name=account]")).toHaveValue(anonId!);
  await tab.close();
  expect(errors).toEqual([]);
});
