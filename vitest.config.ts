import { defineConfig } from "vitest/config";
import { DEV_CONVERTER } from "./tools/web-pack/converter-version.ts";

// The tests run the client's code on Node's own browser APIs; a Node without one fails deep inside a test instead
// (the content store's navigator.locks: "Cannot read properties of undefined (reading 'request')"). Checked here, once.
if (!(globalThis.navigator as { locks?: unknown } | undefined)?.locks)
  throw new Error(`Node ${process.version} has no navigator.locks (the Web Locks API), which the client's content store uses: run the tests on a newer Node (the project is developed on Node 26).`);

export default defineConfig({
  define: { __ARCANE_CONVERTER__: JSON.stringify(DEV_CONVERTER) },
  assetsInclude: ["**/*.bin"],
  test: {
    projects: [{ extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } }],
  },
});
