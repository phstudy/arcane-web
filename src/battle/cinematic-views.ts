// A battle that shows its cinematics only once (its bootstrap's view-once flag) remembers which it has shown, per
// battle definition: the names of the cinematics' objects, comma separated, kept with the client's settings. An
// encounter's entry or exit cinematic does not play again once seen; a cinematic is marked seen as it finishes.
import { readPrefs, writePrefs } from "../prefs";

/** a cinematic object's name as kept: without the "(Clone)" an instance's name carries */
const sanitize = (name: string) => name.replace("(Clone)", "");

/** whether `asset` ("bundle/prefab": its prefab's name counts) was seen in battle `battleId` */
export function cinematicViewed(battleId: string, asset: string, store?: Storage): boolean {
  const name = asset.split("/").at(-1) ?? asset;
  const list = readPrefs(store).viewedCinematics[battleId];
  return !!list && list.split(",").includes(name);
}

/** marks the cinematic object `name` seen in battle `battleId` */
export function setCinematicViewed(battleId: string, name: string, store?: Storage): void {
  const n = sanitize(name);
  const seen = readPrefs(store).viewedCinematics;
  const list = seen[battleId];
  if (list && list.split(",").includes(n)) return;
  writePrefs({ viewedCinematics: { ...seen, [battleId]: list ? `${list},${n}` : n } }, store);
}
