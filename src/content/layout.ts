// The content set's layout in OPFS, as arcane-server reads it from data/content/<release>/:
//
//   content/<release>/asset_bundle_metadata.json   the bundle list (protobuf JSON of AssetBundleMetadata)
//   content/<release>/assets/<bundle>              one file per bundle of the list
//   content/<release>/assets/.crc_seed.json        optional: the bundles' CRCs
//   content/<release>/gamedata/gamedata-static.bin (+ .json)
//   content/<release>/localization/Loc_<Language>.txt
//   content/<release>/baked/<converter version>/   baked results (bake/cache.ts): a web pack's (in packs, p/:
//                                                   bake/pack.ts), and those baked on use
//   content/<release>/web-pack.json                 a web pack's index (web-pack.ts): the set has no bundles
//   content/<release>/player-types.json             a web pack's typetrees for the app package (web-pack.ts)
//
// A set the page's own server serves (store.ts linkServed: the desktop program) is only its VALIDATED marker, marked
// `served`, and its baked results: its files are read from the server.
//
// An import fills content/<release>.importing/, marks it VALIDATED once every check passed, then swaps it in (swapIn).

import { WEB_PACK_INDEX, WEB_PACK_PLAYER_TYPES } from "./web-pack";

export const CONTENT_DIR = "content";
export const VALIDATED = ".validated";
const MOVING = ".moving";
const LOCK = "arcane-content:";

export const importingName = (release: string) => `${release}.importing`;
/** the folder of a release's imported app package player data (player-import.ts), beside the content set's */
export const playerRelease = (release: string) => `${release}-player`;

export type ContentFile =
  | { kind: "metadata" }
  | { kind: "gamedata" }
  | { kind: "gamedataJson" }
  | { kind: "crcSeed" }
  | { kind: "localization"; language: string }
  | { kind: "bundle"; name: string }
  | { kind: "webPackIndex" }
  | { kind: "playerTypes" }
  | { kind: "baked" };

export const METADATA_PATH = "asset_bundle_metadata.json";
/** the folder of a set's baked results, one folder per converter version inside */
export const BAKED_DIR = "baked";
export const GAMEDATA_PATH = "gamedata/gamedata-static.bin";
export const GAMEDATA_JSON_PATH = "gamedata/gamedata-static.json";
export const locPath = (language: string) => `localization/Loc_${language}.txt`;

/** What a path inside a content set is; undefined for anything the set does not contain (ignored on import). */
export function classify(path: string): ContentFile | undefined {
  if (path === METADATA_PATH) return { kind: "metadata" };
  if (path === GAMEDATA_PATH) return { kind: "gamedata" };
  if (path === GAMEDATA_JSON_PATH) return { kind: "gamedataJson" };
  if (path === "assets/.crc_seed.json") return { kind: "crcSeed" };
  if (path === WEB_PACK_INDEX) return { kind: "webPackIndex" };
  if (path === WEB_PACK_PLAYER_TYPES) return { kind: "playerTypes" };
  if (/^baked\/[0-9a-z]+\/(r\/[A-Za-z]+\/[0-9a-f]+|t\/[0-9a-f]+|p\/(index\.json|[di][0-9]+))$/.test(path)) return { kind: "baked" };
  const loc = /^localization\/Loc_([A-Za-z]+)\.txt$/.exec(path);
  if (loc) return { kind: "localization", language: loc[1]! };
  const bundle = /^assets\/([^/]+)$/.exec(path);
  if (bundle && isBundleName(bundle[1]!)) return { kind: "bundle", name: bundle[1]! };
  return undefined;
}

/** whether a release pins a file of this kind (release.ts SetHashes) */
export const isPinned = (what: ContentFile) => what.kind === "metadata" || what.kind === "gamedata" || what.kind === "gamedataJson" || what.kind === "localization";

/** A bundle name usable as one OPFS file name. */
export function isBundleName(name: string): boolean {
  return name.length > 0 && !name.includes("/") && !name.startsWith(".");
}

