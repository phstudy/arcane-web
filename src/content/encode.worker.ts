// An encoding worker of the asset worker (worker-host.ts): encodes results the asset worker made (records, a texture's
// pixels as a PNG) and writes them into the imported set's baked results, so the asset worker answers its next call
// meanwhile. Writes go through the content store (only into the set they were made from).
import { encodeJob, type EncodeJob } from "./bake/cache";
import { browserImages } from "./bake/image";
import { streamDeflate } from "./bake/png";
import { ContentStore } from "./store";

const baked = new ContentStore().bakedStore(__ARCANE_CONVERTER__);
const images = browserImages(streamDeflate);
const store = { get: baked.get.bind(baked), put: baked.put!.bind(baked) };

self.onmessage = (ev: MessageEvent<EncodeJob>) =>
  void encodeJob(ev.data, images, store).catch((e: unknown) => console.warn(`baking ${ev.data.path} failed: ${e instanceof Error ? e.message : String(e)}`));
