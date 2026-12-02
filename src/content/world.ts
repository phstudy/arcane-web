// The asset world: loaded bundles with their dependencies, PPtr resolution across bundles, cached object reads, all held
// within a byte cap (bundles nobody uses are released, least recently used first, and loaded again on their next use).
// Bundle bytes come from an injected source, so the world runs in node tests as well as in the worker.

import { parseBundle } from "../unity/bundle";
import { parseSerialized, readObject, SerializedError, type SerializedFile, type SerializedType } from "../unity/serialized";
import type { TypeTreeNode } from "../unity/typetree";
import type { PerfLog } from "./perf";

/**
 * Files not in a bundle (a player build's data): one serialized file with the resource files beside it. Its
 * dependencies are the files it references, named as bundles `depPrefix` + the file's name (null: loaded alone, its
 * references resolve only to files loaded otherwise).
 */
export interface LooseFiles {
  serialized: { name: string; data: Uint8Array };
  resources: { name: string; data: Uint8Array }[];
  depPrefix: string | null;
}

/** The bytes of a bundle (or loose files), or null when the set does not hold it (any other failure rejects). */
export type BundleSource = (name: string) => Promise<Uint8Array | LooseFiles | null>;

/** The typetree of a type a file was stored without (undefined: none known, its objects cannot be read). */
export type TypeTreeSource = (world: World, sf: SerializedFile, type: SerializedType) => TypeTreeNode | undefined;
export interface PPtr {
  fileId: number;
  pathId: bigint;
}
export interface Resolved {
  sf: SerializedFile;
  pathId: bigint;
}

const SERIALIZED_FLAG = 4;
const ASSET_BUNDLE_CLASS = 142;
const ASSET_BUNDLE_MANIFEST_CLASS = 290;
/** the content set's AssetBundleManifest bundle: the only record of a scene bundle's dependencies */
export const MANIFEST_BUNDLE = "manifest";

/** "archive:/CAB-x/CAB-x" and "CAB-x" both name the file CAB-x */
const fileKey = (name: string) => name.slice(name.lastIndexOf("/") + 1).toLowerCase();

/** what the world holds by default before it releases bundles nobody uses */
export const DEFAULT_MAX_BYTES = 256 << 20;

export interface WorldOptions {
  /** bytes held (bundle data, parsed objects, derived data such as decoded textures) before unused bundles are released */
  maxBytes?: number;
  /** where each bundle load's timing goes (the performance profile) */
  perf?: PerfLog;
  /** typetrees for files stored without them */
  typeTrees?: TypeTreeSource;
}

interface LoadedBundle {
  name: string;
  files: SerializedFile[];
  resources: string[];
  /** dependency bundles named by its AssetBundle */
  deps: string[];
  bytes: number;
  /** requests using it (withBundle) */
  pins: number;
  /** use counter value of the last use (least recently used is released first) */
  lastUse: number;
  objects: Map<SerializedFile, Map<bigint, Record<string, unknown>>>;
  derived: Map<string, unknown>;
}

export class World {
  /** CABs that PPtrs pointed at but no loaded bundle holds (lower case) */
  readonly missing = new Set<string>();
  /** objects parsed so far (cache misses) */
  parses = 0;
  /** dependency bundles named by a loaded bundle but absent from the set */
  readonly missingBundles = new Set<string>();

  private readonly maxBytes: number;
  private readonly perf: PerfLog | undefined;
  private readonly typeTrees: TypeTreeSource | undefined;
  /** in load order: dependencies before their dependents */
  private readonly loaded = new Map<string, LoadedBundle>();
  private readonly files = new Map<string, SerializedFile>();
  private readonly resources = new Map<string, Uint8Array>();
  private readonly owners = new Map<SerializedFile, LoadedBundle>();
  private held = 0;
  private uses = 0;
  /** one load at a time: concurrent loads of bundles that depend on each other would otherwise wait on each other */
  private queue: Promise<unknown> = Promise.resolve();
  private busy = false;
  /** the manifest's dependencies by bundle name, read once when a scene bundle needs them (null: no manifest) */
  private manifest: Promise<Map<string, string[]> | null> | undefined;

  constructor(
    private readonly source: BundleSource,
    options: WorldOptions = {},
  ) {
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.perf = options.perf;
    this.typeTrees = options.typeTrees;
  }

