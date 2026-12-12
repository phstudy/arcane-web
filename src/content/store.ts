// The player's content set in OPFS (layout: layout.ts), or the one the page's own server serves (linkServed). Imports
// run in import.worker.ts; reads happen here.
import type { BakedStore } from "./bake/cache";
import { PACK_DIR, packedStore } from "./bake/pack";
import { BAKED_DIR, playerRelease, child, classify, CONTENT_DIR, contentRoot, hasFile, importingName, importLock, isNotFound, isPinned, METADATA_PATH, recoverSwap, remove, swapIn, VALIDATED, withContentLock } from "./layout";
import { WEB_PACK_INDEX } from "./web-pack";
import { RELEASE_NAME, type ReleasePins, type SetHashes } from "./release";
import { prepareStorage, type StorageLike } from "./quota";

/** `persisted`: the browser agreed to keep the set (else it may evict it when the device runs short of space) */
/** `appPackage`: the file was the app package (its player data: `bundles` counts its files) */
export type ImportReport = { ok: true; bundles: number; persisted?: boolean; appPackage?: boolean } | { ok: false; problems: string[] };

export interface ImportProgress {
  /** uncompressed bytes written so far */
  bytesDone: number;
  bytesTotal: number;
}

export interface ImportRequest {
  file: File;
  rootDir: string;
  release: string;
  /** the release pins of the server the player plays on; undefined when it did not answer (the set is checked on connect) */
  pins: ReleasePins | undefined;
}

export type ImportMessage =
  | { type: "progress"; progress: ImportProgress }
  | { type: "done"; report: ImportReport; peakOpenEntries: number };

/**
 * Where the page's own server answers the content set it serves this computer's browser (arcane-server web_content.py,
 * the desktop program): GET it for `{release, sha256}`, GET `<it>/<path in the set>` for a file. Same origin only (a
 * relative path, in the page and in its workers): the browser keeps a set per origin, and a set read from a server is
 * linked in the storage of that server's origin.
 */
export const SERVED_PATH = "/web/content";

/** an imported set's VALIDATED marker: the import's id, its pinned files' hashes, whether its files are the server's */
interface Marker {
  id?: string;
  sha256?: SetHashes;
  served?: boolean;
}

/** The served set's index (SERVED_PATH); undefined when the server serves none (404); throws when it cannot be read. */
export async function fetchServedIndex(fetchFn: (url: string) => Promise<Response> = (url) => fetch(url, { cache: "no-cache" })): Promise<{ release: string; sha256: SetHashes } | undefined> {
  const res = await fetchFn(SERVED_PATH);
  // none served: 204 (a 404 from a server before it answered so)
  if (res.status === 204 || res.status === 404) return undefined;
  if (!res.ok) throw new Error(`the server did not answer its content set (HTTP ${res.status})`);
  const o = (await res.json()) as { release?: unknown; sha256?: unknown };
  const sha256 = o.sha256 as Record<string, unknown> | null | undefined;
  if (typeof o.release !== "string" || typeof sha256 !== "object" || sha256 === null || !Object.values(sha256).every((v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v)))
    throw new Error("the server's content set index is not {release, sha256}");
  return { release: o.release, sha256: sha256 as SetHashes };
}

/** A file of the set the page's own server serves; a file it does not serve is NotFoundError, as a missing OPFS file. */
async function servedFile(path: string): Promise<File> {
  const res = await fetch(`${SERVED_PATH}/${path}`, { cache: "no-cache" });
  if (res.status === 404) throw new DOMException(`${path}: not in the content set the server serves`, "NotFoundError");
  if (!res.ok) throw new Error(`the server did not hand out ${path} (HTTP ${res.status})`);
  return new File([await res.blob()], path.slice(path.lastIndexOf("/") + 1));
}

const sameHashes = (a: SetHashes | undefined, b: SetHashes) => !!a && Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => a[k] === v);

/** the name a baked file is written under before it is put in place (never read: its own suffix) */
const PART = ".part-";

/**
 * Writes a file so that a reader sees it whole or not at all: created under a name of its own (a file made by name is
 * there, empty, from the moment it is made until its writer closes it), then moved over its name in one step. A
 * concurrent writer of the same file (another worker baking the same result) leaves one whole copy. A part left by a
 * tab that closed mid-write is never read; it goes with its converter version's folder.
 */
