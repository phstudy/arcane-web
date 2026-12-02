// Imports a content-set zip into OPFS (runs in import.worker.ts: synchronous OPFS writes). Streams one entry at a
// time into content/<release>.importing/, checks it (against the release pins of the server when it answered them:
// release.ts), records its pinned files' hashes in its VALIDATED marker (a connect checks them against the server's
// pins), then swaps it in; on any problem the partial import is deleted and the current set stays.
import { fromJson } from "@bufbuild/protobuf";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { AssetBundleMetadataSchema } from "../gen/serverproto_pb";
import {
  BAKED_DIR,
  classify,
  contentRoot,
  importingName,
  importLock,
  isBundleName,
  isPinned,
  METADATA_PATH,
  recoverSwap,
  child,
  remove,
  swapIn,
  VALIDATED,
  withContentLock,
  type ContentFile,
} from "./layout";
import { missingRequired, releaseFit, type ReleasePins, type SetHashes } from "./release";
import {
  isAppPackage,
  isSerializedName,
  PLAYER_MANAGERS,
  PLAYER_MANAGERS_SHA256,
  PLAYER_TYPES,
  playerFiles,
  playerRelease,
  playerTypePool,
  SET_PLAYER_TYPES,
} from "./player-import";
import { typesWanted } from "./player-types";
import { WEB_PACK_INDEX, type WebPackIndex } from "./web-pack";
import type { ImportMessage, ImportProgress, ImportReport, ImportRequest } from "./store";
import { entryStream, entryStreamStats, listEntries, type ZipEntry } from "./zip";

/** truncate / flush / close return a Promise on older iOS Safari (synchronous elsewhere): always awaited */
interface SyncAccessHandle {
  write(buffer: Uint8Array, options: { at: number }): number;
  truncate(size: number): void | Promise<void>;
  flush(): void | Promise<void>;
  close(): void | Promise<void>;
}
type SyncFileHandle = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncAccessHandle> };

const PROGRESS_STEP = 4 << 20;
/** this client's converter version: the only one whose baked results it imports (a web pack of another is refused) */
const converter = __ARCANE_CONVERTER__;

export interface ImportDeps {
  /** put the validated import in place (layout.swapIn; tests inject failures) */
  swap(root: FileSystemDirectoryHandle, release: string): Promise<void>;
}

/** Handle one ImportRequest: progress messages, then one "done". */
export async function runImport(
  request: ImportRequest,
  post: (msg: ImportMessage) => void,
  deps: ImportDeps = { swap: swapIn },
): Promise<void> {
  const { file, rootDir, release, pins } = request;
  entryStreamStats(true);
  let report: ImportReport;
  try {
    // one import at a time per root (reads go on meanwhile; only the swap takes the content lock)
    report = await navigator.locks.request(importLock(rootDir), () =>
      importFile(file, rootDir, release, pins, (progress) => post({ type: "progress", progress }), deps),
    );
  } catch (e) {
    report = { ok: false, problems: [`import failed: ${e instanceof Error ? e.message : String(e)}`] };
  }
  post({ type: "done", report, peakOpenEntries: entryStreamStats().peakOpenEntries });
}

/** A content set or an app package (its player data: player-import.ts), told apart by what the zip holds. */
async function importFile(
  file: File,
  rootDir: string,
  release: string,
  pins: ReleasePins | undefined,
  onProgress: (p: ImportProgress) => void,
  deps: ImportDeps,
): Promise<ImportReport> {
  const entries = (await listEntries(file)).filter((e) => !e.name.endsWith("/"));
  if (!isAppPackage(entries)) return importInto(rootDir, release, deps, (work) => fill(file, entries, pins, work, onProgress));
  const report = await importInto(rootDir, playerRelease(release), deps, async (work) => {
    const set = await child(await contentRoot(rootDir), release);
    const files = await fillPlayer(file, entries, work, set && (await hasValidated(set)) ? set : undefined, onProgress);
    return typeof files === "number" ? { count: files } : files;
  });
  return report.ok ? { ...report, appPackage: true } : report;
}

const hasFile = async (dir: FileSystemDirectoryHandle, name: string) => {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch {
    return false;
  }
};
const hasValidated = (dir: FileSystemDirectoryHandle) => hasFile(dir, VALIDATED);

