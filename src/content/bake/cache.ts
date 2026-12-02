// Baked results: what the asset calls answer, kept as files so a call answered once (or baked ahead by the web pack
// tool) is answered again without loading, decompressing and decoding bundles. A call's result is a record file
// (record.ts) at a path made of its method and arguments; a texture is an image file (image.ts). The files live in a
// BakedStore: the content set's folder in OPFS (bake on use, or a web pack's packs: pack.ts), or the web pack tool's
// output.
import { encodeGpu } from "./image";
import type { GpuImage } from "../../unity/texture";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Transfer } from "../rpc";
import type { ImageCodec, RgbaPixels } from "./image";
import { decodeRecord, encodeRecord } from "./record";

/** The files of one converter version's baked results, by path ("r/<method>/<hash>", "t/<hash>"). */
export interface BakedStore {
  /** a file's bytes; null when there is none */
  get(path: string): Promise<Uint8Array | null>;
  /** keeps a file (absent: the store is read-only, e.g. a web pack without the bundles to bake more) */
  put?(path: string, data: Uint8Array): Promise<void>;
}

/** The asset methods whose results are baked: everything a screen loads from bundles, and the gamedata's tables. */
export const BAKED_METHODS = ["prefab", "named", "sprite", "unit", "unitVisual", "unitStage", "arena", "towerScene", "clubWarScene", "homeScene", "expeditionBoard", "expeditionFloorScene", "prefabPart", "cinematic", "effectObject", "postShaders", "campaignBackdrop", "raidShowcase", "squadScene", "fontAsset", "spriteAsset", "fontMapping", "uiMaterial", "fontFile", "audioClip", "audioGroup", "audioMixer", "visual", "table", "tableNames", "viewData", "playerPrefab", "playerShader"] as const;
export type BakedMethod = (typeof BAKED_METHODS)[number];

