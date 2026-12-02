// The web pack tool: turns an unpacked content set into a web pack, the zip a browser imports to play without
// decoding bundles (no LZMA, no Unity parsing, no texture decoding left for it). The same converter as the client's
// asset worker (src/content) bakes every call a screen can make (src/content/bake/plan.ts) on all cores; the pack
// holds the set's bundle list, gamedata and localization as they are, its baked results as packs under
// baked/<converter>/p/ (src/content/bake/pack.ts), and web-pack.json. Textures stored in a GPU block format (ETC1,
// ETC2, ASTC) keep their blocks as shipped (3D textures in their records, sprite atlases as GPU data files): exact, and
// sampled by the GPU as they are where it can; RGBA atlases are lossless WebP (sharp, pinned). The output is
// streamed: a pack goes to the zip once full, so memory stays bounded whatever the set's size. Prints the pack's
// sha256 and writes it next to the pack (<out>.sha256).
//
//   npm run web-pack -- <content set folder> <out.zip> [--apk <the app's .apk>] [--jobs N] [--heavy N] [--only <regexp>]
//
// --apk takes the typetrees the app package's player data is stored without from the set's bundles into the pack
// (player-types.json), so a player who imported the pack can import their app package over it (a web pack has no
// bundles to take them from). The app package must be the release's.
//
// --only bakes the bundles whose names match, and the gamedata's tables and effects if "gamedata" does (a sample, to
// measure); the pack is then incomplete and says so.
import sharp from "sharp";
import { createHash } from "node:crypto";
import { openAsBlob, readFileSync } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { crc32, deflateRaw, deflateRawSync } from "node:zlib";
import { BakedCache, type BakedStore } from "../../src/content/bake/cache";
import type { ImageCodec } from "../../src/content/bake/image";
import { PACK_DIR } from "../../src/content/bake/pack";
import { bakeBundle, bakeGamedata, type BakeReport } from "../../src/content/bake/plan";
import { GamedataHost } from "../../src/content/gamedata";
import { assetHandlers } from "../../src/content/handlers";
import { World } from "../../src/content/world";
import { BAKED_DIR, METADATA_PATH } from "../../src/content/layout";
import { WEB_PACK_INDEX, WEB_PACK_PLAYER_TYPES, type WebPackIndex } from "../../src/content/web-pack";
import { appPackageTypes, PLAYER_MANAGERS_SHA256, playerTypePool } from "../../src/content/player-import";
import { PackWriter, type PackOut } from "./pack-writer";
import { ZipWriter } from "./zip-writer";

const CONVERTER = __ARCANE_CONVERTER__;
const deflateRawP = promisify(deflateRaw);
/** the bundles a worker keeps decoded (its World's cap) */
const WORLD_BYTES = 48 << 20;
/** a bundle this large (compressed) is a heavy job; a 3D scene from a smaller size */
const HEAVY_BYTES = 3 << 20;
const HEAVY_SCENE_BYTES = 3 << 19;
/** the gamedata job's World: the effects' bundles and their shared dependencies stay decoded */
const GAMEDATA_WORLD_BYTES = 320 << 20;
/** packs being compressed and written at once (each up to the pack target, 32 MB); no job starts while more are */
const PACKS_IN_FLIGHT = 2;

/** worker → main */
type Out = { file: { path: string; body: Uint8Array } } | { done: string; report: BakeReport | null; error?: string };
/** main → worker: a bundle to bake, "" for the gamedata, null to stop */
type Job = string | null;

