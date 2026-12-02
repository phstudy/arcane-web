import { createReadStream, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { treeIdentity } from "./tools/dev-server.ts";
import { converterVersion, DEV_CONVERTER } from "./tools/web-pack/converter-version.ts";

/**
 * Dev server only, for opt-in browser tests: serves the unpacked content set named by ARCANE_CONTENT_DIR under
 * /__test_content/, and the app package's player data, unpacked (ARCANE_PLAYER_DIR: its files
 * and the typetrees they lack, types.json) under /__test_player/. Never part of a build (`apply: "serve"`); a route
 * whose variable is not set answers 404.
 */
function testContent(): Plugin {
  return {
    name: "arcane-test-content",
    apply: "serve",
    configureServer(server) {
      for (const [route, dir] of [
        ["/__test_content", process.env.ARCANE_CONTENT_DIR],
        ["/__test_player", process.env.ARCANE_PLAYER_DIR],
      ] as const) {
        // the route answers 404 for everything when its folder is not given (not the page fallback, which a test
        // worker asking whether there is player data would take for a file)
        const root = dir ? resolve(dir) : null;
        server.middlewares.use(route, (req, res) => {
          const file = root ? resolve(root, decodeURIComponent((req.url ?? "/").split("?")[0]!).replace(/^\/+/, "")) : "";
          if (!root || !file.startsWith(root + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
            res.statusCode = 404;
            res.end();
            return;
          }
          res.setHeader("Content-Type", "application/octet-stream");
          createReadStream(file).pipe(res);
        });
      }
    },
  };
}

/** arcane-server serves the built client at /play/ (ARCANE_WEB_CLIENT_DIR); the dev server keeps / for the test pages. */
export const BASE = "/play/";

export default defineConfig(({ command }) => ({
  base: command === "build" ? BASE : "/",
  // the dev server serves sources as they change: nothing baked there (a result baked before an edit would hide it)
  define: { __ARCANE_CONVERTER__: JSON.stringify(command === "build" ? converterVersion() : DEV_CONVERTER) },
  build: { target: "es2022" },
  // binary tables a module imports with ?inline (src/unity/vorbis-setups.bin)
  assetsInclude: ["**/*.bin"],
  worker: { format: "es" },
  plugins: [testContent(), treeIdentity()],
  // scan the test pages and workers too, so the dev server does not discover dependencies late and reload the page
  optimizeDeps: { entries: ["index.html", "tests/browser/*.html", "src/**/*.worker.ts", "tests/browser/*.worker.ts"] },
  // the browser tests' server (ARCANE_TEST_SERVER, playwright.config.ts) serves the tree as it was when it started: no
  // file watching, no hot reload. A file saved during a run (another checkout's agent, an editor) reloaded every test
  // page open on it, and their tests failed on the lost page ("execution context was destroyed", a screen never ready).
  ...(process.env.ARCANE_TEST_SERVER ? { server: { hmr: false, watch: null } } : {}),
}));
