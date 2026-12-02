// The engine's built-in meshes (its default resources file, not in any bundle and not in a content set). The Quad and
// the Plane are made here as a decoded mesh is (three.js terms: mirrored on x, wound the other way, v flipped); the
// others (Cube, Sphere, Capsule, Cylinder, …) are read from the app package's default resources when it is imported:
// what is extracted and baked from the content set keeps a reference to the mesh (its file and path id), and each
// answer resolves it against the app package (resolveBuiltinMeshes), so nothing baked depends on the app package.
// Without it such a mesh stays empty (not drawn), as before. A mesh filter naming one draws it like any decoded mesh.
import { decodeMesh, type MeshData } from "../unity/mesh";
import type { SerializedFile } from "../unity/serialized";
import type { PPtr, World } from "./world";

export type BuiltinMeshName = "quad" | "plane" | "cube" | "sphere" | "capsule" | "cylinder";

/** the default resources file the built-in meshes live in */
const BUILTIN_RESOURCES = /unity default resources$/i;
/** the file's name in the app package's player data */
const RESOURCES_FILE = "unity default resources";
/** their object ids there */
const IDS: ReadonlyMap<bigint, BuiltinMeshName> = new Map([
  [10210n, "quad"],
  [10209n, "plane"],
  [10202n, "cube"],
  [10207n, "sphere"],
  [10208n, "capsule"],
  [10206n, "cylinder"],
]);
/** the ones made here (the others are read from the app package) */
const MADE: ReadonlySet<BuiltinMeshName> = new Set(["quad", "plane"]);

/** which built-in mesh a PPtr of file `sf` names, or null */
export function builtinMeshName(sf: SerializedFile, pptr: PPtr): BuiltinMeshName | null {
  const file = pptr.fileId > 0 ? sf.externals[pptr.fileId - 1] : undefined;
  return file !== undefined && BUILTIN_RESOURCES.test(file) ? (IDS.get(BigInt(pptr.pathId)) ?? null) : null;
}

/** a built-in mesh read from the app package: its file in the player data and its path id there (a string: kept in JSON records) */
export interface BuiltinMeshRef {
  file: string;
  pathId: string;
}

export type BuiltinMesh = Pick<MeshData, "positions" | "normals" | "uv" | "uv2" | "colors" | "indices" | "groups">;

/** The built-in Quad (the scenes' glow cards): 1 × 1 in its xy plane, facing -z, uv 0..1 across it. */
function quad(): BuiltinMesh {
  return {
    positions: new Float32Array([0.5, -0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]),
    normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]),
    uv: new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]),
    uv2: undefined,
    colors: undefined,
    indices: new Uint16Array([0, 1, 3, 3, 2, 0]),
    groups: [{ start: 0, count: 6 }],
  };
}

/**
 * The built-in Plane (e.g. a board's fog of war): 10 × 10 in its xz plane, facing up, a grid of 10 × 10 cells (11 × 11
 * vertices, row by row from the far edge), uv 0..1 across it (u along the row, v down the rows).
 */
function plane(): BuiltinMesh {
  const n = 11;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const i = r * n + c;
      positions.set([c - 5, 0, 5 - r], i * 3);
      normals.set([0, 1, 0], i * 3);
      uv.set([c / 10, 1 - r / 10], i * 2);
    }
  const indices = new Uint16Array(10 * 10 * 6);
  let k = 0;
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < 10; c++) {
      const a = r * n + c;
      indices.set([a + 1, a + n + 1, a, a + n + 1, a + n, a], k);
      k += 6;
    }
  return { positions, normals, uv, uv2: undefined, colors: undefined, indices, groups: [{ start: 0, count: indices.length }] };
}

/**
 * A built-in mesh's data: the Quad's and the Plane's made here; another's empty, with the reference its answer
 * resolves against the app package (resolveBuiltinMeshes).
 */
export function builtinMesh(name: BuiltinMeshName): BuiltinMesh & { builtinMesh?: BuiltinMeshRef } {
  if (MADE.has(name)) return name === "quad" ? quad() : plane();
  const pathId = [...IDS].find(([, n]) => n === name)![0];
  return { ...EMPTY(), builtinMesh: { file: RESOURCES_FILE, pathId: String(pathId) } };
}

const EMPTY = (): BuiltinMesh => ({ positions: new Float32Array(0), normals: undefined, uv: undefined, uv2: undefined, colors: undefined, indices: new Uint16Array(0), groups: [] });

const isRef = (v: unknown): v is BuiltinMeshRef => !!v && typeof v === "object" && typeof (v as BuiltinMeshRef).pathId === "string" && typeof (v as BuiltinMeshRef).file === "string";

/** what reads a built-in mesh from the app package (null: not there) */
export type BuiltinMeshes = (ref: BuiltinMeshRef) => Promise<BuiltinMesh | null>;

/** the built-in meshes decoded from each player data world (a handful, asked by many answers: decoded once) */
const decoded = new WeakMap<World, Map<string, Promise<BuiltinMesh | null>>>();

/**
 * A built-in mesh of the app package's player data (its `player:` files read in `world`), decoded as a bundle's mesh is,
 * once per world (the default resources file is not read again for every answer naming the mesh).
 */
export function extractBuiltinMeshAt(world: World, ref: BuiltinMeshRef, bundle: string): Promise<BuiltinMesh | null> {
  let known = decoded.get(world);
  if (!known) decoded.set(world, (known = new Map()));
  const key = `${bundle}:${ref.pathId}`;
  let mesh = known.get(key);
  if (!mesh) {
    mesh = decodeAt(world, ref, bundle);
    // a failed read is not kept: the next answer tries again
    mesh.catch(() => known.delete(key));
    known.set(key, mesh);
  }
  return mesh;
}

function decodeAt(world: World, ref: BuiltinMeshRef, bundle: string): Promise<BuiltinMesh | null> {
  return world.withBundle(bundle, () => {
    const at = world.filesOf(bundle).find((sf) => sf.objects.has(BigInt(ref.pathId)));
    if (!at) return null;
    const d = decodeMesh(world.read(at, BigInt(ref.pathId)), (name) => world.resource(name));
    return { positions: d.positions, normals: d.normals, uv: d.uv, uv2: d.uv2, colors: d.colors, indices: d.indices, groups: d.groups };
  });
}

/**
 * `value` with its geometries that wait for a built-in mesh filled from `meshes` (null: no app package: they stay
 * empty, their reference dropped). The parts that change are copied; `value` is left as it is.
 */
export async function resolveBuiltinMeshes<T>(value: T, meshes: BuiltinMeshes | null): Promise<T> {
  const walk = async (v: unknown, depth: number): Promise<unknown> => {
    if (depth > 8 || !v || typeof v !== "object" || ArrayBuffer.isView(v) || v instanceof Map || v instanceof ArrayBuffer) return v;
    const o = v as Record<string, unknown>;
    if (isRef(o.builtinMesh)) {
      const { builtinMesh: ref, ...rest } = o;
      const mesh = meshes ? await meshes(ref as BuiltinMeshRef).catch(() => null) : null;
      return mesh ? { ...rest, ...mesh } : rest;
    }
    if (Array.isArray(v)) {
      const out = [];
      for (const x of v) out.push(await walk(x, depth + 1));
      return out.some((x, i) => x !== v[i]) ? out : v;
    }
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      out[k] = await walk(x, depth + 1);
      if (out[k] !== x) changed = true;
    }
    return changed ? out : v;
  };
  return (await walk(value, 0)) as T;
}