// sharp and zlib run on libuv's pool, which every worker shares: one thread per core (before the pool's first use)
process.env.UV_THREADPOOL_SIZE ??= String(availableParallelism() + 2);
if (isMainThread) await main();
else await work();

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const jobs = Number(flag("--jobs") ?? availableParallelism());
  /** heavy jobs (large bundles, 3D scenes) run at once: each holds up to ~450 MB at its peak */
  const heavy = Number(flag("--heavy") ?? 3);
  const only = flag("--only");
  const apk = flag("--apk");
  const [dir, out] = args;
  if (!dir || !out) {
    console.error("usage: npm run web-pack -- <content set folder> <out.zip> [--apk <the app's .apk>] [--jobs N] [--heavy N] [--only <regexp>]");
    process.exit(2);
  }
  const meta = JSON.parse(await readFile(join(dir, METADATA_PATH), "utf8")) as { bundleInfo: { bundleName: string; downloadSizeByte: string | number }[] };
  const sizes = new Map(meta.bundleInfo.map((b) => [b.bundleName, Number(b.downloadSizeByte)]));
  // before the long bake: a wrong app package fails at once
  const playerTypes = apk ? await playerTypesOf(apk, dir, sizes) : null;
  const want = only ? new RegExp(only) : null;
  // the biggest first: the last bundles to finish are small ones
  const bundles = [...sizes.keys()].filter((b) => !want || want.test(b)).sort((a, b) => sizes.get(b)! - sizes.get(a)!);

  const handle = await open(out, "w");
  const sha = createHash("sha256");
  const zip = new ZipWriter(async (chunk) => {
    sha.update(chunk);
    await handle.write(chunk);
  });
  // one zip writer; packs are compressed side by side (a few at once) and written in the order they were finished
  let writing = Promise.resolve();
  let inFlight = 0;
  /** a pack was written: more jobs may start */
  let onPackWritten = () => {};
  const counts = { records: 0, textures: 0, bytes: 0, packs: 0 };
  /** each baked file's sha256 (the import checks them) */
  const bakedSha: Record<string, string> = {};
  const emit = (pack: PackOut) => {
    counts.packs++;
    const body = Buffer.concat(pack.parts);
    pack.parts.length = 0;
    bakedSha[`${BAKED_DIR}/${CONVERTER}/${PACK_DIR}/${pack.name}`] = createHash("sha256").update(body).digest("hex");
    inFlight++;
    const compressed = pack.lane === "i" ? Promise.resolve(body) : deflateRawP(body, { level: 6 });
    writing = writing.then(async () => {
      const data = await compressed;
      await zip.add({ name: `${BAKED_DIR}/${CONVERTER}/${PACK_DIR}/${pack.name}`, size: body.length, crc32: crc32(body), method: pack.lane === "i" ? 0 : 8, body: data });
      inFlight--;
      onPackWritten();
    });
  };
  const packs = new PackWriter(emit, (b) => createHash("sha256").update(b).digest("base64"));
  const put = (path: string, body: Uint8Array) => {
    if (packs.has(path)) return; // a texture baked by two workers
    if (path.startsWith("t/")) counts.textures++;
    else counts.records++;
    counts.bytes += body.length;
    packs.add(path, body);
  };

  // the set's own files the client reads besides bundles, as they are
  for (const path of [METADATA_PATH, ...(await files(dir, "gamedata")), ...(await files(dir, "localization"))]) {
    const data = await readFile(join(dir, path));
    writing = writing.then(async () => zip.add({ name: path, size: data.length, crc32: crc32(data), method: 8, body: new Uint8Array(await deflateRawP(data, { level: 9 })) }));
  }
  if (playerTypes) {
    bakedSha[WEB_PACK_PLAYER_TYPES] = createHash("sha256").update(playerTypes).digest("hex");
    writing = writing.then(async () => zip.add({ name: WEB_PACK_PLAYER_TYPES, size: playerTypes.length, crc32: crc32(playerTypes), method: 8, body: new Uint8Array(await deflateRawP(playerTypes, { level: 9 })) }));
  }

  const started = Date.now();
  // Jobs run on `jobs` workers, the heavy ones first: large bundles, and 3D scenes (env_*) above a smaller size. A
  // heavy job holds its bundle, its dependencies and every texture decoded at once (~450 MB for the largest scene,
  // measured), the others a few tens of MB: at most `heavy` heavy jobs run at once (the peak memory), the other
  // workers bake the rest meanwhile. The gamedata job (its
  // tables stay parsed; it reads effects from many bundles) gets a worker of its own with a larger World, ended after.
  const queue: Job[] = [...bundles];
  const withGamedata = !want || want.test("gamedata");
  const isHeavy = (job: string) => (sizes.get(job) ?? 0) >= (job.startsWith("env_") ? HEAVY_SCENE_BYTES : HEAVY_BYTES);
  queue.sort((a, b) => Number(isHeavy(b!)) - Number(isHeavy(a!)) || sizes.get(b!)! - sizes.get(a!)!);
  const workerCount = Math.max(1, Math.min(jobs, queue.length));
  let heavyRunning = 0;
  const totals = { bundles: 0, calls: 0, failed: 0, errors: [] as string[] };
  let done = 0;
  const idle: Worker[] = [];
  let live = 0;
  let finished!: () => void;
  let failed!: (e: unknown) => void;
  const allDone = new Promise<void>((resolve, reject) => ([finished, failed] = [resolve, reject]));
  const pump = () => {
    while (idle.length && inFlight < PACKS_IN_FLIGHT) {
      if (!queue.length) break;
      const at = heavyRunning < heavy ? 0 : queue.findIndex((j) => !isHeavy(j!));
      if (at < 0) break;
      const w = idle.at(-1)!;
      const job = queue.splice(at, 1)[0]!;
      if (isHeavy(job)) heavyRunning++;
      idle.pop();
      running.set(w, job);
      w.postMessage(job);
    }
    if (!queue.length) for (const w of idle.splice(0)) w.postMessage(null);
  };
  const running = new Map<Worker, string>();
  const spawn = (world = WORLD_BYTES) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { dir, world } });
    live++;
    w.on("message", (m: Out) => {
      if ("file" in m) return put(m.file.path, m.file.body);
      done++;
      if (isHeavy(running.get(w)!)) heavyRunning--;
      running.delete(w);
      if (m.report) {
        totals.calls += m.report.calls;
        totals.failed += m.report.failed;
        if (m.done) totals.bundles++;
      }
      if (m.error) totals.errors.push(`${m.done || "gamedata"}: ${m.error}`);
      if (done % 100 === 0 || !queue.length) process.stderr.write(`\r${done}/${bundles.length + (withGamedata ? 1 : 0)} baked, ${counts.records} records, ${counts.textures} textures, ${(counts.bytes / 2 ** 20).toFixed(0)} MB, ${((Date.now() - started) / 1000).toFixed(0)} s, rss ${(process.memoryUsage.rss() / 2 ** 20).toFixed(0)} MB${queue.length ? "" : `, last: ${[...running.values()].map((j) => j || "gamedata").join(" ")}`}   `);
      if (m.done === "") void w.terminate(); // its tables and bundles go with it
      else idle.push(w);
      pump();
    });
    w.on("error", failed);
    w.on("exit", () => {
      if (--live === 0 && !queue.length) finished();
    });
    return w;
  };
  onPackWritten = pump;
  if (withGamedata) {
    const w = spawn(GAMEDATA_WORLD_BYTES);
    running.set(w, "");
    w.postMessage("");
  }
  for (let i = 0; i < workerCount; i++) idle.push(spawn());
  pump();
  await allDone;
  process.stderr.write("\n");
  const packIndex = packs.finish();
  bakedSha[`${BAKED_DIR}/${CONVERTER}/${PACK_DIR}/${packIndex.name}`] = createHash("sha256").update(packIndex.bytes).digest("hex");
  writing = writing.then(() => zip.add({ name: `${BAKED_DIR}/${CONVERTER}/${PACK_DIR}/${packIndex.name}`, size: packIndex.bytes.length, crc32: crc32(packIndex.bytes), method: 8, body: new Uint8Array(deflateRawSync(packIndex.bytes)) }));
  const index: WebPackIndex = {
    format: 2,
    converter: CONVERTER,
    complete: !want,
    bundles: totals.bundles,
    records: counts.records,
    textures: counts.textures,
    packs: counts.packs,
    sha256: bakedSha,
    playerTypes: playerTypes !== null,
    failedCalls: totals.failed,
  };
  const indexBytes = new TextEncoder().encode(JSON.stringify(index, null, 2));
  writing = writing.then(() => zip.add({ name: WEB_PACK_INDEX, size: indexBytes.length, crc32: crc32(indexBytes), method: 0, body: indexBytes }));
  await writing;
  await zip.finish();
  await handle.close();
  const digest = sha.digest("hex");
  await (await open(`${out}.sha256`, "w")).writeFile(`${digest}  ${out.slice(out.lastIndexOf("/") + 1)}\n`);
  const size = (await stat(out)).size;
  const peakRss = process.resourceUsage().maxRSS * 1024;
  console.log(JSON.stringify({ ...index, seconds: Math.round((Date.now() - started) / 1000), bytes: size, bakedBytes: counts.bytes, sharedBytes: packs.saved, peakRss, sha256: digest, errors: totals.errors.slice(0, 20) }, null, 2));
}

