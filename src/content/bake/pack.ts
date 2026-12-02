// Packs: a web pack's baked results as a few large files instead of one file per result (an import writes a few dozen
// files instead of ~56 000), with the arrays and images several records hold (a unit's skins share meshes, clips and
// textures) stored once. The web pack tool writes them (tools/web-pack/pack-writer.ts); the asset worker reads them
// through packedStore, behind the BakedStore every baked read goes through.
//
//   baked/<converter>/p/index.json   PackIndex: each file's pack, offset and length
//   baked/<converter>/p/<name>       a pack: files back to back ("d<n>": records and data, "i<n>": image files)
//
// A file in a pack is the file itself (a texture, a small record), or a record whose chunks (record.ts) are stored
// apart, possibly in other packs:
//
//   "ABP1" | u32 record length | u32 head length | head (the record up to its first chunk) | u32 count
//   | count × (u32 pack, u32 offset, u32 length, u32 at)                         (all little endian)
//
// read back as the record file: the head, then each chunk copied to `at`.
import type { BakedStore } from "./cache";

/** the packs' folder in a converter version's baked results, and the index's name in it */
export const PACK_DIR = "p";
export const PACK_INDEX = "index.json";

export interface PackIndex {
  format: 1;
  /** the packs' file names, by number */
  packs: string[];
  /** each file's [pack, offset, length] by its path in the store */
  entries: Record<string, [number, number, number]>;
}

export const PACKED_RECORD = 0x31504241; // "ABP1" little endian
/** chunks this close in a pack are read together */
const RUN_GAP = 64 << 10;

export class PackError extends Error {
  override name = "PackError";
}

/**
 * The store's files and those of its packs (index first): reads find a file in the packs, else in `loose`; writes go
 * to `loose`. `readPack` gives a file of the packs' folder, null when there is none (a set without packs).
 */
export function packedStore(loose: BakedStore, readPack: (name: string) => Promise<Blob | null>): BakedStore {
  let index: Promise<PackIndex | null> | undefined;
  const files = new Map<number, Promise<Blob>>();
  const loadIndex = () =>
    (index ??= readPack(PACK_INDEX)
      .then(async (blob) => {
        if (!blob) return null;
        const got = JSON.parse(await blob.text()) as PackIndex;
        if (got.format !== 1) throw new PackError(`pack index format ${got.format} is not one this client reads`);
        return got;
      })
      .catch((e: unknown) => {
        index = undefined;
        throw e;
      }));
  const slice = async (idx: PackIndex, pack: number, offset: number, length: number): Promise<Uint8Array> => {
    const name = idx.packs[pack];
    if (name === undefined) throw new PackError(`no pack ${pack}`);
    let file = files.get(pack);
    if (!file) {
      file = readPack(name).then((b) => {
        if (!b) throw new PackError(`pack ${name} is missing`);
        return b;
      });
      file.catch(() => files.delete(pack));
      files.set(pack, file);
    }
    const blob = await file;
    if (offset + length > blob.size) throw new PackError(`pack ${name}: ${offset}+${length} past its end (${blob.size})`);
    return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
  };
  return {
    get: async (path) => {
      const idx = await loadIndex();
      const at = idx?.entries[path];
      if (!idx || !at) return loose.get(path);
      const entry = await slice(idx, ...at);
      return entry.length >= 4 && new DataView(entry.buffer, entry.byteOffset).getUint32(0, true) === PACKED_RECORD ? unpackRecord(entry, (p, o, l) => slice(idx, p, o, l)) : entry;
    },
    ...(loose.put ? { put: loose.put.bind(loose) } : {}),
  };
}

/** A packed record (ABP1) as its record file, its chunks read with `read`. */
export async function unpackRecord(entry: Uint8Array, read: (pack: number, offset: number, length: number) => Promise<Uint8Array>): Promise<Uint8Array> {
  const v = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
  if (entry.length < 12 || v.getUint32(0, true) !== PACKED_RECORD) throw new PackError("not a packed record");
  const total = v.getUint32(4, true);
  const headLen = v.getUint32(8, true);
  if (12 + headLen + 4 > entry.length || headLen > total) throw new PackError("packed record head past its end");
  const out = new Uint8Array(total);
  out.set(entry.subarray(12, 12 + headLen));
  const count = v.getUint32(12 + headLen, true);
  const refs = 16 + headLen;
  if (refs + count * 16 > entry.length) throw new PackError("packed record chunk list past its end");
  const chunks = Array.from({ length: count }, (_, i) => {
    const r = refs + i * 16;
    const [pack, offset, length, at] = [0, 4, 8, 12].map((o) => v.getUint32(r + o, true)) as [number, number, number, number];
    if (at + length > total) throw new PackError(`chunk ${i} past the record's end`);
    return { pack, offset, length, at };
  });
  // one read per run of nearby chunks (a record's own chunks lie together, before it)
  chunks.sort((a, b) => a.pack - b.pack || a.offset - b.offset);
  const runs: (typeof chunks)[] = [];
  for (const c of chunks) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (run && last && last.pack === c.pack && c.offset - (last.offset + last.length) <= RUN_GAP) run.push(c);
    else runs.push([c]);
  }
  await Promise.all(
    runs.map(async (run) => {
      const start = run[0]!.offset;
      const end = Math.max(...run.map((c) => c.offset + c.length));
      const bytes = await read(run[0]!.pack, start, end - start);
      for (const c of run) out.set(bytes.subarray(c.offset - start, c.offset - start + c.length), c.at);
    }),
  );
  return out;
}