/** what a fill imported: how many bundles (files), and its pinned files' hashes (a content set's) */
interface Filled {
  count: number;
  hashes?: SetHashes;
}

/** Fills content/<name>.importing/ with `fill`, marks it validated (with its hashes) and swaps it in; on problems it is deleted. */
async function importInto(rootDir: string, release: string, deps: ImportDeps, fillWork: (work: FileSystemDirectoryHandle) => Promise<Filled | string[]>): Promise<ImportReport> {
  const root = await contentRoot(rootDir);
  const workName = importingName(release);
  await withContentLock(rootDir, async () => {
    await recoverSwap(root, release);
    await remove(root, workName);
  });
  const work = await root.getDirectoryHandle(workName, { create: true });
  let outcome: Filled | string[];
  try {
    outcome = await fillWork(work);
  } catch (e) {
    outcome = [e instanceof Error ? e.message : String(e)];
  }
  if (Array.isArray(outcome)) {
    await remove(root, workName);
    return { ok: false, problems: outcome };
  }
  // the import's id: what is baked from this set is written only while it is the imported one (store.ts)
  await writeBytes(work, VALIDATED, new TextEncoder().encode(JSON.stringify(validatedMarker(outcome.hashes))));
  // From here the import is the content set: a swap that fails part-way is finished by the next read (every read
  // runs recoverSwap first), so the report is ok either way.
  try {
    await withContentLock(rootDir, () => deps.swap(root, release));
  } catch (e) {
    console.warn("content swap interrupted; the next read finishes it:", e);
  }
  return { ok: true, bundles: outcome.count };
}

/**
 * Write the set into `work`; the number of bundles and the pinned files' hashes when it is whole (and fits the
 * release of `pins`, when the server answered them), else its problems.
 */