/** The typetree pool of the app package `apk` (player-types.json), taken from the set's bundles; exits on a wrong file. */
async function playerTypesOf(apk: string, dir: string, sizes: ReadonlyMap<string, number>): Promise<Uint8Array> {
  const types = await appPackageTypes(await openAsBlob(apk));
  if (!types) {
    console.error(`${apk} is not an app package (no player data)`);
    process.exit(2);
  }
  if (types.managersSha256 !== PLAYER_MANAGERS_SHA256) {
    console.error(`${apk} is not the release's app package (its player settings file's sha256 differs)`);
    process.exit(2);
  }
  const { pool, missing } = await playerTypePool(types.wanted, {
    pool: null,
    bundles: {
      sizes,
      read: async (name) => {
        try {
          return new Uint8Array(await readFile(join(dir, "assets", name)));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw e;
        }
      },
    },
  });
  console.error(`app package: ${Object.keys(pool).length} typetrees, ${missing.size} types without one (written layouts or not read)`);
  return new TextEncoder().encode(JSON.stringify(pool));
}

/** the files of a folder of the set, as paths in the set */
async function files(dir: string, sub: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(dir, sub), { withFileTypes: true })) if (e.isFile()) out.push(relative(dir, join(dir, sub, e.name)));
  return out.sort();
}

