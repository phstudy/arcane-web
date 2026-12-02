// The expedition board's rooms as the player last saw them, per floor, kept in the browser per account (the original
// keeps them on the device per account too): a board shows the rooms opened or completed since then opening. They
// belong to one expedition (its end time names it): a board of another expedition forgets every floor's.
import { ExpRoomVisibility } from "../gen/serverproto_pb";
import type { SeenRooms } from "./expeditions-data";

const KEY = "arcane.expeditionSeenRooms";

interface Kept {
  expedition: string;
  /** by floor: [x, y, visibility] per room */
  floors: Record<string, [number, number, number][]>;
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function readKept(account: bigint | string, store: Storage | undefined): Kept | null {
  try {
    const v = JSON.parse(store?.getItem(`${KEY}.${String(account)}`) ?? "null") as Partial<Kept> | null;
    return v && typeof v.expedition === "string" && v.floors && typeof v.floors === "object" ? { expedition: v.expedition, floors: v.floors } : null;
  } catch {
    return null;
  }
}

const VISIBILITIES = new Set<number>([ExpRoomVisibility.INVISIBILE, ExpRoomVisibility.LOCKED, ExpRoomVisibility.UNLOCKED, ExpRoomVisibility.COMPLETED]);

/** The rooms of `floor` as last seen in expedition `expedition` (none kept, or another expedition's: none seen). */
export function readSeenRooms(account: bigint | string, expedition: string, floor: number, store: Storage | undefined = storage()): SeenRooms {
  const kept = readKept(account, store);
  const rows = kept?.expedition === expedition ? kept.floors[String(floor)] : undefined;
  const out = new Map<string, ExpRoomVisibility>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (Array.isArray(row) && VISIBILITIES.has(row[2])) out.set(`${row[0]},${row[1]}`, row[2] as ExpRoomVisibility);
  }
  return out;
}

/** Keeps the rooms of `floor` as seen now; another expedition's floors are forgotten. */
export function writeSeenRooms(account: bigint | string, expedition: string, floor: number, seen: SeenRooms, store: Storage | undefined = storage()): void {
  const kept = readKept(account, store);
  const floors = kept?.expedition === expedition ? { ...kept.floors } : {};
  floors[String(floor)] = [...seen].map(([key, v]) => {
    const [x = 0, y = 0] = key.split(",").map(Number);
    return [x, y, v];
  });
  try {
    store?.setItem(`${KEY}.${String(account)}`, JSON.stringify({ expedition, floors } satisfies Kept));
  } catch {
    // private windows: nothing kept
  }
}