/** a call's arguments as one string: bigints as decimals, trailing undefined arguments dropped */
export function argsKey(args: readonly unknown[]): string {
  const a = [...args];
  while (a.length && a.at(-1) === undefined) a.pop();
  return JSON.stringify(a, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

const hash = (s: string) => bytesToHex(sha256(new TextEncoder().encode(s))).slice(0, 32);

/** where a call's record is */
export const recordPath = (method: BakedMethod, args: readonly unknown[]): string => `r/${method}/${hash(argsKey(args))}`;
/** where a texture (by its sprite record's key) is */
export const texturePath = (key: string): string => `t/${hash(key)}`;

/**
 * Whether an error is the moment's, not the content set's: reading a file failed (a DOMException: not readable,
 * aborted, quota, ...), memory ran out (RangeError), or the call was torn down. Such a failure is not baked; the call
 * is made again next time. Every other failure is the converter's answer for this content (an asset it lacks, a
 * prefab that is not a view) and is baked.
 */
export function isTransient(e: unknown): boolean {
  if (e instanceof RangeError || (typeof DOMException !== "undefined" && e instanceof DOMException)) return true;
  const name = e instanceof Error ? e.name : "";
  return ["AbortError", "NotReadableError", "QuotaExceededError", "InternalError", "TimeoutError"].includes(name);
}

/** a record of a call that failed: its message */
const FAILED = "$failed";
const isFailure = (v: unknown): v is { [FAILED]: string } => !!v && typeof v === "object" && typeof (v as Record<string, unknown>)[FAILED] === "string" && Object.keys(v).length === 1;

/** a result to encode and write: a record's value, or a texture's pixels */
export type EncodeJob =
  | { path: string; record: unknown; pixels?: undefined; gpu?: undefined }
  | { path: string; pixels: RgbaPixels; record?: undefined; gpu?: undefined }
  | { path: string; gpu: GpuImage; record?: undefined; pixels?: undefined };

/** Encodes a job (a record file, or a texture's image file) and writes it to `store`. */
export async function encodeJob(job: EncodeJob, images: ImageCodec, store: Required<BakedStore>): Promise<void> {
  await store.put(job.path, job.gpu ? encodeGpu(job.gpu) : job.pixels ? await images.encode(job.pixels, "ui") : await encodeRecord(job.record, images));
}

/** Reads and writes baked results in a store; writes happen after the answer, without holding it up. */
export class BakedCache {
  /** results answered from the store, and made (and written) here */
  hits = 0;
  misses = 0;
  /** writes that failed (the bundle they belong to is not baked: background baking does not mark it done) */
  failedWrites = 0;
  private pending = new Set<Promise<unknown>>();

  constructor(
    private readonly store: BakedStore,
    /** how images are written and read (PNG or WebP files) */
    private readonly images: ImageCodec,
    /** told when a write fails (the answer was given anyway) */
    private readonly warn: (msg: string) => void = (m) => console.warn(m),
    /**
     * hands what is to be baked to another thread (encode.worker.ts: encodeJob) instead of encoding it here, so a
     * screen's next call is not held up by PNG encoding; the value is copied when handed (posted)
     */
    private readonly offload?: (job: EncodeJob) => void,
  ) {}

  /**
   * A call's baked result, else null; a call baked as failing throws its error again. A record that cannot be read
   * (damaged) counts as missing: the call is made (and baked) again where the bundles are.
   */
  async get(method: BakedMethod, args: readonly unknown[]): Promise<Transfer | null> {
    const bytes = await this.store.get(recordPath(method, args));
    if (!bytes) return null;
    let decoded: Awaited<ReturnType<typeof decodeRecord>>;
    try {
      decoded = await decodeRecord(bytes, this.images);
    } catch (e) {
      this.warn(`baked ${method}${argsKey(args)} is unreadable, made again: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
    const { value, transfer } = decoded;
    this.hits++;
    if (isFailure(value)) throw new Error(value[FAILED]);
    return new Transfer(value, transfer);
  }

  /** Keeps a call's result (its arrays are copied now: the caller may transfer them right after). */
  put(method: BakedMethod, args: readonly unknown[], value: unknown): void {
    const put = this.store.put?.bind(this.store);
    if (!put) return;
    const path = recordPath(method, args);
    if (this.offload) this.offload({ path, record: value });
    else this.track(encodeRecord(value, this.images).then((bytes) => put(path, bytes)), `${method}${argsKey(args)}`);
  }

  /**
   * The call's baked result, else `make`'s (then kept); either way as a Transfer (a baked one moves the arrays it
   * decoded), whatever `make` returns: a caller that works on the value takes it from `.value`.
   */
  async record<T>(method: BakedMethod, args: readonly unknown[], make: () => T | Transfer<T> | Promise<T | Transfer<T>>): Promise<Transfer<T>> {
    const got = await this.get(method, args);
    if (got) return got as Transfer<T>;
    this.misses++;
    let out: T | Transfer<T>;
    try {
      out = await make();
    } catch (e) {
      // the content set decides it (an asset it lacks): baked as failing, it fails again without loading anything
      if (!isTransient(e)) this.put(method, args, { [FAILED]: e instanceof Error ? e.message : String(e) });
      throw e;
    }
    this.put(method, args, out instanceof Transfer ? out.value : out);
    return out instanceof Transfer ? out : new Transfer(out, []);
  }

  /**
   * A texture's baked file (an image, or GPU data: image.ts) as `decode` reads it, else `make`'s pixels or GPU data
   * (then kept as such a file). A baked file that does not decode (damaged) counts as missing.
   */
  async texture<T>(key: string, make: () => Promise<RgbaPixels | GpuImage>, decode: (file: Uint8Array) => Promise<T>): Promise<{ decoded: T } | { pixels: RgbaPixels } | { gpu: GpuImage }> {
    const path = texturePath(key);
    const file = await this.store.get(path);
    if (file) {
      try {
        const decoded = await decode(file);
        this.hits++;
        return { decoded };
      } catch (e) {
        this.warn(`baked texture ${key} is unreadable, made again: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    this.misses++;
    const made = await make();
    const put = this.store.put?.bind(this.store);
    if ("levels" in made) {
      if (put) {
        if (this.offload) this.offload({ path, gpu: made });
        else this.track(put(path, encodeGpu(made)), `texture ${key}`);
      }
      return { gpu: made };
    }
    if (put) {
      if (this.offload) this.offload({ path, pixels: made });
      else this.track(this.images.encode(made, "ui").then((bytes) => put(path, bytes)), `texture ${key}`);
    }
    return { pixels: made };
  }

  /** a baked texture's file as a bitmap to draw */
  bitmap(file: Uint8Array): Promise<ImageBitmap> {
    return this.images.bitmap(file);
  }

  /** settles once every write begun so far has (tests, the web pack tool) */
  async flush(): Promise<void> {
    while (this.pending.size) await Promise.all(this.pending);
  }

  private track(p: Promise<unknown>, what: string): void {
    const done = p
      .catch((e: unknown) => {
        this.failedWrites++;
        this.warn(`baking ${what} failed: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => this.pending.delete(done));
    this.pending.add(done);
  }
}
