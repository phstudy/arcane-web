// The player's favourite units: kept in the browser per account (the server knows nothing of them), toggled on the unit
// details, read by the collection's FAVORITES filter and its cards' hearts. A storage that throws (private mode,
// blocked site data) keeps nothing: no favourites.

import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Player } from "../gen/serverproto_pb";

const key = (account: bigint | string) => `arcane.favorites.${String(account)}`;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readFavorites(account: bigint | string, store: Storage | undefined = storage()): Set<number> {
  try {
    const kept = JSON.parse(store?.getItem(key(account)) ?? "[]") as unknown;
    return new Set(Array.isArray(kept) ? kept.filter((x): x is number => typeof x === "number") : []);
  } catch {
    return new Set();
  }
}

/** Adds the unit to the favourites, or takes it off when it is one; the set as it is now. */
export function toggleFavorite(account: bigint | string, unit: number, store: Storage | undefined = storage()): Set<number> {
  const set = readFavorites(account, store);
  if (set.has(unit)) set.delete(unit);
  else set.add(unit);
  try {
    store?.setItem(key(account), JSON.stringify([...set].sort((a, b) => a - b)));
  } catch {
    // not kept
  }
  return set;
}

/** the lockable feature the favourite button waits for, and whether it is open for the player */
export const FAVORITE_FEATURE = featureId("UNIT_FAVORITE");
export const favoritesUnlocked = (p: Pick<Player, "unlockedFeatures" | "disabledFeatures">): boolean => featureUnlocked(p, FAVORITE_FEATURE);

/**
 * The details' favourite button for unit `unit`: whether it is a favourite, or null when the button is hidden. It
 * stands for any player as the view has it, until the details' sections play their intro (a unit's unlock
 * celebration): from then on it shows only while the favourite feature is unlocked.
 */
export function favoriteButton(p: Pick<Player, "id" | "unlockedFeatures" | "disabledFeatures">, unit: number, introduced: boolean, store: Storage | undefined = storage()): boolean | null {
  return !introduced || favoritesUnlocked(p) ? readFavorites(p.id, store).has(unit) : null;
}
