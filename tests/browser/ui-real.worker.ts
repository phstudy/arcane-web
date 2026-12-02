// The asset worker over the real content set as the dev server's test route serves it (ARCANE_CONTENT_DIR), with the
// app package's player data when the dev server serves that too (ARCANE_PLAYER_DIR). When the
// folder also holds a web pack's index and baked results (the performance profile's baked runs), calls are answered
// from them (read only).
import type { BakedStore } from "../../src/content/bake/cache";
import { PACK_DIR, packedStore } from "../../src/content/bake/pack";
import { WEB_PACK_INDEX, type WebPackIndex } from "../../src/content/web-pack";
import { hostAssets } from "../../src/content/worker-host";

const url = (path: string) => `/__test_content/${path.split("/").map(encodeURIComponent).join("/")}`;

const readFile = async (path: string) => {
  const res = await fetch(url(path));
  if (res.status === 404) throw new DOMException(`${path} is not in the content set`, "NotFoundError");
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.blob();
};

const pack = fetch(url(WEB_PACK_INDEX)).then(async (res) => (res.ok ? ((await res.json()) as WebPackIndex) : null));
const none: BakedStore = { get: async () => null };
// a web pack's results are in its packs (bake/pack.ts), each fetched whole once
const baked = packedStore(none, async (name) => {
  const index = await pack;
  if (!index) return null;
  const res = await fetch(url(`baked/${index.converter}/${PACK_DIR}/${name}`));
  return res.ok ? res.blob() : null;
});

// the app package's player data (its files and types.json), when the dev server serves it
const playerUrl = (name: string) => `/__test_player/${encodeURIComponent(name)}`;
const player = {
  has: async () => (await fetch(playerUrl("types.json"), { method: "HEAD" })).ok,
  read: async (name: string) => {
    const res = await fetch(playerUrl(name));
    if (res.status === 404) throw new DOMException(`${name} is not in the player data`, "NotFoundError");
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.blob();
  },
};

hostAssets(readFile, baked, undefined, player);
