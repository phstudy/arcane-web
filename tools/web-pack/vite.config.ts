// Builds the web pack tool (main.ts) for Node: one module, the client's converter bundled in.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { converterVersion } from "./converter-version.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  define: { __ARCANE_CONVERTER__: JSON.stringify(converterVersion()) },
  ssr: { noExternal: true },
  assetsInclude: ["**/*.bin"],
  build: {
    ssr: here("./main.ts"),
    outDir: here("./dist"),
    emptyOutDir: true,
    target: "node22",
    // sharp is a native module, the texture decoder loads its WebAssembly beside its own module: both from node_modules
    rollupOptions: { external: ["sharp", "texture2ddecoder-wasm"], output: { entryFileNames: "web-pack.mjs" } },
  },
});
