import { defineConfig } from "vitest/config";
import { DEV_CONVERTER } from "./tools/web-pack/converter-version.ts";

export default defineConfig({
  define: { __ARCANE_CONVERTER__: JSON.stringify(DEV_CONVERTER) },
  assetsInclude: ["**/*.bin"],
  test: {
    projects: [{ extends: true, test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } }],
  },
});
