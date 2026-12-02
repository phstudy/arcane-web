// The asset worker's body, whatever the content set's files come from (OPFS in the app, the dev server's test route in
// browser tests): the World over the set's bundles, the gamedata, the handlers, timed for the performance profile.
import { BakedCache, type BakedStore, type EncodeJob } from "./bake/cache";
import { browserImages } from "./bake/image";
import { streamDeflate } from "./bake/png";
import { GamedataHost } from "./gamedata";
import { assetHandlers } from "./handlers";
import { argLabel, PerfLog } from "./perf";
import { serve, type Request } from "./rpc";
import { bundleSource } from "./store";
import { World } from "./world";
import { playerWorld, type ReadPlayerFile } from "./player";

/** The imported player data (player.ts): whether there is one, and its files by name. */
export interface PlayerSource {
  has(): Promise<boolean>;
  read: ReadPlayerFile;
}

/** A file of the content set by its path in the set; a file the set lacks rejects with a NotFoundError DOMException. */
export type ReadFile = (path: string) => Promise<Blob>;

/**
 * Answers this worker's messages with the asset handlers over the content set `readFile` reads; with `baked`, calls
 * are answered from baked results where there are some, and new answers are baked into it (by `encoders` when given).
 */
export function hostAssets(readFile: ReadFile, baked?: BakedStore, encoders?: { count: number; start(): Worker }, readPlayer?: PlayerSource): void {
  const perf = new PerfLog();
  const world = new World(bundleSource(readFile), { perf });
  // the app package's player data, once imported (it can be imported while the session runs)
  let player: World | null = null;
  const playerData = async () => (player ??= readPlayer && (await readPlayer.has()) ? playerWorld(readPlayer.read, perf) : null);
  // new results are encoded and written by encoding workers (made on the first one), round robin
  const pool: Worker[] = [];
  let turn = 0;
  const offload = encoders?.count
    ? (job: EncodeJob) => {
        if (pool.length < encoders.count) pool.push(encoders.start());
        pool[turn++ % pool.length]!.postMessage(job);
      }
    : undefined;
  const cache = baked ? new BakedCache(baked, browserImages(streamDeflate), undefined, offload) : undefined;
  const handlers = assetHandlers(world, undefined, new GamedataHost(readFile, cache), { perf, cache, player: playerData });
  const answer = serve(handlers, self as unknown as { postMessage(m: unknown, t?: Transferable[]): void }, {
    now: perf.now,
    done: (req, ms) => req.method !== "perf" && perf.add({ kind: "handler", name: req.method, arg: argLabel(req.args), ms }),
  });
  self.onmessage = (ev: MessageEvent<Request>) => void answer(ev.data);
}