async function writeWhole(folder: FileSystemDirectoryHandle, name: string, data: Uint8Array): Promise<void> {
  const partName = `${name}${PART}${crypto.randomUUID()}`;
  const part = await folder.getFileHandle(partName, { create: true });
  try {
    const w = await part.createWritable();
    await w.write(data as Uint8Array<ArrayBuffer>);
    await w.close();
    // the folder named too: every engine takes this form (WebKit refuses a name alone)
    await (part as FileSystemFileHandle & { move(dir: FileSystemDirectoryHandle, name: string): Promise<void> }).move(folder, name);
  } catch (e) {
    await remove(folder, partName).catch(() => {});
    // the move refused while another writer's copy is in place: that copy is the same result, whole
    if (!isNotFound(e) && (await hasFile(folder, name).catch(() => false))) return;
    throw e;
  }
}

export class ContentStore {
  /** Most zip entries the last import had open at once (it streams one at a time). */
  lastImportPeakOpenEntries = 0;

  constructor(
    readonly release: string = RELEASE_NAME,
    /** the OPFS directory holding the sets */
    readonly rootDir: string = CONTENT_DIR,
    private readonly storage: () => StorageLike = () => navigator.storage,
  ) {}

  /**
   * Import a content-set zip (after asking for persistent storage and checking there is room for it), checked against
   * `pins` (the release pins of the server, undefined when it did not answer them); the current set stays in place
   * unless the new one passes every check.
   */
  async importZip(file: File, pins: ReleasePins | undefined, onProgress: (p: ImportProgress) => void = () => {}): Promise<ImportReport> {
    const room = await prepareStorage(file.size, this.storage());
    if (room.problem) return { ok: false, problems: [room.problem] };
    const report = await this.runImport(file, pins, onProgress);
    return report.ok ? { ...report, persisted: room.persisted } : report;
  }

  private runImport(file: File, pins: ReleasePins | undefined, onProgress: (p: ImportProgress) => void): Promise<ImportReport> {
    const worker = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" });
    return new Promise<ImportReport>((resolve) => {
      worker.onmessage = (ev: MessageEvent<ImportMessage>) => {
        const msg = ev.data;
        if (msg.type === "progress") {
          onProgress(msg.progress);
          return;
        }
        this.lastImportPeakOpenEntries = msg.peakOpenEntries;
        worker.terminate();
        resolve(msg.report);
      };
      worker.onerror = (ev) => {
        worker.terminate();
        resolve({ ok: false, problems: [`import failed: ${ev.message || "worker error"}`] });
      };
      const request: ImportRequest = { file, rootDir: this.rootDir, release: this.release, pins };
      worker.postMessage(request);
    });
  }

  /** The imported app package's player data (player-import.ts), as a store of its own folder. */
  playerData(): ContentStore {
    return new ContentStore(playerRelease(this.release), this.rootDir, this.storage);
  }

  /**
   * Uses the content set the page's own server serves (SERVED_PATH: the desktop program's, already imported there)
   * when this browser has no set of its own imported: links it (a VALIDATED marker marked `served`, with the server's
   * hashes; its files are read from the server, its baked results kept here), again when the server's set changed,
   * and drops the link once the server says it serves none. A set the player imported is kept. Whether the set in use
   * is the served one.
   */
  async linkServed(fetchIndex: () => ReturnType<typeof fetchServedIndex> = fetchServedIndex): Promise<boolean> {
    const set = await this.current();
    const marker = set ? await this.marker(set) : undefined;
    if (marker && !marker.served) return false;
    let index: Awaited<ReturnType<typeof fetchServedIndex>>;
    try {
      index = await fetchIndex();
    } catch {
      return !!marker?.served; // not answered now: the link stays as it is
    }
    if (index?.release !== this.release) index = undefined; // another release's set: not this client's
    if (marker?.served && index && sameHashes(marker.sha256, index.sha256)) return true;
    // not while an import fills its folder (the player chose a zip meanwhile: theirs wins)
    const linked = await navigator.locks.request(importLock(this.rootDir), { ifAvailable: true }, async (lock) => {
      if (!lock) return false;
      return withContentLock(this.rootDir, async () => {
        const root = await contentRoot(this.rootDir);
        const now = await child(root, this.release);
        const nowMarker = (await hasFile(now, VALIDATED)) ? await this.marker(now!) : undefined;
        if (nowMarker && !nowMarker.served) return false; // imported meanwhile
        if (!index) {
          // the server serves no set now: the link goes (its baked results with it), the marker first
          if (now) {
            await remove(now, VALIDATED);
            await remove(root, this.release);
          }
          return false;
        }
        await remove(root, importingName(this.release));
        const work = await root.getDirectoryHandle(importingName(this.release), { create: true });
        const w = await (await work.getFileHandle(VALIDATED, { create: true })).createWritable();
        await w.write(JSON.stringify({ id: crypto.randomUUID(), sha256: index.sha256, served: true } satisfies Marker));
        await w.close();
        await swapIn(root, this.release); // as an import: the previous link's baked results go with it
        return true;
      });
    });
    return linked;
  }

