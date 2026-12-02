// The asset worker: owns the World, reads bundles from the imported content set, answers the main thread's requests
// (from baked results when the set has them, baking new answers into it).
import { ContentStore } from "./store";
import { hostAssets } from "./worker-host";

const store = new ContentStore();
const player = store.playerData();
// the dev server's sources change under it: nothing baked there
hostAssets((path) => store.readFile(path), __ARCANE_CONVERTER__ === "dev" ? undefined : store.bakedStore(__ARCANE_CONVERTER__), {
  count: 2,
  start: () => new Worker(new URL("./encode.worker.ts", import.meta.url), { type: "module" }),
}, { has: () => player.hasContent(), read: (name) => player.readFile(name) });