async function fill(
  file: File,
  entries: ZipEntry[],
  pins: ReleasePins | undefined,
  work: FileSystemDirectoryHandle,
  onProgress: (p: ImportProgress) => void,
): Promise<Filled | string[]> {
  const roots = entries.filter((e) => e.name === METADATA_PATH || e.name.endsWith(`/${METADATA_PATH}`));
  if (roots.length !== 1) {
    return [roots.length ? `the zip holds ${roots.length} content sets (${METADATA_PATH} in several folders)` : `the zip has no ${METADATA_PATH}`];
  }
  const prefix = roots[0]!.name.slice(0, -METADATA_PATH.length);
  const files = new Map<string, { entry: ZipEntry; what: ContentFile }>();
  for (const entry of entries) {
    if (!entry.name.startsWith(prefix)) continue;
    const path = entry.name.slice(prefix.length);
    const what = classify(path);
    if (what) files.set(path, { entry, what });
  }

  const hashes = new Map<string, string>();
  let bytesDone = 0;
  let reported = 0;
  const bytesTotal = [...files.values()].reduce((n, f) => n + f.entry.size, 0);
  const write = async (path: string, entry: ZipEntry, hash: boolean) => {
    const parts = path.split("/");
    const name = parts.pop()!;
    let dir = work;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    const digest = hash ? sha256.create() : undefined;
    const handle = await ((await dir.getFileHandle(name, { create: true })) as SyncFileHandle).createSyncAccessHandle();
    try {
      await handle.truncate(0);
      let at = 0;
      const reader = entryStream(file, entry).getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        try {
          handle.write(value, { at });
        } catch (e) {
          await reader.cancel(e).catch(() => {}); // e.g. quota exceeded: release the entry's stream
          throw e;
        }
        at += value.length;
        digest?.update(value);
        bytesDone += value.length;
        if (bytesDone - reported >= PROGRESS_STEP) {
          reported = bytesDone;
          onProgress({ bytesDone, bytesTotal });
        }
      }
      await handle.flush();
    } finally {
      await handle.close();
    }
    if (digest) hashes.set(path, bytesToHex(digest.digest()));
  };

  // the bundle list first: it says which bundles belong to the set
  await write(METADATA_PATH, files.get(METADATA_PATH)!.entry, true);
  let listed: Map<string, bigint>;
  try {
    const text = await (await work.getFileHandle(METADATA_PATH)).getFile().then((f) => f.text());
    const meta = fromJson(AssetBundleMetadataSchema, JSON.parse(text), { ignoreUnknownFields: true });
    listed = new Map(meta.bundleInfo.map((b) => [b.bundleName, b.downloadSizeByte]));
  } catch (e) {
    return [`${METADATA_PATH} is not a bundle list: ${e instanceof Error ? e.message : e}`];
  }
  const problems: string[] = [];
  if (pins && hashes.get(METADATA_PATH) !== pins.metadataSha256) {
    // a different list names different bundles: checking them against it means nothing
    return [`${METADATA_PATH} (bundle list) is not the release's (sha256 differs)`];
  }

  // a web pack: its baked results instead of the bundles, made by this client's converter
  const pack = files.get(WEB_PACK_INDEX);
  let index: WebPackIndex | undefined;
  if (pack) {
    await write(WEB_PACK_INDEX, pack.entry, false);
    try {
      index = JSON.parse(await (await work.getFileHandle(WEB_PACK_INDEX)).getFile().then((f) => f.text())) as WebPackIndex;
    } catch (e) {
      return [`${WEB_PACK_INDEX} is not a web pack index: ${e instanceof Error ? e.message : e}`];
    }
    if (index.format !== 2) return [`the web pack's format ${index.format} is not one this client reads`];
    if (index.converter !== converter) {
      return [`the web pack was made for another version of this client (converter ${index.converter}, this client's ${converter}): import the web pack of this client's release, or the content set`];
    }
    if (!index.complete) return ["the web pack is a sample (made with --only), not a whole content set"];
  }

  const bundleSizes = new Map<string, number>();
  for (const [path, { entry, what }] of files) {
    if (what.kind === "metadata" || what.kind === "webPackIndex") continue;
    if ((what.kind === "baked" || what.kind === "playerTypes") && !index) continue; // only a web pack ships them
    if (what.kind === "baked" && !path.startsWith(`${BAKED_DIR}/${converter}/`)) continue; // another version's: nobody reads it
    if (what.kind === "bundle") {
      if (!listed.has(what.name)) continue;
      bundleSizes.set(what.name, entry.size);
    }
    const pinned = what.kind === "gamedata" || what.kind === "gamedataJson" || what.kind === "localization" || what.kind === "baked" || what.kind === "playerTypes";
    await write(path, entry, pinned);
  }
  // a web pack's baked files as the tool wrote them: a damaged pack would fail calls that have no bundles to fall back on
  if (index) {
    const want = index.sha256 ?? {};
    for (const [path, sha] of Object.entries(want)) {
      const got = hashes.get(path);
      if (got === undefined) problems.push(`missing ${path}`);
      else if (got !== sha) problems.push(`${path} is damaged (sha256 differs from the web pack's index)`);
    }
    for (const [path, { what }] of files) if (((what.kind === "baked" && path.startsWith(`${BAKED_DIR}/${converter}/`)) || what.kind === "playerTypes") && !(path in want)) problems.push(`${path} is not in the web pack's index`);
  }
  onProgress({ bytesDone: bytesTotal, bytesTotal });

  // a language not as pinned is no problem: it shows in English, as the server serves it (release.ts releaseFit)
  const setHashes: SetHashes = {};
  for (const [path, { what }] of files) {
    const sha = hashes.get(path);
    if (sha !== undefined && isPinned(what)) setHashes[path] = sha;
  }
  problems.push(...(pins ? releaseFit(setHashes, pins).problems : missingRequired(setHashes)));

  if (index) return problems.length ? problems : { count: index.bundles, hashes: setHashes };
  const missing: string[] = [];
  const wrongSize: string[] = [];
  const badName: string[] = [];
  for (const [name, size] of listed) {
    if (!isBundleName(name)) badName.push(name);
    else if (!bundleSizes.has(name)) missing.push(name);
    else if (BigInt(bundleSizes.get(name)!) !== size) wrongSize.push(`${name} (${bundleSizes.get(name)} bytes, listed ${size})`);
  }
  for (const [what, names] of [
    ["missing", missing],
    ["differ in size from the bundle list", wrongSize],
    ["have names that are not file names", badName],
  ] as const) {
    if (names.length) problems.push(`${names.length} bundles ${what}: ${names.slice(0, 10).join(", ")}${names.length > 10 ? " ..." : ""}`);
  }
  return problems.length ? problems : { count: listed.size, hashes: setHashes };
}