/** The OPFS directory holding the content sets (`content/`; tests use their own). */
export async function contentRoot(name: string = CONTENT_DIR): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

export async function child(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemDirectoryHandle | undefined> {
  try {
    return await dir.getDirectoryHandle(name);
  } catch (e) {
    if (isNotFound(e)) return undefined;
    throw e;
  }
}

export async function hasFile(dir: FileSystemDirectoryHandle | undefined, name: string): Promise<boolean> {
  if (!dir) return false;
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

export async function remove(dir: FileSystemDirectoryHandle, name: string): Promise<void> {
  try {
    await dir.removeEntry(name, { recursive: true });
  } catch (e) {
    if (!isNotFound(e)) throw e;
  }
}

/** An OPFS lookup of an entry that is not there (a missing name, or a directory where a file was asked for, or back). */
export function isNotFound(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "NotFoundError" || e.name === "TypeMismatchError");
}

/** Held while an import fills `<release>.importing/` (one import at a time per root; reads go on meanwhile). */
export const importLock = (rootName: string) => `arcane-import:${rootName}`;

/** Serializes swaps and recovery between the page and the import worker. */
export function withContentLock<T>(rootName: string, fn: () => Promise<T>): Promise<T> {
  return navigator.locks.request(LOCK + rootName, fn);
}

type MovableFile = FileSystemFileHandle & { move(parent: FileSystemDirectoryHandle, name: string): Promise<void> };

/**
 * Replace content/<release> with the validated import (call under withContentLock). OPFS has no directory rename in
 * every browser (Chromium moves files only), so the files move one by one. The import's marker records the phase,
 * so a swap a closed tab interrupted resumes (recoverSwap): VALIDATED (old set may still be there) -> MOVING (old set
 * gone, files moving) -> the marker moves last and becomes the set's own VALIDATED.
 */
export async function swapIn(root: FileSystemDirectoryHandle, release: string): Promise<void> {
  const importing = await child(root, importingName(release));
  if (!importing) throw new Error("no import to swap in");
  if (await hasFile(importing, VALIDATED)) {
    const current = await child(root, release);
    // drop the old set's marker first: a set half deleted must not look valid
    if (current) await remove(current, VALIDATED);
    await remove(root, release);
    await ((await importing.getFileHandle(VALIDATED)) as MovableFile).move(importing, MOVING);
  } else if (!(await hasFile(importing, MOVING))) {
    throw new Error("the import was not validated");
  }
  const current = await root.getDirectoryHandle(release, { create: true });
  await moveTree(importing, current, MOVING);
  await ((await importing.getFileHandle(MOVING)) as MovableFile).move(current, VALIDATED);
  await remove(root, importingName(release));
}

async function moveTree(src: FileSystemDirectoryHandle, dst: FileSystemDirectoryHandle, skip?: string): Promise<void> {
  for (const [name, handle] of await entries(src)) {
    if (name === skip) continue;
    if (handle.kind === "file") {
      await remove(dst, name);
      await (handle as MovableFile).move(dst, name);
    } else {
      await moveTree(handle as FileSystemDirectoryHandle, await dst.getDirectoryHandle(name, { create: true }));
      await remove(src, name);
    }
  }
}

/** A snapshot of the directory's entries (moving entries while iterating the live listing is undefined). */
async function entries(dir: FileSystemDirectoryHandle): Promise<[string, FileSystemHandle][]> {
  const out: [string, FileSystemHandle][] = [];
  for await (const entry of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) out.push(entry);
  return out;
}

/** Finish a swap a closed tab interrupted (call under withContentLock). */
export async function recoverSwap(root: FileSystemDirectoryHandle, release: string): Promise<void> {
  const importing = await child(root, importingName(release));
  if ((await hasFile(importing, VALIDATED)) || (await hasFile(importing, MOVING))) await swapIn(root, release);
}
