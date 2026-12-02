// The stamp cards as the server serves them, read from the gamedata .bin (rebuilt with the server's delta, as the
// passholder seasons are: served-seasons.ts). The JSON copy of the gamedata cannot be used for them: the game's stamp
// slot keeps a retired first field, so its JSON (written from a schema without it) holds neither a slot's tokens nor
// its reward, and the feature's kill switch is one of the fields the server rewrites (it serves the feature on).
import { applyGamedataDelta } from "./served-seasons";

/** a slot of a stamp card */
export interface StampSlot {
  /** how much of the card's cumulative reward item stamping this slot adds */
  tokens: number;
  /** a special slot's reward: a store item (0: a plain slot) */
  reward: bigint;
}

/** a stamp card (gamedata stampSet) */
export interface StampCard {
  id: bigint;
  name: string;
  slots: StampSlot[];
  /** the full card's chest: a store item */
  chest: bigint;
  /** the item the slots' tokens are counted in (the card's cumulative reward) */
  cumulativeItem: number;
  /** the card ends when its timer runs out (else when it is complete) */
  timed: boolean;
}

/** a stamp type's settings (gamedata stamps.stampConfig) */
export interface StampConfig {
  /** serverproto StampType: 1 silver, 2 gold, 3 bronze */
  type: number;
  /** how many stamps one of this type puts on the card */
  count: number;
  /** its store badge ("<bundle>/<image>") */
  badge: string;
}

export interface ServedStamps {
  /** the feature is switched off */
  killSwitch: boolean;
  /** seconds the info popup waits before it turns to its next page */
  autoSlideS: number;
  configs: StampConfig[];
  cards: StampCard[];
}

// Field indices (the server's proto/gamedata.fbs; the stamp slot as the game has it, its retired field 0 counted)
const F_STAMPS = 44;
const F_STAMP_SET = 45;
const STAMPS = { config: 3, killSwitch: 4, autoSlide: 6 } as const;
const CONFIG = { type: 0, count: 1, badge: 5 } as const;
const SET = { id: 0, name: 1, slots: 3, reward: 4, cumulative: 5, expiry: 10 } as const;
const SLOT = { tokens: 1, reward: 2 } as const;
const SET_REWARD = { store: 2 } as const;
/** SetExpiryType ON_TIMER_EXPIRY */
const ON_TIMER = 1;

class Reader {
  readonly dv: DataView;
  private readonly bin: Uint8Array;
  constructor(bin: Uint8Array) {
    this.bin = bin;
    this.dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  }
  field(table: number, index: number): number | null {
    const vtable = table - this.dv.getInt32(table, true);
    const vsize = this.dv.getUint16(vtable, true);
    const at = 4 + 2 * index;
    if (at + 2 > vsize) return null;
    const off = this.dv.getUint16(vtable + at, true);
    return off ? table + off : null;
  }
  deref(at: number): number {
    return at + this.dv.getUint32(at, true);
  }
  tables(at: number | null): number[] {
    if (at === null) return [];
    const start = this.deref(at);
    const n = this.dv.getUint32(start, true);
    return Array.from({ length: n }, (_, i) => this.deref(start + 4 + 4 * i));
  }
  u8(t: number, i: number): number {
    const p = this.field(t, i);
    return p === null ? 0 : this.dv.getUint8(p);
  }
  u32(t: number, i: number): number {
    const p = this.field(t, i);
    return p === null ? 0 : this.dv.getUint32(p, true);
  }
  u64(t: number, i: number): bigint {
    const p = this.field(t, i);
    return p === null ? 0n : this.dv.getBigUint64(p, true);
  }
  str(t: number, i: number): string {
    const p = this.field(t, i);
    if (p === null) return "";
    const s = this.deref(p);
    return new TextDecoder().decode(this.bin.subarray(s + 4, s + 4 + this.dv.getUint32(s, true)));
  }
}

/** The stamp settings and cards of a gamedata .bin. */
export function readStamps(bin: Uint8Array): ServedStamps {
  const r = new Reader(bin);
  const root = r.dv.getUint32(0, true);
  const st = r.tables(r.field(root, F_STAMPS))[0];
  const cards = r.tables(r.field(root, F_STAMP_SET)).map((t): StampCard => {
    const reward = r.field(t, SET.reward);
    return {
      id: r.u64(t, SET.id),
      name: r.str(t, SET.name),
      slots: r.tables(r.field(t, SET.slots)).map((s) => ({ tokens: r.u32(s, SLOT.tokens), reward: r.u64(s, SLOT.reward) })),
      chest: reward === null ? 0n : r.u64(r.deref(reward), SET_REWARD.store),
      cumulativeItem: Number(r.u64(t, SET.cumulative)),
      timed: r.u8(t, SET.expiry) === ON_TIMER,
    };
  });
  if (st === undefined) return { killSwitch: true, autoSlideS: 0, configs: [], cards };
  return {
    killSwitch: r.u8(st, STAMPS.killSwitch) !== 0,
    autoSlideS: r.u32(st, STAMPS.autoSlide),
    configs: r.tables(r.field(st, STAMPS.config)).map((c) => ({ type: r.u8(c, CONFIG.type), count: r.u32(c, CONFIG.count), badge: r.str(c, CONFIG.badge) })),
    cards,
  };
}

/** The served stamp settings: from the served gamedata when the server sent a delta, else the content set's own. */
export function servedStamps(original: Uint8Array, delta: Uint8Array | null): ServedStamps {
  return readStamps(delta ? applyGamedataDelta(original, delta) : original);
}
