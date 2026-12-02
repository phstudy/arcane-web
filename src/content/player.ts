// The app package's player data in the asset worker: its own World (its files never resolve the content set's
// references, so what is baked from the set does not depend on whether an app package was imported), each serialized
// file a loose "bundle" named `player:<file>` with its resource files, read with the typetrees of types.json and the
// written layouts (player-types.ts). Its Resources table maps the paths the app loads by name to their objects.
import { PLAYER_BUNDLE, PLAYER_MANAGERS, PLAYER_TYPES } from "./player-import";
import { playerTypeTrees, type TypeTreePool } from "./player-types";
import { extractPrefabAt } from "./prefab";
import type { PerfLog } from "./perf";
import type { PPtr, Resolved } from "./world";
import { World, type LooseFiles } from "./world";
import type { UiTree } from "../ui/tree";
import { parseShader, type UnityShader } from "../unity/shader";
import { CANVAS_KEYWORDS } from "./ui-material";
import type { BuiltinShaderRef } from "./builtin-shaders";

/** A file of the imported player data by its name; a missing one rejects with a NotFoundError DOMException. */
export type ReadPlayerFile = (name: string) => Promise<Blob>;

const RESOURCE_MANAGER = 147;
const GAME_OBJECT = 1;

const notFound = (e: unknown) => e instanceof DOMException && (e.name === "NotFoundError" || e.name === "TypeMismatchError");

async function bytesOf(read: ReadPlayerFile, name: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await (await read(name)).arrayBuffer());
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

/** The player data's World over its imported files (`read`), with its typetree pool. */
export function playerWorld(read: ReadPlayerFile, perf?: PerfLog): World {
  const pool: TypeTreePool = {};
  let poolRead: Promise<void> | undefined;
  return new World(
    async (name): Promise<LooseFiles | null> => {
      if (!name.startsWith(PLAYER_BUNDLE)) return null;
      poolRead ??= (async () => {
        const text = await bytesOf(read, PLAYER_TYPES);
        if (text) Object.assign(pool, JSON.parse(new TextDecoder().decode(text)) as TypeTreePool);
      })();
      await poolRead;
      const file = name.slice(PLAYER_BUNDLE.length);
      const data = await bytesOf(read, file);
      if (!data) return null;
      const resources: LooseFiles["resources"] = [];
      for (const ext of [".resS", ".resource"]) {
        const r = await bytesOf(read, file + ext);
        if (r) resources.push({ name: file + ext, data: r });
      }
      // the settings file references every Resources file: it is read alone (resourceTable)
      return { serialized: { name: file, data }, resources, depPrefix: file === PLAYER_MANAGERS ? null : PLAYER_BUNDLE };
    },
    { perf, typeTrees: playerTypeTrees(pool) },
  );
}

/** an object of the player data: its file's bundle name and path id */
export interface PlayerObject {
  bundle: string;
  pathId: bigint;
}

/** the Resources table's entries: path (lower case, as the app names them) → objects (an asset and its parts) */
function resourceTable(world: World): Map<string, PlayerObject[]> {
  return world.deriveBundle(PLAYER_BUNDLE + PLAYER_MANAGERS, "resources", () => {
    const out = new Map<string, PlayerObject[]>();
    for (const sf of world.filesOf(PLAYER_BUNDLE + PLAYER_MANAGERS))
      for (const o of sf.objects.values()) {
        if (o.classId !== RESOURCE_MANAGER) continue;
        for (const [path, ptr] of world.read(sf, o.pathId).m_Container as [string, PPtr][]) {
          const file = ptr.fileId === 0 ? PLAYER_MANAGERS : sf.externals[ptr.fileId - 1];
          if (file === undefined || ptr.pathId === 0n) continue;
          const list = out.get(path.toLowerCase()) ?? [];
          list.push({ bundle: PLAYER_BUNDLE + file, pathId: ptr.pathId });
          out.set(path.toLowerCase(), list);
        }
      }
    return out;
  }, (m) => m.size * 64);
}

/** The objects the Resources table names `path` (all of them: a path names an asset and its parts). */
export async function playerResource(world: World, path: string): Promise<PlayerObject[]> {
  const named = await world.withBundle(PLAYER_BUNDLE + PLAYER_MANAGERS, () => resourceTable(world).get(path.toLowerCase()) ?? []);
  if (!named.length) throw new Error(`the app package has no resource "${path}"`);
  return named;
}

/** Runs `use` with the objects `path` names, the file holding them loaded with its dependencies. */
export async function withResource<T>(world: World, path: string, use: (objects: Resolved[]) => T | Promise<T>): Promise<T> {
  const named = await playerResource(world, path);
  return world.withBundle(named[0]!.bundle, () => use(named.flatMap((o) => (o.bundle === named[0]!.bundle ? [world.locate(o.bundle, o.pathId)] : []))));
}

/** Where the prefab the Resources table names `path` is: its file and its root GameObject. */
export function playerPrefabRoot(world: World, path: string): Promise<PlayerObject> {
  return withResource(world, path, (objects) => {
    const go = objects.find((at) => at.sf.objects.get(at.pathId)!.classId === GAME_OBJECT);
    if (!go) throw new Error(`the app package's resource "${path}" is not a prefab`);
    return { bundle: world.bundleOf(go.sf), pathId: go.pathId };
  });
}

/** The prefab the Resources table names `path` (e.g. "ui_view_backdropview/backdropview"), as a node tree. */
export function extractPlayerPrefab(world: World, path: string): Promise<UiTree> {
  return withResource(world, path, (objects) => {
    const go = objects.find((at) => at.sf.objects.get(at.pathId)!.classId === GAME_OBJECT);
    if (!go) throw new Error(`the app package's resource "${path}" is not a prefab`);
    return extractPrefabAt(world, world.bundleOf(go.sf), path, go);
  });
}

/** the engine's built-in shaders in the player data */
const BUILTIN_EXTRA = "unity_builtin_extra";
const SHADER = 48;

/** A built-in shader a content material names (builtin-shaders.ts), with the programs for the keywords `allowed` takes; null when the player data has none there. */
export function extractBuiltinShaderAt(world: World, ref: BuiltinShaderRef, allowed: (keyword: string) => boolean): Promise<UnityShader | null> {
  const bundle = PLAYER_BUNDLE + ref.file;
  return world.withBundle(bundle, () => {
    const at = world.filesOf(bundle).find((sf) => sf.objects.get(BigInt(ref.pathId))?.classId === SHADER);
    if (!at) return null;
    const shader = parseShader(world.read(at, BigInt(ref.pathId)), allowed);
    return shader && shader.passes.some((p) => p.variants.length) ? shader : null;
  });
}

/** A built-in shader by its name (e.g. "UI/Default"), with its programs for the canvas's keywords. */
export function extractBuiltinShader(world: World, name: string): Promise<UnityShader> {
  const bundle = PLAYER_BUNDLE + BUILTIN_EXTRA;
  return world.withBundle(bundle, () => {
    for (const sf of world.filesOf(bundle))
      for (const o of sf.objects.values()) {
        if (o.classId !== SHADER) continue;
        const s = world.read(sf, o.pathId);
        if ((s.m_ParsedForm as { m_Name?: string } | undefined)?.m_Name !== name) continue;
        const shader = parseShader(s, (x) => CANVAS_KEYWORDS.includes(x));
        if (!shader) throw new Error(`the app package's built-in shader "${name}" has no GLSL program`);
        return shader;
      }
    throw new Error(`the app package has no built-in shader "${name}"`);
  });
}