/** an import's VALIDATED marker: its id (store.ts) and its pinned files' hashes */
function validatedMarker(hashes: SetHashes | undefined): { id: string; sha256?: SetHashes } {
  return hashes ? { id: crypto.randomUUID(), sha256: hashes } : { id: crypto.randomUUID() };
}

async function writeBytes(dir: FileSystemDirectoryHandle, name: string, data: Uint8Array): Promise<void> {
  const handle = await ((await dir.getFileHandle(name, { create: true })) as SyncFileHandle).createSyncAccessHandle();
  try {
    await handle.truncate(0);
    handle.write(data, { at: 0 });
    await handle.flush();
  } finally {
    await handle.close();
  }
}

/**
 * Write an app package's player data into `work` (player-import.ts): its files (split parts joined), the release's
 * pin checked, and the typetrees its files lack taken from the imported content set `set`; the number of files, else
 * the problems.
 */
async function fillPlayer(
  file: File,
  entries: ZipEntry[],
  work: FileSystemDirectoryHandle,
  set: FileSystemDirectoryHandle | undefined,
  onProgress: (p: ImportProgress) => void,
): Promise<number | string[]> {
  if (!set) return ["import the content set first: the app package's data is read with the content set's typetrees"];
  const files = playerFiles(entries);
  const bytesTotal = files.reduce((n, f) => n + f.parts.reduce((m, p) => m + p.size, 0), 0);
  let bytesDone = 0;
  let reported = 0;
  let managersHash: string | undefined;
  const wanted = new Set<string>();
  for (const f of files) {
    const handle = await ((await work.getFileHandle(f.name, { create: true })) as SyncFileHandle).createSyncAccessHandle();
    const digest = f.name === PLAYER_MANAGERS ? sha256.create() : undefined;
    let at = 0;
    try {
      await handle.truncate(0);
      for (const part of f.parts) {
        const reader = entryStream(file, part).getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          handle.write(value, { at });
          at += value.length;
          digest?.update(value);
          bytesDone += value.length;
          if (bytesDone - reported >= PROGRESS_STEP) {
            reported = bytesDone;
            onProgress({ bytesDone, bytesTotal });
          }
        }
      }
      await handle.flush();
    } finally {
      await handle.close();
    }
    if (digest) managersHash = bytesToHex(digest.digest());
    if (isSerializedName(f.name)) {
      const data = new Uint8Array(await (await (await work.getFileHandle(f.name)).getFile()).arrayBuffer());
      try {
        for (const k of typesWanted([{ name: f.name, data }])) wanted.add(k);
      } catch {
        // not a serialized file this reader reads (nothing loads it)
      }
    }
  }
  onProgress({ bytesDone: bytesTotal, bytesTotal });
  if (managersHash !== PLAYER_MANAGERS_SHA256) return [`the app package's ${PLAYER_MANAGERS} is not the release's (sha256 differs): import the app package of this release`];

  // the typetrees: a web pack ships them, a raw set has the bundles to take them from
  let shipped = null;
  try {
    shipped = JSON.parse(await (await (await set.getFileHandle(SET_PLAYER_TYPES)).getFile()).text()) as Record<string, never>;
  } catch {
    shipped = null;
  }
  if (!shipped && (await hasFile(set, WEB_PACK_INDEX))) {
    return ["the imported web pack holds no typetrees for the app package (it was made without --apk): import a web pack made with the app package, or the content set"];
  }
  const sizes = new Map<string, number>();
  if (!shipped) {
    const meta = fromJson(AssetBundleMetadataSchema, JSON.parse(await (await (await set.getFileHandle(METADATA_PATH)).getFile()).text()), { ignoreUnknownFields: true });
    for (const b of meta.bundleInfo) sizes.set(b.bundleName, Number(b.downloadSizeByte));
  }
  const assets = shipped ? null : await set.getDirectoryHandle("assets");
  const { pool, missing } = await playerTypePool(wanted, {
    pool: shipped,
    bundles: assets
      ? {
          sizes,
          read: async (name) => {
            try {
              return new Uint8Array(await (await (await assets.getFileHandle(name)).getFile()).arrayBuffer());
            } catch {
              return null;
            }
          },
        }
      : null,
  });
  if (missing.size) console.info(`app package: ${missing.size} types without a typetree (their objects are not read)`);
  await writeBytes(work, PLAYER_TYPES, new TextEncoder().encode(JSON.stringify(pool)));
  return files.length;
}
