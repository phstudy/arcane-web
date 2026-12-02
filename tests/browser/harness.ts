// Test page for browser specs (served by the Vite dev server): drives the content store as the app would.
import type { BakedStore } from "../../src/content/bake/cache";
import type { ReleasePins, SetHashes } from "../../src/content/release";
import { ContentStore, type ImportMessage, type ImportProgress, type ImportReport, type ImportRequest } from "../../src/content/store";

// Playwright's WebKit shares OPFS between contexts of one origin, so each test works in its own root directory.
let rootDir = "content";
let store = new ContentStore();
/** baked stores opened by the page, by converter version (kept: a store holds its version's lock while it lives) */
const stores: Record<string, BakedStore> = {};

const harness = {
  /** start a test: an empty store in OPFS directory `root` */
  async use(root: string): Promise<void> {
    rootDir = root;
    store = new ContentStore(undefined, root);
    await (await navigator.storage.getDirectory()).removeEntry(root, { recursive: true }).catch(() => {});
  },
  /** `pins` undefined: the server did not answer its pins (the set is checked on connect) */
  async importZip(base64: string, pins: ReleasePins | undefined) {
    const data = decode(base64);
    const progress: ImportProgress[] = [];
    const report: ImportReport = await store.importZip(new File([data], "content.zip"), pins, (p) => progress.push(p));
    return { report, progress, peakOpenEntries: store.lastImportPeakOpenEntries };
  },
  /** importZip on a browser offering `free` bytes more: the report, and whether the set is there afterwards */
  async importWithRoom(base64: string, pins: ReleasePins, free: number): Promise<{ report: ImportReport; hasContent: boolean }> {
    const tight = new ContentStore(undefined, rootDir, () => ({ persist: async () => true, estimate: async () => ({ quota: free, usage: 0 }) }));
    const report = await tight.importZip(new File([decode(base64)], "content.zip"), pins);
    return { report, hasContent: await tight.hasContent() };
  },
  /** importZip through swap-fails.worker.ts: the swap fails part-way after the set was validated */
  importWithFailingSwap(base64: string, pins: ReleasePins): Promise<ImportReport> {
    return importThrough(new Worker(new URL("./swap-fails.worker.ts", import.meta.url), { type: "module" }), base64, pins);
  },
  /** importZip through async-handles.worker.ts (access handles whose truncate / flush / close return Promises): the report, then the handles left open */
  async importWithAsyncHandles(base64: string, pins: ReleasePins): Promise<{ report: ImportReport; openHandles: number }> {
    const worker = new Worker(new URL("./async-handles.worker.ts", import.meta.url), { type: "module" });
    const openHandles = new Promise<number>((resolve) =>
      worker.addEventListener("message", (ev: MessageEvent<{ type: string; open: number }>) => ev.data.type === "handles" && resolve(ev.data.open)),
    );
    const report = await importThrough(worker, base64, pins, false);
    const got = { report, openHandles: await openHandles };
    worker.terminate();
    return got;
  },
  async readText(path: string): Promise<string> {
    return (await store.readFile(path)).text();
  },
  hasContent: () => store.hasContent(),
  /** links the set the page's server serves (the spec answers SERVED_PATH with page.route) */
  linkServed: () => store.linkServed(),
  setHashes: (): Promise<SetHashes> => store.setHashes(),
  contentProblem: (version: string) => store.contentProblem(version),
  pruneBaked: (version: string) => store.pruneBaked(version),
  /** opens converter `version`'s baked store (this page then holds its lock) and reads a file of it: its text or null */
  async bakedRead(version: string, path: string): Promise<string | null> {
    const data = await (stores[version] ??= store.bakedStore(version)).get(path);
    return data && new TextDecoder().decode(data);
  },
  /** writes a baked file through the store opened for `version` (bakedRead): "ok", or the error's name */
  async bakedWrite(version: string, path: string, text: string): Promise<string> {
    try {
      await (stores[version] ??= store.bakedStore(version)).put!(path, new TextEncoder().encode(text));
      return "ok";
    } catch (e) {
      return e instanceof Error ? e.name : String(e);
    }
  },
  /**
   * writes a baked file of `size` bytes through the store opened for `version` while reading it again and again until
   * the write is done: the lengths the reads saw (-1: no file), then the length read once it is done
   */
  async bakedWriteWhileReading(version: string, path: string, size: number): Promise<{ seen: number[]; after: number }> {
    const baked = (stores[version] ??= store.bakedStore(version));
    let done = false;
    const write = baked.put!(path, new Uint8Array(size).fill(7)).finally(() => (done = true));
    const seen = new Set<number>();
    while (!done) seen.add((await baked.get(path))?.length ?? -1);
    await write;
    return { seen: [...seen].sort((a, b) => a - b), after: (await baked.get(path))?.length ?? -1 };
  },
  /** write text files under the store's root directory (paths with "/"), e.g. to stage an interrupted swap */
  async writeTree(files: Record<string, string>): Promise<void> {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(rootDir, { create: true });
    for (const [path, text] of Object.entries(files)) {
      const parts = path.split("/");
      const name = parts.pop()!;
      let dir = root;
      for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(text);
      await w.close();
    }
  },
  /** every path under the store's root directory */
  async tree(): Promise<string[]> {
    const root = await navigator.storage.getDirectory();
    const out: string[] = [];
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
      for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        out.push(prefix + name);
        if (h.kind === "directory") await walk(h as FileSystemDirectoryHandle, `${prefix}${name}/`);
      }
    };
    await walk(await root.getDirectoryHandle(rootDir, { create: true }), "");
    return out.sort();
  },
};

/** an import run in a test worker, as ContentStore.importZip runs it in the import worker */
async function importThrough(worker: Worker, base64: string, pins: ReleasePins, terminate = true): Promise<ImportReport> {
  const request: ImportRequest = { file: new File([decode(base64)], "content.zip"), rootDir, release: store.release, pins };
  const report = await new Promise<ImportReport>((resolve) => {
    worker.addEventListener("message", (ev: MessageEvent<ImportMessage>) => ev.data.type === "done" && resolve(ev.data.report));
    worker.postMessage(request);
  });
  if (terminate) worker.terminate();
  return report;
}

function decode(base64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(base64);
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
  return data;
}

declare global {
  interface Window {
    harness: typeof harness;
  }
}
window.harness = harness;
document.title = "ready";
