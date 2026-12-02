// The passholder seasons' windows as the server serves them. The server rotates the seasons onto its own calendar: it
// rewrites each served season's begin / end in the gamedata it hands out and publishes the rewrite as a delta of the
// content set's gamedata-static.bin (arcane-server served_gamedata.py, "AGD1"). The browser keeps the content set's
// own .bin; this rebuilds the served one from it and the delta, and reads the passholder seasons' id, begin and end
// from it (the only rewritten fields the passholder screens read; the JSON copy of the gamedata keeps the originals).
import { sha256 } from "@noble/hashes/sha2.js";

/** a season's window, epoch seconds: active from `begin` while now < `end` */
export interface SeasonWindow {
  id: bigint;
  begin: number;
  end: number;
}

const MAGIC = [0x41, 0x47, 0x44, 0x31]; // "AGD1"
/** a delta never makes the gamedata more than this much bigger (the server's own limit) */
const MAX_GROWTH = 16 * 1024 * 1024;

/**
 * The served gamedata: `original` with the delta's byte runs written over it.
 *   "AGD1" | sha256(original) (32) | served size u32 | run count u32 | runs: (offset u32, length u32, bytes)
 * Throws for a delta of another gamedata or a malformed one.
 */
export function applyGamedataDelta(original: Uint8Array, delta: Uint8Array): Uint8Array {
  if (delta.length < 44 || MAGIC.some((b, i) => delta[i] !== b)) throw new Error("not a gamedata delta");
  const hash = sha256(original);
  if (hash.some((b, i) => delta[4 + i] !== b)) throw new Error("the gamedata delta is for another gamedata");
  const dv = new DataView(delta.buffer, delta.byteOffset, delta.byteLength);
  const size = dv.getUint32(36, true);
  const count = dv.getUint32(40, true);
  if (size < original.length || size > original.length + MAX_GROWTH) throw new Error(`gamedata delta size ${size} out of range`);
  const out = new Uint8Array(size);
  out.set(original);
  let pos = 44;
  for (let i = 0; i < count; i++) {
    if (pos + 8 > delta.length) throw new Error("gamedata delta cut short");
    const off = dv.getUint32(pos, true);
    const len = dv.getUint32(pos + 4, true);
    pos += 8;
    if (off + len > size || pos + len > delta.length) throw new Error("gamedata delta run out of range");
    out.set(delta.subarray(pos, pos + len), off);
    pos += len;
  }
  if (pos !== delta.length) throw new Error("bytes after the gamedata delta's last run");
  return out;
}

// Field indices in the gamedata schema (the server's proto/gamedata.fbs): StaticGamedata.passportSeason, and the
// PassportSeason fields read here.
const F_PASSPORT_SEASON = 14;
const F_ID = 0;
const F_BEGIN = 5;
const F_END = 13;

/** The position of field `index` of the table at `table`, or null when the table does not have it. */
function field(dv: DataView, table: number, index: number): number | null {
  const vtable = table - dv.getInt32(table, true);
  const vsize = dv.getUint16(vtable, true);
  const at = 4 + 2 * index;
  if (at + 2 > vsize) return null;
  const off = dv.getUint16(vtable + at, true);
  return off ? table + off : null;
}

/** Every passholder season's id and window in a gamedata .bin, in its order. */
export function readSeasonWindows(bin: Uint8Array): SeasonWindow[] {
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const root = dv.getUint32(0, true);
  const vec = field(dv, root, F_PASSPORT_SEASON);
  if (vec === null) return [];
  const start = vec + dv.getUint32(vec, true);
  const n = dv.getUint32(start, true);
  const out: SeasonWindow[] = [];
  for (let i = 0; i < n; i++) {
    const at = start + 4 + 4 * i;
    const t = at + dv.getUint32(at, true);
    const id = field(dv, t, F_ID);
    const begin = field(dv, t, F_BEGIN);
    const end = field(dv, t, F_END);
    out.push({
      id: id === null ? 0n : dv.getBigUint64(id, true),
      begin: begin === null ? 0 : dv.getUint32(begin, true),
      end: end === null ? 0 : dv.getUint32(end, true),
    });
  }
  return out;
}

/** The served seasons' windows: from the served gamedata when the server sent a delta, else the content set's own. */
export function servedSeasonWindows(original: Uint8Array, delta: Uint8Array | null): SeasonWindow[] {
  return readSeasonWindows(delta ? applyGamedataDelta(original, delta) : original);
}