  /** names of the loaded bundles, dependencies before their dependents */
  get bundles(): string[] {
    return [...this.loaded.keys()];
  }

  /** bytes held now (see WorldOptions.maxBytes) */
  get bytesHeld(): number {
    return this.held;
  }

  /** Loads a bundle after its `AssetBundle.m_Dependencies`; a bundle already loaded is not loaded again. */
  loadBundle(name: string): Promise<void> {
    return this.withBundle(name, () => {});
  }

  /**
   * Runs `use` with a bundle and its dependencies loaded (again, if they were released) and held: none of them is released
   * until `use` settles.
   */
  async withBundle<T>(name: string, use: () => T | Promise<T>): Promise<T> {
    const held = await this.serialized(async () => {
      await this.ensure(name, new Set(), true);
      const closure = this.closure(name);
      for (const b of closure) {
        b.pins++;
        b.lastUse = ++this.uses;
      }
      return closure;
    });
    try {
      return await use();
    } finally {
      for (const b of held) b.pins--;
      this.evict();
    }
  }

  /**
   * A value computed from a loaded file (e.g. a decoded texture), kept with its bundle and counted in its bytes; made
   * again after the bundle was released.
   */
  derive<T>(sf: SerializedFile, key: string, make: () => T, bytes: (value: T) => number): T {
    return this.deriveIn(this.owners.get(sf), key, make, bytes);
  }

  /** Drops a derived value (e.g. a decode that failed: made again on its next use). */
  forget(sf: SerializedFile, key: string): void {
    this.owners.get(sf)?.derived.delete(key);
  }

  /** `derive` for a value of a whole bundle (e.g. a scene extracted from it), kept while the bundle stays loaded. */
  deriveBundle<T>(name: string, key: string, make: () => T, bytes: (value: T) => number): T {
    return this.deriveIn(this.loaded.get(name), key, make, bytes);
  }

