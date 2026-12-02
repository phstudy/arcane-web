import { defineConfig, devices } from "@playwright/test";
import { devPort, treeCheckUrl } from "./tools/dev-server.ts";
import { GPU_ARGS } from "./tests/support/gpu.ts";

// e2e: the built app served by arcane-server (each spec starts it with tools/e2e-server.sh). browser: module tests on
// test pages under tests/browser/ (vite dev server, on this working tree's own port: a server already running there is
// reused only when it answers for this tree, so a run never tests another checkout's code).
const PORT = devPort();
const DEV = `http://localhost:${PORT}`;
/** the projects asked for on the command line (none: all) */
const asked = process.argv.flatMap((a, i, all) => (a === "--project" ? [all[i + 1] ?? ""] : a.startsWith("--project=") ? [a.slice("--project=".length)] : []));
// only the browser tests need the dev server: an end-to-end run starts none (two runs starting one on the tree's port at
// once made the second fail)
const needsDevServer = asked.length === 0 || asked.some((p) => p.startsWith("browser-"));
// every Chromium the runner launches draws with the machine's GPU (tests/support/gpu.ts): with the software renderer,
// parallel workers' WebGL frames starve each other and a page's main thread waits seconds on each one
const chrome = { ...devices["Desktop Chrome"], launchOptions: { args: [...GPU_ARGS] } };

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  projects: [
    // end to end: a screen's first visit on a content profile decodes and bakes its assets (seconds per view, more
    // with parallel workers), so a poll waits up to 15 s, not the default 5
    // the persistent profile gets the content set for the server's origin first (tests/e2e/content.setup.ts), once per run
    { name: "e2e-content", testMatch: "e2e/content.setup.ts", use: chrome },
    { name: "chromium", testMatch: "e2e/**/*.spec.ts", use: chrome, expect: { timeout: 15_000 }, dependencies: ["e2e-content"] },
    { name: "webkit", testMatch: "e2e/**/*.spec.ts", use: { ...devices["Desktop Safari"] }, expect: { timeout: 15_000 } },
    { name: "browser-chromium", testMatch: "browser/**/*.spec.ts", use: { ...chrome, baseURL: DEV } },
    // one worker: WebKit profiles share OPFS per origin, and concurrent WebKit processes on it lose their connection
    { name: "browser-webkit", testMatch: "browser/**/*.spec.ts", use: { ...devices["Desktop Safari"], baseURL: DEV }, workers: 1 },
  ],
  // the tests' dev server does not watch the tree (vite.config.ts ARCANE_TEST_SERVER): a file saved during a run reloaded the test pages
  webServer: needsDevServer ? [{ command: `npx vite --port ${PORT} --strictPort`, env: { ARCANE_TEST_SERVER: "1" }, url: treeCheckUrl(DEV), reuseExistingServer: true }] : [],
});
