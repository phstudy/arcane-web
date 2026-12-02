// A background baking worker (bake/background.ts): bakes the bundles it is sent into the imported set's baked results
// and marks each done (baked/<converter>/done/<bundle>), "" for the gamedata's tables and the battle effects.
import { BakedCache } from "./bake/cache";
import type { BakeDone } from "./bake/background";
import { bakeBundle, bakeGamedata, DONE_DIR } from "./bake/plan";
import { browserImages } from "./bake/image";
import { streamDeflate } from "./bake/png";
import { GamedataHost } from "./gamedata";
import { assetHandlers } from "./handlers";
import { bundleSource, ContentStore } from "./store";
import { World } from "./world";

const store = new ContentStore();
const baked = store.bakedStore(__ARCANE_CONVERTER__);
const readFile = (path: string) => store.readFile(path);
const world = new World(bundleSource(readFile), { maxBytes: 128 << 20 });
const cache = new BakedCache(baked, browserImages(streamDeflate));
const handlers = assetHandlers(world, undefined, new GamedataHost(readFile, cache), { cache });
const post = (m: BakeDone) => (self as unknown as { postMessage(m: BakeDone): void }).postMessage(m);

self.onmessage = async (ev: MessageEvent<string>) => {
  const job = ev.data;
  const marker = `${DONE_DIR}/${job || "gamedata"}`;
  try {
    if (!(await baked.get(marker))) {
      const report = await (job ? bakeBundle(world, handlers, cache, job) : bakeGamedata(handlers, cache));
      // a bundle some of whose files were not written is not done: it is baked again next session
      if (report.failedWrites) throw new Error(`${report.failedWrites} files not written`);
      await baked.put!(marker, new Uint8Array(0));
    }
    post({ done: job });
  } catch (e) {
    post({ done: job, error: e instanceof Error ? e.message : String(e) });
  }
};