  private deriveIn<T>(owner: LoadedBundle | undefined, key: string, make: () => T, bytes: (value: T) => number): T {
    if (!owner) return make();
    if (owner.derived.has(key)) return owner.derived.get(key) as T;
    const value = make();
    owner.derived.set(key, value);
    this.grow(owner, bytes(value));
    return value;
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      this.busy = true;
      try {
        return await task();
      } finally {
        this.busy = false;
        this.evict();
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  /** Loads a bundle unless loaded, and whatever of its dependencies is not (any more). */
  private async ensure(name: string, chain: Set<string>, required = false): Promise<void> {
    if (name.startsWith(".")) throw new Error(`${name} is not a bundle`);
    if (chain.has(name)) return; // dependency cycle: the bundle is already on its way in
    const inner = new Set(chain).add(name);
    const have = this.loaded.get(name);
    if (have) {
      for (const dep of have.deps) await this.ensure(dep, inner);
      return;
    }
    if (!required && this.missingBundles.has(name)) return;
    await this.loadNow(name, inner, required);
  }

  private async loadNow(name: string, chain: Set<string>, required: boolean): Promise<void> {
    const started = this.perf?.now();
    const bytes = await this.source(name);
    const read = this.perf?.now();
    if (!bytes) {
      if (required) throw new Error(`bundle ${name} is not in the content set`);
      this.missingBundles.add(name);
      return;
    }
    const sfs: SerializedFile[] = [];
    const resources: [string, Uint8Array][] = [];
    const deps: string[] = [];
    let size = 0;
    if (bytes instanceof Uint8Array) {
      for (const f of parseBundle(bytes).files) {
        size += f.data.byteLength;
        if (f.flags & SERIALIZED_FLAG) sfs.push(parseSerialized(f.name, f.data));
        else resources.push([fileKey(f.name), f.data]);
      }
    } else {
      const sf = parseSerialized(bytes.serialized.name, bytes.serialized.data);
      sfs.push(sf);
      size += bytes.serialized.data.byteLength;
      for (const r of bytes.resources) {
        resources.push([fileKey(r.name), r.data]);
        size += r.data.byteLength;
      }
      const prefix = bytes.depPrefix;
      if (prefix !== null) deps.push(...sf.externals.map((e) => prefix + e));
    }
    let scene = false;
    for (const sf of sfs) {
      for (const obj of sf.objects.values()) {
        if (obj.classId !== ASSET_BUNDLE_CLASS) continue;
        const ab = readObject(sf, obj.pathId);
        deps.push(...(ab.m_Dependencies as string[]));
        if (ab.m_IsStreamedSceneAssetBundle) scene = true;
      }
    }
    // a scene bundle (an arena) names no dependencies itself: the manifest has them
    if (started !== undefined && read !== undefined) this.perf!.add({ kind: "bundle", name, ms: this.perf!.now() - started, readMs: read - started, bytes: size });
    if (scene && !deps.length) deps.push(...((await this.manifestDeps()).get(name) ?? []));
    for (const dep of deps) await this.ensure(dep, chain);
    const rec: LoadedBundle = { name, files: sfs, resources: resources.map(([k]) => k), deps, bytes: 0, pins: 0, lastUse: ++this.uses, objects: new Map(), derived: new Map() };
    for (const sf of sfs) {
      const key = fileKey(sf.name);
      this.files.set(key, sf);
      this.owners.set(sf, rec);
      this.missing.delete(key);
    }
    for (const [key, data] of resources) this.resources.set(key, data);
    this.loaded.set(name, rec);
    this.grow(rec, size);
  }

  private manifestDeps(): Promise<Map<string, string[]>> {
    this.manifest ??= this.source(MANIFEST_BUNDLE).then((bytes) => (bytes instanceof Uint8Array ? readManifest(bytes) : null));
    return this.manifest.then((m) => m ?? new Map());
  }

  /** a loaded bundle with its loaded dependencies, dependencies first */
  private closure(name: string): LoadedBundle[] {
    const out: LoadedBundle[] = [];
    const seen = new Set<string>();
    const walk = (n: string) => {
      const b = this.loaded.get(n);
      if (!b || seen.has(n)) return;
      seen.add(n);
      for (const dep of b.deps) walk(dep);
      out.push(b);
    };
    walk(name);
    return out;
  }

  private grow(b: LoadedBundle, bytes: number): void {
    b.bytes += bytes;
    this.held += bytes;
  }

  /** Releases unused bundles, least recently used first, until the world is within its cap (not while a load runs). */
  private evict(): void {
    if (this.busy || this.held <= this.maxBytes) return;
    const idle = [...this.loaded.values()].filter((b) => b.pins === 0).sort((x, y) => x.lastUse - y.lastUse);
    for (const b of idle) {
      if (this.held <= this.maxBytes) break;
      this.release(b);
    }
  }

  private release(b: LoadedBundle): void {
    this.loaded.delete(b.name);
    for (const sf of b.files) {
      const key = fileKey(sf.name);
      if (this.files.get(key) === sf) this.files.delete(key);
      this.owners.delete(sf);
    }
    for (const key of b.resources) this.resources.delete(key);
    this.held -= b.bytes;
  }

  /** A loaded serialized file by CAB name. */
  file(cab: string): SerializedFile | undefined {
    return this.files.get(fileKey(cab));
  }

  /** A resource file (e.g. a .resS with texture data) of any loaded bundle, by name. */
  resource(name: string): Uint8Array | undefined {
    return this.resources.get(fileKey(name));
  }

  /** Where a PPtr found in `sf` points; null for a null PPtr or a target that is not loaded (the CAB is then in `missing`). */
  resolve(sf: SerializedFile, pptr: PPtr): Resolved | null {
    if (pptr.pathId === 0n) return null;
    let target = sf;
    if (pptr.fileId !== 0) {
      const cab = sf.externals[pptr.fileId - 1];
      if (cab === undefined) throw new SerializedError(`${sf.name}: PPtr to external file ${pptr.fileId}, which the file does not list`);
      const found = this.files.get(cab);
      if (!found) {
        this.missing.add(cab);
        return null;
      }
      target = found;
    }
    return target.objects.has(pptr.pathId) ? { sf: target, pathId: pptr.pathId } : null;
  }

  /** An object's fields as plain data, parsed once while its bundle stays loaded. */
  read(sf: SerializedFile, pathId: bigint): Record<string, unknown> {
    const owner = this.owners.get(sf);
    let perFile = owner?.objects.get(sf);
    if (owner && !perFile) owner.objects.set(sf, (perFile = new Map()));
    let value = perFile?.get(pathId);
    if (!value) {
      value = readObject(sf, pathId, this.treeOf(sf, pathId));
      this.parses++;
      if (owner && perFile) {
        perFile.set(pathId, value);
        this.grow(owner, sf.objects.get(pathId)?.byteSize ?? 0); // the parsed form is about as big as its bytes
      }
    }
    return value;
  }

  /** an object's typetree when its file was stored without them (the source's, kept with the file's type) */
  private treeOf(sf: SerializedFile, pathId: bigint): TypeTreeNode | undefined {
    const obj = sf.objects.get(pathId);
    if (!obj || obj.typeTree) return undefined;
    const type = sf.types[obj.typeIndex]!;
    if (!type.tree && this.typeTrees) type.tree = this.typeTrees(this, sf, type);
    return type.tree;
  }

  /** The serialized files of a loaded bundle. */
  filesOf(bundle: string): readonly SerializedFile[] {
    const b = this.loaded.get(bundle);
    if (!b) throw new Error(`bundle ${bundle} is not loaded`);
    return b.files;
  }

  /** The bundle a loaded serialized file came from. */
  bundleOf(sf: SerializedFile): string {
    const b = this.owners.get(sf);
    if (!b) throw new Error(`${sf.name} is not a loaded bundle's file`);
    return b.name;
  }

  /** Where an object of a loaded bundle lies, in whichever of the bundle's serialized files. */
  locate(bundle: string, pathId: bigint): Resolved {
    const sf = this.filesOf(bundle).find((s) => s.objects.has(pathId));
    if (!sf) throw new SerializedError(`${bundle}: no object ${pathId}`);
    return { sf, pathId };
  }

  /** An object of a loaded bundle, wherever in the bundle's serialized files it lies. */
  readIn(bundle: string, pathId: bigint): Record<string, unknown> {
    const at = this.locate(bundle, pathId);
    return this.read(at.sf, at.pathId);
  }

  /**
   * A loaded bundle's asset by name (the bundle that holds it and its path id): the file name of its container path, without extension, in any
   * case (gamedata names icons as "<bundle>/<name>", e.g. "icons_inventory_currency/grind").
   */
  named(bundle: string, name: string): { bundle: string; pathId: bigint } {
    const want = name.toLowerCase();
    for (const sf of this.filesOf(bundle)) {
      for (const obj of sf.objects.values()) {
        if (obj.classId !== ASSET_BUNDLE_CLASS) continue;
        for (const [path, info] of this.read(sf, obj.pathId).m_Container as [string, { asset: PPtr }][]) {
          const file = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]*$/, "");
          const at = file.toLowerCase() === want ? this.resolve(sf, info.asset) : null;
          if (at) return { bundle: this.bundleOf(at.sf), pathId: at.pathId };
        }
      }
    }
    throw new SerializedError(`${bundle}: no asset named ${name}`);
  }

