// Writes baked results as packs (src/content/bake/pack.ts has the format and the reader): files are appended to the
// current pack of their lane — "i" image files (stored as they are), "d" everything else (compressed in the zip) —
// and a pack is handed on once it reaches its target size. A record's chunks are stored apart and each distinct chunk
// once (by content), so what several records hold (a unit's skins: the same meshes, clips, textures) is kept once.
import { isImageFile } from "../../src/content/bake/image";
import { PACK_INDEX, PACKED_RECORD, type PackIndex } from "../../src/content/bake/pack";

const RECORD = 0x31524241; // "ABR1"
/** a record whose chunks are this small in all is kept whole (refs would not pay) */
const SPLIT_MIN = 4 << 10;

export type Lane = "d" | "i";

/** a finished pack: its name and its bytes as parts, in order */
export interface PackOut {
  name: string;
  lane: Lane;
  parts: Uint8Array[];
  size: number;
}

export class PackWriter {
  private readonly packs: string[] = [];
  private readonly entries: PackIndex["entries"] = {};
  private readonly open = new Map<Lane, { index: number; parts: Uint8Array[]; size: number }>();
  /** where each distinct chunk or file (by content hash) is */
  private readonly stored = new Map<string, [number, number, number]>();
  private readonly made: Record<Lane, number> = { d: 0, i: 0 };
  /** bytes not stored again (their content was already in a pack) */
  saved = 0;

  constructor(
    /** takes a finished pack (it is not touched again) */
    private readonly emit: (pack: PackOut) => void,
    /** a content hash of bytes */
    private readonly hash: (bytes: Uint8Array) => string,
    private readonly target = 32 << 20,
  ) {}

  /** whether a path was added */
  has(path: string): boolean {
    return path in this.entries;
  }

  /** Adds a file of the store (a path added before is ignored). */
  add(path: string, file: Uint8Array): void {
    if (this.has(path)) return;
    const chunks = recordChunks(file);
    if (!chunks) {
      this.entries[path] = this.put(isImageFile(file) ? "i" : "d", file);
      return;
    }
    const headLen = chunks[0]!.offset;
    const refs = new Uint8Array(4 + chunks.length * 16);
    const rv = new DataView(refs.buffer);
    rv.setUint32(0, chunks.length, true);
    chunks.forEach((c, i) => {
      const bytes = file.subarray(c.offset, c.offset + c.length);
      const [pack, offset] = this.put(isImageFile(bytes) ? "i" : "d", bytes);
      [pack, offset, c.length, c.offset].forEach((n, k) => rv.setUint32(4 + i * 16 + k * 4, n, true));
    });
    const entry = new Uint8Array(12 + headLen + refs.length);
    const ev = new DataView(entry.buffer);
    ev.setUint32(0, PACKED_RECORD, true);
    ev.setUint32(4, file.length, true);
    ev.setUint32(8, headLen, true);
    entry.set(file.subarray(0, headLen), 12);
    entry.set(refs, 12 + headLen);
    this.entries[path] = this.append("d", entry);
  }

  /** Hands on the open packs; the index file (its path in the packs' folder, its bytes). */
  finish(): { name: string; bytes: Uint8Array } {
    for (const lane of [...this.open.keys()]) this.close(lane);
    const index: PackIndex = { format: 1, packs: this.packs, entries: this.entries };
    return { name: PACK_INDEX, bytes: new TextEncoder().encode(JSON.stringify(index)) };
  }

  /** bytes stored once: where they already are, else appended */
  private put(lane: Lane, bytes: Uint8Array): [number, number, number] {
    const key = `${bytes.length}:${this.hash(bytes)}`;
    const have = this.stored.get(key);
    if (have) {
      this.saved += bytes.length;
      return have;
    }
    const at = this.append(lane, bytes);
    this.stored.set(key, at);
    return at;
  }

  private append(lane: Lane, bytes: Uint8Array): [number, number, number] {
    let p = this.open.get(lane);
    if (!p) {
      p = { index: this.packs.push(`${lane}${this.made[lane]++}`) - 1, parts: [], size: 0 };
      this.open.set(lane, p);
    }
    const at: [number, number, number] = [p.index, p.size, bytes.length];
    p.parts.push(bytes.slice()); // its own copy: the caller's buffer may be reused or moved
    p.size += bytes.length;
    if (p.size >= this.target) this.close(lane);
    return at;
  }

  private close(lane: Lane): void {
    const p = this.open.get(lane);
    if (!p) return;
    this.open.delete(lane);
    this.emit({ name: this.packs[p.index]!, lane, parts: p.parts, size: p.size });
  }
}

/** a record file's chunks (in file order) when it is worth splitting, else null (not a record, or small) */
function recordChunks(file: Uint8Array): { offset: number; length: number }[] | null {
  if (file.length < 8) return null;
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (v.getUint32(0, true) !== RECORD) return null;
  const headLen = v.getUint32(4, true);
  const { c } = JSON.parse(new TextDecoder().decode(file.subarray(8, 8 + headLen))) as { c: [string, number, number][] };
  if (!c.length || c.reduce((n, x) => n + x[2], 0) < SPLIT_MIN) return null;
  return c.map(([, offset, length]) => ({ offset, length })).sort((a, b) => a.offset - b.offset);
}
