// A prefab a bundle holds without naming it in its container (a view's card widget, which the view references): found
// by its root GameObject's path id, as the prefab extraction keys it ("<bundle>:<path id>", content/prefab.ts). The
// builders that take a prefab by name take such a one as "@<path id>".
import type { PPtr, Resolved, World } from "./world";

const GAME_OBJECT = 1;
const ASSET_BUNDLE = 142;

/** The root GameObject "@<path id>" of a loaded bundle, or null when no file of it holds such a GameObject. */
export function prefabById(world: World, bundle: string, ref: string): Resolved | null {
  if (!/^@-?\d+$/.test(ref)) return null; // a path id is a signed 64-bit number
  const pathId = BigInt(ref.slice(1));
  for (const sf of world.filesOf(bundle)) if (sf.objects.get(pathId)?.classId === GAME_OBJECT) return { sf, pathId };
  return null;
}

/** A loaded bundle's prefab by its container file name (any case) or as "@<path id>": its root GameObject, or null. */
export function findPrefab(world: World, bundle: string, prefab: string): Resolved | null {
  // "@<path id>": a prefab the bundle holds without naming it (one a view references, as its prefab key names it; a
  // prefab of the app package's Resources)
  if (prefab.startsWith("@")) return prefabById(world, bundle, prefab);
  for (const sf of world.filesOf(bundle)) {
    for (const o of sf.objects.values()) {
      if (o.classId !== ASSET_BUNDLE) continue;
      for (const [file, info] of world.read(sf, o.pathId).m_Container as [string, { asset: PPtr }][]) {
        if (file.slice(file.lastIndexOf("/") + 1).toLowerCase() !== `${prefab.toLowerCase()}.prefab`) continue;
        const go = world.resolve(sf, info.asset);
        if (go && go.sf.objects.get(go.pathId)?.classId === GAME_OBJECT) return go;
      }
    }
  }
  return null;
}