  /** The class name of a MonoBehaviour's script (`m_Script` → `MonoScript.m_ClassName`); undefined when the script is not loaded. */
  scriptName(sf: SerializedFile, monoBehaviour: Record<string, unknown>): string | undefined {
    const target = this.resolve(sf, monoBehaviour.m_Script as PPtr);
    return target ? (this.read(target.sf, target.pathId).m_ClassName as string) : undefined;
  }
}

/** An AssetBundleManifest bundle's dependencies by bundle name. */
export function readManifest(bytes: Uint8Array): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const f of parseBundle(bytes).files) {
    if (!(f.flags & SERIALIZED_FLAG)) continue;
    const sf = parseSerialized(f.name, f.data);
    for (const obj of sf.objects.values()) {
      if (obj.classId !== ASSET_BUNDLE_MANIFEST_CLASS) continue;
      const m = readObject(sf, obj.pathId) as { AssetBundleNames: [number, string][]; AssetBundleInfos: [number, { AssetBundleDependencies: number[] }][] };
      const names = new Map(m.AssetBundleNames);
      for (const [i, info] of m.AssetBundleInfos) {
        const name = names.get(i);
        if (name !== undefined) out.set(name, info.AssetBundleDependencies.flatMap((d) => names.get(d) ?? []));
      }
    }
  }
  return out;
}
