// The graphics level as the game picks it: the server names a level for the device and the highest it allows (its
// metadata answer). Until the player picks a level in the settings, the level follows the server's choice; a level the
// player picked stays, unless it is above what the server allows (then the allowed one). The settings refuse a level
// above the allowed one. The level decides the screen resolution (prefs.ts renderRatio) and the 3D cameras' pipeline
// assets (three/pipeline-assets.ts).
import { readPrefs, writePrefs, type Graphics } from "./prefs";

/** the levels by the server's numbers (0 the highest) */
export const GRAPHICS_LEVELS: readonly Graphics[] = ["high", "medium", "low"];

/** a server's level number as a level (one it does not define: the highest) */
export const levelOf = (n: number): Graphics => GRAPHICS_LEVELS[n] ?? "high";
const rank = (g: Graphics): number => GRAPHICS_LEVELS.indexOf(g);

/** the highest level the server allows this session (the highest until it says) */
let allowed: Graphics = "high";

/** The server's levels for the device: the one it picks (`auto`) and the highest it allows (`max`). */
export function serverGraphics(auto: number, max: number, storage?: Storage): void {
  allowed = levelOf(max);
  const prefs = readPrefs(storage);
  if (prefs.autoGraphics) {
    if (prefs.graphics !== levelOf(auto)) writePrefs({ graphics: levelOf(auto) }, storage);
  } else if (rank(prefs.graphics) < rank(allowed)) writePrefs({ graphics: allowed }, storage);
}

/** The player picks `level` in the settings: false (nothing changes) when it is above the allowed level. */
export function chooseGraphics(level: Graphics, storage?: Storage): boolean {
  if (rank(level) < rank(allowed)) return false;
  writePrefs({ graphics: level, autoGraphics: false }, storage);
  return true;
}

/** the highest level allowed (tests) */
export const allowedGraphics = (): Graphics => allowed;
