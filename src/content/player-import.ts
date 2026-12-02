// The app package (APK) as a second input next to the content set: the engine's player data inside it (the built-in
// resources, the Resources folders, the shared assets the first scene uses) holds assets the content set does not —
// the backdrop and loading screens, the engine's own shaders, text settings. Its serialized files are imported into
// content/<release>-player/ (their split parts joined), checked against the release's pin, with the typetrees they
// were stored without taken from the content set's bundles (player-types.ts) into types.json.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { PIPELINE_BUNDLE } from "./post-shaders";
import { harvestTypeTrees, typesWanted, type TypeTreePool } from "./player-types";
import { entryStream, listEntries, type ZipEntry } from "./zip";

/** where an APK keeps the engine's player data */
export const PLAYER_DATA_DIR = "assets/bin/Data/";
/** the player data's settings file: the release pins it */
export const PLAYER_MANAGERS = "globalgamemanagers";
/**
 * PLAYER_MANAGERS of the app package of this client's release (content/release.ts RELEASE_NAME). Its one copy: the
 * server never reads the app package, so its release file does not pin it, and the app package is never rebuilt.
 */
export const PLAYER_MANAGERS_SHA256 = "d35996e2dcfcc6ca61a1e3f1bd6d37b20944562f852bf7fc8e9f6732a8e5e2b6";
/** the harvested typetrees beside the player data */
export const PLAYER_TYPES = "types.json";
/** the bundle-name prefix the asset worker reads the player data's files under (one loose file each) */
export const PLAYER_BUNDLE = "player:";
/** a content set's typetree pool for the player data, when it has no bundles to take them from (a web pack's) */
export { WEB_PACK_PLAYER_TYPES as SET_PLAYER_TYPES } from "./web-pack";

export { playerRelease } from "./layout";

/** the bundles typetrees are taken from first (the text and render pipeline types live only in them) */
const FIRST_BUNDLES = ["ui_fonts", PIPELINE_BUNDLE];
/** past these, larger bundles are not opened for typetrees (the types the player data uses all live in smaller ones) */
const HARVEST_MAX_BUNDLE = 256 << 10;

/** whether a zip is an app package (its player data's settings file is there) */
export const isAppPackage = (entries: readonly ZipEntry[]) => entries.some((e) => e.name === PLAYER_DATA_DIR + PLAYER_MANAGERS);

export interface PlayerFile {
  /** the file's name in the player data folder (a split file under its whole name) */
  name: string;
  /** its parts in order (one, unless the build split it) */
  parts: ZipEntry[];
}

/**
 * The player data files of an APK: the serialized files and their resource files directly in the data folder and in
 * its Resources folder, split files (`<name>.split<n>`) as one; the scripting runtime's files (Managed/) and the
 * build's settings texts are not read.
 */
export function playerFiles(entries: readonly ZipEntry[]): PlayerFile[] {
  const files = new Map<string, { at: number; entry: ZipEntry }[]>();
  for (const e of entries) {
    if (!e.name.startsWith(PLAYER_DATA_DIR) || e.name.endsWith("/")) continue;
    let rest = e.name.slice(PLAYER_DATA_DIR.length);
    if (rest.startsWith("Resources/")) rest = rest.slice("Resources/".length);
    if (rest.includes("/") || rest.endsWith(".json") || rest === "boot.config") continue;
    const split = /^(.+)\.split(\d+)$/.exec(rest);
    const name = split ? split[1]! : rest;
    const list = files.get(name) ?? [];
    list.push({ at: split ? Number(split[2]) : 0, entry: e });
    files.set(name, list);
  }
  return [...files].map(([name, parts]) => ({ name, parts: parts.sort((a, b) => a.at - b.at).map((p) => p.entry) })).sort((a, b) => a.name.localeCompare(b.name));
}

/** the sha256 (hex) of bytes */
export const hashOf = (data: Uint8Array) => bytesToHex(sha256(data));

/** whether a player data file is a serialized file (not a resource file beside one) */
export const isSerializedName = (name: string) => !/\.(resS|resource)$/.test(name);

export interface ContentBundles {
  /** the set's bundles with their sizes (the bundle list's) */
  sizes: ReadonlyMap<string, number>;
  read(name: string): Promise<Uint8Array | null>;
}

/** The bundles typetrees are taken from, in order: the known ones, then the small ones smallest first. */
export async function* harvestOrder(set: ContentBundles): AsyncGenerator<Uint8Array> {
  const names = FIRST_BUNDLES.filter((n) => set.sizes.has(n));
  const small = [...set.sizes].filter(([n, size]) => size <= HARVEST_MAX_BUNDLE && !names.includes(n)).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
  for (const n of [...names, ...small.map(([n]) => n)]) {
    const bytes = await set.read(n);
    if (bytes) yield bytes;
  }
}

/**
 * The typetree pool for the `wanted` types of player data files (player-types.ts typesWanted): from a pool the set ships (a web pack's), else from the set's bundles.
 * `missing`: the types left without a tree (their objects are not read; the written layouts cover the ones used).
 */
export async function playerTypePool(
  wanted: ReadonlySet<string>,
  set: { pool: TypeTreePool | null; bundles: ContentBundles | null },
): Promise<{ pool: TypeTreePool; missing: Set<string> }> {
  const pool: TypeTreePool = {};
  if (set.pool) for (const k of wanted) if (set.pool[k]) pool[k] = set.pool[k]!;
  const missing = set.bundles ? await harvestTypeTrees(wanted, harvestOrder(set.bundles), pool) : new Set([...wanted].filter((k) => !pool[k]));
  return { pool, missing };
}

/** The bytes of a player data file (its parts joined). */
export async function playerFileBytes(blob: Blob, file: PlayerFile): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for (const part of file.parts) {
    const reader = entryStream(blob, part).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) (out.set(c, at), (at += c.length));
  return out;
}

/**
 * What an app package's player data needs from a content set: the types its serialized files use (read one file at a
 * time) and the sha256 of its settings file (the release pins it); null when the zip is not an app package.
 */
export async function appPackageTypes(blob: Blob): Promise<{ wanted: Set<string>; managersSha256: string } | null> {
  const entries = await listEntries(blob);
  if (!isAppPackage(entries)) return null;
  const wanted = new Set<string>();
  let managersSha256 = "";
  for (const f of playerFiles(entries)) {
    if (!isSerializedName(f.name)) continue;
    const data = await playerFileBytes(blob, f);
    if (f.name === PLAYER_MANAGERS) managersSha256 = hashOf(data);
    try {
      for (const k of typesWanted([{ name: f.name, data }])) wanted.add(k);
    } catch {
      // not a serialized file this reader reads (nothing loads it)
    }
  }
  return { wanted, managersSha256 };
}
