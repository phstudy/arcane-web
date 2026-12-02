// What the player received and has not looked at yet, kept in the browser per account (a storage that throws keeps
// nothing): units with a new skin (the skins button's red dot), new emotes and new talismans (the collection's EMOTES
// and TALISMANS red dots). A change that brings a skin item while its skin was not owned marks the skin's unit; one
// that brings an emote or a talisman the player did not hold marks that item. Looking at it (the skin preview, the
// emotes tab, the talismans tab) clears its mark.
import type { Gamedata, Row } from "../content/gamedata";
import type { InventoryItem, Player } from "../gen/serverproto_pb";

export type NewKind = "skins" | "emotes" | "pins";

const KEYS: Record<NewKind, string> = { skins: "arcane.newSkins", emotes: "arcane.newEmotes", pins: "arcane.newPins" };
const key = (kind: NewKind, account: string) => `${KEYS[kind]}.${account}`;

/** the item types the talismans tab shows */
export const PIN_TYPES: readonly string[] = ["ACHIEVEMENT_PIN", "LIMITED_PIN", "SEASONAL_PASSPORT_PIN"];

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readNew(kind: NewKind, account: string, store: Storage | undefined = storage()): Set<number> {
  try {
    const kept = JSON.parse(store?.getItem(key(kind, account)) ?? "[]") as unknown;
    return new Set(Array.isArray(kept) ? kept.filter((x): x is number => typeof x === "number") : []);
  } catch {
    return new Set();
  }
}

function write(kind: NewKind, account: string, set: ReadonlySet<number>, store: Storage | undefined): void {
  try {
    store?.setItem(key(kind, account), JSON.stringify([...set].sort((a, b) => a - b)));
  } catch {
    // not kept
  }
}

/** The player's counts of a change's items before it applies (taken at once: a later change does not move them). */
export function countsBefore(player: Player, items: readonly InventoryItem[]): ReadonlyMap<bigint, number> {
  const out = new Map<bigint, number>();
  for (const it of items) out.set(it.id, player.itemInventory.filter((i) => i.id === it.id).reduce((n, i) => n + Number(i.count), 0));
  return out;
}

/** What a change brought that is new: the units of skins not owned before it, emotes and talismans not held before. */
export function newItemsOf(items: readonly InventoryItem[], before: ReadonlyMap<bigint, number>, gd: Gamedata): Record<NewKind, number[]> {
  const skins = new Map<number, { unit: number; required: number }>();
  for (const u of gd.table("unit")) for (const s of (u.skins as Row[] | undefined) ?? []) skins.set(Number(s.skinItemId), { unit: Number(u.id), required: Math.max(1, Number(s.skinItemRequiredCount ?? 1)) });
  const defs = gd.byId("inventoryItem");
  const out: Record<NewKind, number[]> = { skins: [], emotes: [], pins: [] };
  for (const item of items) {
    const had = before.get(item.id) ?? 0;
    if (Number(item.count) <= 0) continue;
    const skin = skins.get(Number(item.id));
    if (skin) {
      if (had < skin.required) out.skins.push(skin.unit);
      continue;
    }
    const type = String(defs.get(Number(item.id))?.type ?? "");
    if (had > 0) continue;
    if (type === "EMOTE") out.emotes.push(Number(item.id));
    else if (PIN_TYPES.includes(type)) out.pins.push(Number(item.id));
  }
  return out;
}

/** Marks what a change brought as new. */
export function noteNew(account: string, found: Partial<Record<NewKind, readonly number[]>>, store: Storage | undefined = storage()): void {
  for (const kind of Object.keys(found) as NewKind[]) {
    const ids = found[kind] ?? [];
    if (!ids.length) continue;
    const set = readNew(kind, account, store);
    for (const id of ids) set.add(id);
    write(kind, account, set, store);
  }
}

/** These were looked at: their marks go. */
export function sawNew(kind: NewKind, account: string, ids: Iterable<number>, store: Storage | undefined = storage()): void {
  const set = readNew(kind, account, store);
  let changed = false;
  for (const id of ids) changed = set.delete(id) || changed;
  if (changed) write(kind, account, set, store);
}
