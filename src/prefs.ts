// The player's client settings, kept per browser (the settings popup and the battle menu change them): the language,
// sound and music, vibration, the chat preview, the graphics level, the battle's damage numbers and ability cameras, and
// the cinematics already seen of the battles that show theirs only once. A storage that throws (private mode, blocked site data) or
// holds nothing gives the defaults; a setting is read fresh each time, so every screen sees the latest choice.
import { languageFor } from "./content/loc";

export type Graphics = "high" | "medium" | "low";

export interface Prefs {
  /** the Loc language (Loc_<language>.txt) */
  language: string;
  music: boolean;
  sfx: boolean;
  vibration: boolean;
  chatPreview: boolean;
  graphics: Graphics;
  /** the graphics level follows the server's choice for the device (until the player picks one: graphics-quality.ts) */
  autoGraphics: boolean;
  /** the battle's flying damage numbers */
  damageNumbers: boolean;
  /** the battle's ability cameras */
  abilityCameras: boolean;
  /** the cinematics seen, by battle (its definition id): their names, comma separated (battle/cinematic-views.ts) */
  viewedCinematics: Record<string, string>;
  /** the privacy settings' choices (the privacy settings popup): third-party targeted ads, the game's own targeted marketing, usage sharing */
  thirdPartyAds: boolean;
  internalAds: boolean;
  usageSharing: boolean;
}

const KEY = "arcane.prefs";

/** the screen height (pixels) the high level caps the picture at, and the share the lower levels draw at up to it */
const MAX_HEIGHT = 900;
const LOW_FACTOR = 0.8;
/** the lower levels' height on a screen taller than MAX_HEIGHT */
const LOW_TALL_HEIGHT = 720;

/**
 * The height in pixels the game draws at on a screen `native` pixels high at graphics level `level`: the high level
 * caps it at 900 lines, the lower ones draw 0.8 of a screen up to 900 lines high and 720 lines on a taller one.
 */
export function graphicsHeight(level: Graphics, native: number): number {
  if (level === "high") return Math.min(native, MAX_HEIGHT);
  return native <= MAX_HEIGHT ? Math.round(native * LOW_FACTOR) : Math.min(native, LOW_TALL_HEIGHT);
}

const defaults = (): Prefs => ({
  language: languageFor(typeof navigator === "undefined" ? "en" : navigator.language),
  music: true,
  sfx: true,
  vibration: true,
  chatPreview: true,
  graphics: "high",
  autoGraphics: true,
  damageNumbers: true,
  abilityCameras: true,
  viewedCinematics: {},
  thirdPartyAds: true,
  internalAds: true,
  usageSharing: true,
});

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** The settings as kept (defaults for what is not). */
export function readPrefs(store: Storage | undefined = storage()): Prefs {
  const out = defaults();
  try {
    const kept = JSON.parse(store?.getItem(KEY) ?? "{}") as Partial<Record<keyof Prefs, unknown>>;
    if (typeof kept.language === "string" && kept.language) out.language = kept.language;
    for (const k of ["music", "sfx", "vibration", "chatPreview", "autoGraphics", "damageNumbers", "abilityCameras", "thirdPartyAds", "internalAds", "usageSharing"] as const) if (typeof kept[k] === "boolean") out[k] = kept[k];
    if (kept.graphics === "high" || kept.graphics === "medium" || kept.graphics === "low") out.graphics = kept.graphics;
    const seen = kept.viewedCinematics;
    if (seen && typeof seen === "object") for (const [k, v] of Object.entries(seen)) if (typeof v === "string") out.viewedCinematics[k] = v;
  } catch {
    // unreadable: the defaults
  }
  return out;
}

const changeListeners = new Set<(p: Prefs) => void>();

/** Calls `fn` with the settings after each change (e.g. the sound follows the music and sound switches); returns the unsubscribe. */
export function onPrefsChange(fn: (p: Prefs) => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** Keeps a change to the settings; the rest stay as they were. */
export function writePrefs(change: Partial<Prefs>, store: Storage | undefined = storage()): Prefs {
  const next = { ...readPrefs(store), ...change };
  try {
    store?.setItem(KEY, JSON.stringify(next));
  } catch {
    // not kept: this page still uses it
  }
  for (const fn of changeListeners) fn(next);
  return next;
}

/**
 * The pixel ratio a canvas draws at: the display's, scaled so that the page (`cssHeight` CSS pixels high: the screen
 * the game fills) is drawn at the graphics level's height (graphicsHeight).
 */
export function renderRatio(devicePixelRatio: number, prefs: Pick<Prefs, "graphics"> = readPrefs(), cssHeight = globalThis.innerHeight ?? 0): number {
  const dpr = devicePixelRatio || 1;
  const native = Math.round(dpr * cssHeight);
  return native > 0 ? (dpr * graphicsHeight(prefs.graphics, native)) / native : dpr;
}

/** A short vibration for a tap, when the player allows it and the browser can. */
export function buzz(ms = 15, prefs: Pick<Prefs, "vibration"> = readPrefs()): void {
  if (prefs.vibration && typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(ms);
}

/** the settings the game keeps per player (on this browser), by the player's id */
const playerKey = (player: string) => `arcane.player.${player}`;

/** A setting kept for a player (undefined: none kept, or the storage cannot be read). */
export function readPlayerPref(player: string, key: string, store: Storage | undefined = storage()): unknown {
  try {
    return (JSON.parse(store?.getItem(playerKey(player)) ?? "{}") as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

/** Keeps a setting for a player; the player's other settings stay. */
export function writePlayerPref(player: string, key: string, value: unknown, store: Storage | undefined = storage()): void {
  try {
    const kept = JSON.parse(store?.getItem(playerKey(player)) ?? "{}") as Record<string, unknown>;
    kept[key] = value;
    store?.setItem(playerKey(player), JSON.stringify(kept));
  } catch {
    // not kept
  }
}
