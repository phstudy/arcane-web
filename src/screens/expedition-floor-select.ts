// The expedition floor select's rules (the 3D floor select over the floor select view): how many floors stand, which
// are open (unlocked by the club and past their unlock time), the floor the camera starts at, whether a floor unlocked
// since the player last looked (its unlock plays), each floor widget's state, and what the player's browser keeps
// for it (per account: the expedition last shown, the last floor visited in it and the highest unlocked floor shown).
import type { ExpeditionDefinition, ExpeditionStatus } from "../gen/serverproto_pb";

/** whether floor `floor` is open: unlocked by the club and its unlock time passed (`now` in epoch seconds) */
export function isFloorUnlocked(def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, floor: number, now: number): boolean {
  if (!status || floor > status.highestUnlockedFloor) return false;
  return Number(def?.floorUnlockTimes[floor] ?? 0n) <= now;
}

/**
 * The floor a greyed ENTER FLOOR scrolls to: the floor before the first one (below the club's highest unlocked) whose
 * unlock time is still ahead, and the first floor when every one of them is open, as the game counts it.
 */
export function scrollBackFloor(def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, now: number): number {
  if (!status) return 0;
  for (let i = 0; i < status.highestUnlockedFloor; i++) if (now < Number(def?.floorUnlockTimes[i] ?? 0n)) return i - 1;
  return 0;
}

/** the last floor whose unlock time has passed (0 when none has) */
export function highestAvailableFloor(def: ExpeditionDefinition | undefined, now: number): number {
  let out = 0;
  (def?.floorUnlockTimes ?? []).forEach((t, i) => {
    if (Number(t) < now) out = i;
  });
  return out;
}

export interface FloorWidgetState {
  floor: number;
  /** open: no lock, its button enters the floor */
  unlocked: boolean;
  /** the club's progress through it, 0..1 */
  progress: number;
  /** when its unlock time is ahead: that time (epoch seconds), the widget counting down to it */
  unlocksAt: number | null;
}

/** what the browser keeps for the floor select */
export interface FloorSelectKept {
  /** the expedition (its end time) the floor select last showed */
  expedition: string;
  /** the floor the camera was last at */
  lastFloor: number;
  /** the highest unlocked floor whose unlock was already shown */
  shownUnlocked: number;
}

export interface FloorSelectSetup {
  numFloors: number;
  /** the floor the camera starts at */
  initialFloor: number;
  /** the club's highest unlocked floor, kept to the floors whose time has come */
  highestUnlocked: number;
  /**
   * a floor unlocked since the player's unlocks were last shown (kept per account, across expeditions, as the game
   * keeps it): its entrance starts dark and the camera at the floor before; `play`: its unlock plays after the
   * opening (not on the expedition's first visit, where the game shows its first-visit opening and leaves it dark)
   */
  unlock: { floor: number; play: boolean } | null;
  /** the first visit of this expedition */
  firstVisit: boolean;
  widgets: FloorWidgetState[];
  /** what to keep once the opening ends */
  keep: FloorSelectKept;
}

const expeditionKey = (def: ExpeditionDefinition | undefined) => String(def?.endTime ?? 0n);

/** The floor select's setup for a started expedition, from what the browser kept (null: nothing). */
export function floorSelectSetup(def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, kept: FloorSelectKept | null, now: number): FloorSelectSetup {
  const numFloors = status && def ? (def.difficultyLevels[status.difficulty]?.numFloors ?? 0) : 0;
  const available = highestAvailableFloor(def, now);
  const sameExpedition = kept?.expedition === expeditionKey(def);
  const shown = kept?.shownUnlocked ?? 0;
  const clubHighest = status?.highestUnlockedFloor ?? 0;
  const unlock = status && shown < clubHighest && clubHighest <= available ? { floor: clubHighest, play: sameExpedition } : null;
  const initial = sameExpedition ? kept!.lastFloor : 0;
  const highestUnlocked = status ? Math.min(clubHighest, available) : -1;
  // a floor's widget is open while every floor up to it has reached its unlock time
  let timeOpen = true;
  const widgets = Array.from({ length: numFloors }, (_, floor) => {
    const at = Number(def?.floorUnlockTimes[floor] ?? 0n);
    const passed = now >= at;
    timeOpen &&= passed;
    return { floor, unlocked: floor <= highestUnlocked && timeOpen, progress: status?.floorProgress[floor] ?? 0, unlocksAt: passed ? null : at };
  });
  return {
    numFloors,
    initialFloor: initial < numFloors ? initial : 0,
    highestUnlocked,
    unlock,
    firstVisit: !sameExpedition,
    widgets,
    keep: { expedition: expeditionKey(def), lastFloor: sameExpedition ? kept!.lastFloor : 0, shownUnlocked: Math.min(clubHighest, available) },
  };
}

// ---- kept in the browser ------------------------------------------------------------------------------------------------

const KEY = "arcane.expeditionFloorSelect";

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readFloorSelectKept(account: bigint | string, store: Storage | undefined = storage()): FloorSelectKept | null {
  try {
    const v = JSON.parse(store?.getItem(`${KEY}.${String(account)}`) ?? "null") as Partial<FloorSelectKept> | null;
    if (!v || typeof v.expedition !== "string" || typeof v.lastFloor !== "number" || typeof v.shownUnlocked !== "number") return null;
    return { expedition: v.expedition, lastFloor: v.lastFloor, shownUnlocked: v.shownUnlocked };
  } catch {
    return null;
  }
}

export function writeFloorSelectKept(account: bigint | string, kept: FloorSelectKept, store: Storage | undefined = storage()): void {
  try {
    store?.setItem(`${KEY}.${String(account)}`, JSON.stringify(kept));
  } catch {
    // private windows: nothing kept
  }
}

// ---- the difficulty select scene and its outro ----------------------------------------------------------------------

/**
 * Which scene the floor select shows: the difficulty select scene until the club's expedition has started and its
 * entrance's door was seen opening (the outro, once per expedition), the floors after. `outro`: started, the door not
 * yet seen: the scene opens, its door opens, then the floors show.
 */
export function floorSelectScene(def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, outroSeen: string | null): { difficulty: boolean; outro: boolean } {
  const seen = outroSeen === expeditionKey(def);
  const started = status !== undefined;
  return { difficulty: !started || !seen, outro: started && !seen };
}

const OUTRO_KEY = "arcane.expeditionOutroSeen";

/** The expedition (its end time) whose door the player last saw opening, per account (null: none). */
export function readOutroSeen(account: bigint | string, store: Storage | undefined = storage()): string | null {
  try {
    return store?.getItem(`${OUTRO_KEY}.${String(account)}`) ?? null;
  } catch {
    return null;
  }
}

/** Keeps that the player saw this expedition's door opening. */
export function writeOutroSeen(account: bigint | string, def: ExpeditionDefinition | undefined, store: Storage | undefined = storage()): void {
  try {
    store?.setItem(`${OUTRO_KEY}.${String(account)}`, expeditionKey(def));
  } catch {
    // private windows: nothing kept
  }
}

/**
 * Where the difficulty widget stands as a viewport point (x right, y up, 0..1): its anchored position on a canvas of
 * the reference size that matches the screen's height, from the canvas's lower left corner.
 */
export function difficultyWidgetPoint(w: { position: readonly [number, number]; reference: readonly [number, number] }, screenW: number, screenH: number): { x: number; y: number } {
  const k = screenH / (w.reference[1] || 1);
  return { x: (w.position[0] * k) / (screenW || 1), y: w.position[1] / (w.reference[1] || 1) };
}
