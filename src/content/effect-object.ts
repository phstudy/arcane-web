// A battle effect's object (a prefab a sequence's binding spawns, e.g. a projectile or an impact burst) as scene data
// (worker side): its meshes and particle systems in the space of the prefab's root, as a prefab part is built. A view's
// own effect node (kept switched off under the view, which its code copies and switches on, e.g. the squad view's
// bolster effects) is one too, keyed by its Transform: it is built switched on.
import { extractObjectArena, type ArenaData } from "./arena";
import { cinematicOf } from "./cinematic";
import type { PPtr, World } from "./world";

const GAME_OBJECT = 1;
const TRANSFORM = 4;

/**
 * The effect object of a key "<bundle>:<path id>" (a GameObject's, or a view node's Transform's); its bundle must be
 * loaded. Throws when it is not there.
 */
export function extractEffectObject(world: World, key: string): ArenaData {
  const colon = key.lastIndexOf(":");
  const bundle = key.slice(0, colon);
  const pathId = BigInt(key.slice(colon + 1));
  for (const sf of world.filesOf(bundle)) {
    const cls = sf.objects.get(pathId)?.classId;
    if (cls === TRANSFORM) {
      // switched on and put at the copy's parent (the code resets the copy's placement)
      const go = world.resolve(sf, world.read(sf, pathId).m_GameObject as PPtr);
      return extractObjectArena(world, sf, pathId, String(go ? world.read(go.sf, go.pathId).m_Name : key), { particles: true, atOrigin: true });
    }
    if (cls !== GAME_OBJECT) continue;
    const go = world.read(sf, pathId);
    const tr = world.resolve(sf, (go.m_Component as { component: PPtr }[])[0]!.component);
    if (!tr) break;
    const data = extractObjectArena(world, tr.sf, tr.pathId, String(go.m_Name ?? key), { particles: true });
    // an object with virtual cameras (an ability camera's rig) brings them
    const cine = cinematicOf(world, { sf, pathId });
    return cine.rig.cameras.length ? { ...data, cinematic: cine } : data;
  }
  throw new Error(`${key}: no such effect object`);
}

/** the bundle of an effect object's key */
export const effectBundleOf = (key: string): string => key.slice(0, key.lastIndexOf(":"));
