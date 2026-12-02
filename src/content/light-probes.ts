// A scene's baked light probes (its LightmapSettings' LightProbes) as plain data: positions, coefficients, the
// tetrahedra and the hull rays (three/light-probes.ts blends them for a renderer). Values in the scene's own (Unity)
// space.
import type { PPtr, World } from "./world";
import type { SerializedFile } from "../unity/serialized";

export interface LightProbeSet {
  /** probe positions, xyz per probe (Unity world space) */
  positions: Float32Array;
  /** 27 coefficients per probe (r, g, b × 9, linear, as the engine keeps them) */
  coefficients: Float32Array;
  /** four probe indices per tetrahedron; an outer cell (a hull triangle) has -1 as its fourth */
  tetrahedra: Int32Array;
  /** per probe, the direction its hull cells sweep outwards (xyz; zero inside the hull) */
  hullRays: Float32Array;
}

type Xyz = { x: number; y: number; z: number };

const field = (o: Record<string, unknown>, name: string, i: number): unknown => o[`${name}[${i}]`] ?? o[`${name}[${String(i).padStart(2, " ")}]`] ?? (o[name] as unknown[] | undefined)?.[i];

/** The probe set a scene's LightmapSettings name (null: none, or an empty set). */
export function readLightProbes(world: World, sf: SerializedFile, lightmapSettings: Record<string, unknown> | undefined): LightProbeSet | null {
  const ref = lightmapSettings?.m_LightProbes as PPtr | undefined;
  if (!ref || ref.pathId === 0n) return null;
  const at = world.resolve(sf, ref);
  if (!at) return null;
  return lightProbesOf(world.read(at.sf, at.pathId));
}

/** A LightProbes object's data as the set (null: no probes). */
export function lightProbesOf(o: Record<string, unknown>): LightProbeSet | null {
  const data = o.m_Data as { m_Positions?: Xyz[]; m_Tetrahedralization?: { m_Tetrahedra?: Record<string, unknown>[]; m_HullRays?: Xyz[] } } | undefined;
  const pos = data?.m_Positions ?? [];
  if (!pos.length) return null;
  const coeffs = (o.m_BakedCoefficients as Record<string, unknown>[] | undefined) ?? [];
  const tets = data?.m_Tetrahedralization?.m_Tetrahedra ?? [];
  const rays = data?.m_Tetrahedralization?.m_HullRays ?? [];
  const set: LightProbeSet = {
    positions: new Float32Array(pos.length * 3),
    coefficients: new Float32Array(pos.length * 27),
    tetrahedra: new Int32Array(tets.length * 4),
    hullRays: new Float32Array(pos.length * 3),
  };
  pos.forEach((p, i) => set.positions.set([p.x, p.y, p.z], i * 3));
  coeffs.forEach((c, i) => {
    for (let k = 0; k < 27; k++) set.coefficients[i * 27 + k] = Number(field(c, "sh", k) ?? 0);
  });
  tets.forEach((t, i) => {
    for (let k = 0; k < 4; k++) set.tetrahedra[i * 4 + k] = Number(field(t, "indices", k) ?? -1);
  });
  rays.forEach((r, i) => set.hullRays.set([r.x, r.y, r.z], i * 3));
  return set;
}
