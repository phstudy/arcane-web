// Badge model helpers for tests: a model over a fixed player and gamedata at a fixed time, a storage in memory, and a
// Badge component with its source masks as a prefab carries them.
import { BadgeModel } from "../../src/badges/model";
import { BADGE_SOURCES, type BadgeSourceName } from "../../src/badges/sources";
import type { Gamedata } from "../../src/content/gamedata";
import type { Player } from "../../src/gen/serverproto_pb";
import type { UiComponent } from "../../src/ui/tree";
import { other, sprite } from "./ui-tree";

export class MemoryStorage implements Storage {
  private readonly m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

/** A started model over the player and gamedata, at `now` (epoch seconds, moved by `clock.now`), with `notify()` standing for a player change. */
export async function badgeModel(player: Player, gd: Gamedata, now = 1_000_000, store: Storage = new MemoryStorage()) {
  const listeners = new Set<() => void>();
  const clock = { now };
  const model = new BadgeModel(
    { player: async () => player, gamedata: async (...t) => (await gd.use(...t), gd), onPlayerChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)) },
    () => clock.now,
    store,
  );
  await model.start();
  return { model, clock, store, notify: () => listeners.forEach((fn) => fn()) };
}

/** the masks of a badge counting these sources */
export function masksOf(...names: BadgeSourceName[]): { mask1: number; mask2: number } {
  let mask1 = 0;
  let mask2 = 0;
  for (const n of names) {
    const s = BADGE_SOURCES.find((x) => x.name === n)!;
    if (s.mask === 1) mask1 |= s.bit;
    else mask2 |= s.bit;
  }
  return { mask1: mask1 | 0, mask2 };
}

/** a Badge component counting these sources, with three count sprites (1, 2, 3+) */
export function badgeComponent(...names: BadgeSourceName[]): UiComponent {
  const { mask1, mask2 } = masksOf(...names);
  return other("Badge", {
    numberRefs: { _source: mask1, _source2: mask2 },
    spriteRefs: { "_badgeSprites.0": sprite(901n), "_badgeSprites.1": sprite(902n), "_badgeSprites.2": sprite(903n) },
  });
}