  /** A file of the imported set, by its path in the set (e.g. `assets/<bundle>`). */
  async readFile(path: string): Promise<File> {
    let dir = await this.current();
    if (!dir) throw new Error("no content set imported");
    if ((await this.marker(dir)).served) return servedFile(path);
    const parts = path.split("/");
    const name = parts.pop()!;
    for (const part of parts) dir = await dir.getDirectoryHandle(part);
    return (await dir.getFileHandle(name)).getFile();
  }

  /**
   * The baked results of converter version `version` in the imported set's folder (baked/<version>/): a web pack's
   * (packs), and those baked on use. Nothing is deleted here (pruneBaked drops other versions'). While this context lives it
   * holds the version's shared lock, so no other tab prunes it. Writes belong to the set that was imported when the
   * store opened: once another set is swapped in, they are removed again (a worker of the old set must not bake into
   * it).
   */
  bakedStore(version: string): BakedStore {
    let dir: Promise<FileSystemDirectoryHandle> | undefined;
    let setId: string | undefined;
    const base = () =>
      (dir ??= (async () => {
        const set = await this.current();
        if (!set) throw new Error("no content set imported");
        setId = await this.setId(set);
        void navigator.locks.request(this.bakedLock(version), { mode: "shared" }, () => new Promise<never>(() => {}));
        const all = await set.getDirectoryHandle(BAKED_DIR, { create: true });
        return all.getDirectoryHandle(version, { create: true });
      })().catch((e: unknown) => {
        dir = undefined;
        throw e;
      }));
    const subdirs = new Map<string, Promise<FileSystemDirectoryHandle>>();
    const parent = (path: string, create: boolean): Promise<FileSystemDirectoryHandle> => {
      const at = path.lastIndexOf("/");
      if (at < 0) return base();
      const name = path.slice(0, at);
      const have = subdirs.get(name);
      if (have) return have;
      const made = (async () => {
        let d = await base();
        for (const part of name.split("/")) d = await d.getDirectoryHandle(part, { create });
        return d;
      })();
      made.catch(() => subdirs.delete(name));
      if (create) subdirs.set(name, made); // a missing folder looked up without creating it is looked up again later
      return made;
    };
    const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
    const loose: BakedStore = {
      get: async (path) => {
        try {
          const file = await (await (await parent(path, false)).getFileHandle(fileName(path))).getFile();
          return new Uint8Array(await file.arrayBuffer());
        } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
      },
      put: async (path, data) => {
        await base();
        const stale = async () => {
          const set = await child(await contentRoot(this.rootDir), this.release);
          return !set || (await this.setId(set)) !== setId;
        };
        const name = fileName(path);
        let folder: FileSystemDirectoryHandle;
        try {
          folder = await parent(path, true);
          await writeWhole(folder, name, data);
        } catch (e) {
          // the folder went with the set it belonged to (engines differ in what a write into a removed folder throws)
          if (await stale()) throw new StaleSetError("another content set was imported: not baked into it");
          throw e;
        }
        // only into the set this store opened on: checked after the write (a swap replaces the set's marker last, so
        // a write that landed in a newly swapped-in set always sees another id here), without holding the content lock
        // the set's readers take
        if (await stale()) {
          // a folder of the replaced set may be gone already, with the file
          await remove(folder, name).catch(() => {});
          throw new StaleSetError("another content set was imported: not baked into it");
        }
      },
    };
    // a web pack's results are in packs; those baked on use are files of their own
    return packedStore(loose, async (name) => {
      try {
        return await (await (await (await base()).getDirectoryHandle(PACK_DIR)).getFileHandle(name)).getFile();
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    });
  }

  /**
   * Deletes other converter versions' results baked on use (a client update made them unreadable), each unless a tab
   * still uses it (its shared lock). A web pack's results are never deleted: they cannot be made again without bundles.
   */
  async pruneBaked(version: string): Promise<void> {
    await withContentLock(this.rootDir, async () => {
      const set = await child(await contentRoot(this.rootDir), this.release);
      if (!set || !(await hasFile(set, VALIDATED)) || (await hasFile(set, WEB_PACK_INDEX))) return;
      const all = await child(set, BAKED_DIR);
      if (!all) return;
      const names: string[] = [];
      for await (const [name] of (all as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) if (name !== version) names.push(name);
      for (const name of names) await navigator.locks.request(this.bakedLock(name), { ifAvailable: true }, async (lock) => lock && remove(all, name));
    });
  }

  /**
   * Why the imported set cannot be played by this client, else null: a web pack made for another client version (its
   * results are not readable by this one, and it has no bundles to make them again).
   */
  async contentProblem(version: string): Promise<string | null> {
    const set = await this.current();
    if (!set || !(await hasFile(set, WEB_PACK_INDEX))) return null;
    const index = JSON.parse(await (await (await set.getFileHandle(WEB_PACK_INDEX)).getFile()).text()) as { converter?: string };
    return index.converter === version ? null : `The imported web pack was made for another version of this client (${index.converter}, this client ${version}): import the web pack of this release, or the content set.`;
  }

  /**
   * The imported set's pinned files' hashes (release.ts releaseFit checks them against a server's pins), as its import
   * recorded them; a set imported before imports recorded them has them hashed once and recorded now.
   */
  async setHashes(): Promise<SetHashes> {
    const set = await this.current();
    if (!set) throw new Error("no content set imported");
    const marker = await this.marker(set);
    if (marker.sha256) return marker.sha256;
    const hashes: SetHashes = {};
    const hash = async (dir: FileSystemDirectoryHandle, path: string) => {
      const what = classify(path);
      if (!what || !isPinned(what)) return;
      const data = await (await dir.getFileHandle(path.slice(path.lastIndexOf("/") + 1))).getFile().then((f) => f.arrayBuffer());
      hashes[path] = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map((b) => b.toString(16).padStart(2, "0")).join("");
    };
    if (await hasFile(set, METADATA_PATH)) await hash(set, METADATA_PATH);
    for (const folder of ["gamedata", "localization"]) {
      const dir = await child(set, folder);
      if (!dir) continue;
      for await (const [name] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) await hash(dir, `${folder}/${name}`);
    }
    await withContentLock(this.rootDir, async () => {
      const w = await (await set.getFileHandle(VALIDATED)).createWritable();
      await w.write(JSON.stringify({ ...marker, sha256: hashes }));
      await w.close();
    });
    return hashes;
  }

  private async marker(set: FileSystemDirectoryHandle): Promise<Marker> {
    try {
      return JSON.parse(await (await (await set.getFileHandle(VALIDATED)).getFile()).text()) as Marker;
    } catch {
      return {};
    }
  }

  /** the import an imported set came from (its marker's id; "" for a set imported before ids) */
  private async setId(set: FileSystemDirectoryHandle): Promise<string> {
    return (await this.marker(set)).id ?? "";
  }

  private bakedLock(version: string): string {
    return `arcane-baked:${this.rootDir}:${version}`;
  }

  /** whether the imported set is a web pack (web-pack.ts: baked results, no bundles) */
  async isWebPack(): Promise<boolean> {
    return hasFile(await this.current(), WEB_PACK_INDEX);
  }

  /** the bundles the imported set's list names */
  async bundleNames(): Promise<string[]> {
    const meta = JSON.parse(await (await this.readFile(METADATA_PATH)).text()) as { bundleInfo?: { bundleName?: string }[] };
    return (meta.bundleInfo ?? []).flatMap((b) => (b.bundleName ? [b.bundleName] : []));
  }

  async hasContent(): Promise<boolean> {
    return (await this.current()) !== undefined;
  }

  private async current(): Promise<FileSystemDirectoryHandle | undefined> {
    const root = await contentRoot(this.rootDir);
    await withContentLock(this.rootDir, () => recoverSwap(root, this.release));
    const dir = await child(root, this.release);
    return (await hasFile(dir, VALIDATED)) ? dir : undefined;
  }
}

/** The World's bundle source over a content set's files: assets/<name>, null when the set does not hold it. */
export function bundleSource(readFile: (path: string) => Promise<Blob>): (name: string) => Promise<Uint8Array | null> {
  return async (name) => {
    try {
      return new Uint8Array(await (await readFile(`assets/${name}`)).arrayBuffer());
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  };
}

/** a baked file not written because the set it was made from was replaced */
export class StaleSetError extends Error {
  override name = "StaleSetError";
}