async function work(): Promise<void> {
  const { dir, world: worldBytes } = workerData as { dir: string; world: number };
  const port = parentPort!;
  const readSet = (path: string) => readFileSync(join(dir, path));
  const world = new World(async (name) => {
    try {
      return new Uint8Array(readSet(`assets/${name}`));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }, { maxBytes: worldBytes });
  // nothing is read back (each call is baked once, by one worker); every file goes to the main thread's packs
  const store: BakedStore = {
    get: async () => null,
    put: async (path, data) => {
      const body = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data : data.slice();
      port.postMessage({ file: { path, body } } satisfies Out, [body.buffer as ArrayBuffer]);
    },
  };
  const cache = new BakedCache(store, webpImages(), (m) => console.warn(m));
  const gamedata = new GamedataHost(async (path) => new Blob([readSet(path)]), cache);
  const handlers = assetHandlers(
    world,
    () => Promise.reject(new Error("no bitmaps in the web pack tool")),
    gamedata,
    { cache },
  );
  // collected after each job: its arrays (decoded bundles, pixels) go back to the system before the next one
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  port.on("message", (job: Job) => {
    if (job === null) return void port.close();
    void (job === "" ? bakeGamedata(handlers, cache) : bakeBundle(world, handlers, cache, job)).then(
      (report) => (gc(), port.postMessage({ done: job, report } satisfies Out)),
      (e: unknown) => (gc(), port.postMessage({ done: job, report: null, error: e instanceof Error ? e.message : String(e) } satisfies Out)),
    );
  });
}

/** WebP by sharp (one libvips thread per worker: the workers are the parallelism); the tool reads no images back */
function webpImages(): ImageCodec {
  sharp.concurrency(1);
  sharp.cache(false); // every image is encoded once: libvips keeping operations only holds memory
  // one image at a time per worker: a record's textures are not all held raw and encoding at once
  let turn = Promise.resolve();
  const one = <T>(f: () => Promise<T>): Promise<T> => {
    const out = turn.then(f);
    turn = out.then(
      () => {},
      () => {},
    );
    return out;
  };
  return {
    encode: ({ width, height, rgba }, use) => one(async () => {
      const raw = sharp(new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), { raw: { width, height, channels: 4 } });
      const webp = use === "ui" ? raw.webp({ lossless: true, effort: 2, exact: true }) : raw.webp({ quality: 90, alphaQuality: 100, smartSubsample: true, effort: 4, exact: true });
      return new Uint8Array(await webp.toBuffer());
    }),
    decode: () => Promise.reject(new Error("the web pack tool reads no images")),
    bitmap: () => Promise.reject(new Error("no bitmaps in the web pack tool")),
  };
}
