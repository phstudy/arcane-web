// A raid's showcase scene (its definition's showcase environment, an `env_*` scene bundle) as plain data for the main
// thread (worker side), as the raid's summary shows it: the scene with its root objects switched on (the scene shows
// them while the summary does), filmed by the camera that films the screen, its objects' idle motions, and the
// objects the raid's phase switches (each phase group's objects show only while the raid is in that phase).
//
// The camera: the scene script's own camera when it names one (the main camera takes its place and lens), else the
// enabled camera of the shown objects that films the screen (not a render texture), the one drawn last (highest
// depth).
//
// Everything is in three.js terms (mirrored on x, see unity/skeleton.ts).
import { cameraLens, type Lens } from "../unity/lens";
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import { arenaTransferables, CLASS, probeScene, quatOf, type ArenaData, type SceneProbe } from "./arena";
import { objectMotions, type ObjectMotion } from "./object-motions";
import type { PPtr, World } from "./world";

/** the scripts running a raid's showcase scene: a sequential raid's (phase groups) and a non-sequential raid's */
const SHOWCASE_SCRIPTS = ["RaidShowcaseScene", "RaidShowCaseSceneNonSequential"] as const;

export interface RaidShowcaseCamera {
  /** where it stands as placed (three.js space), before its objects' motions move it */
  position: Vec3;
  quaternion: Quat;
  lens: Lens;
  near: number;
  far: number;
  /** the colour it clears to (rgba, gamma) when it clears to a solid colour; null: it clears otherwise (black here) */
  clearColor: [number, number, number, number] | null;
  /** the motions moving it (indices into `motions`, outermost first) */
  motions: number[];
}

/** A drawn part of the scene (one of its arena's meshes, particle systems or models) and what moves or hides it. */
export interface RaidShowcasePart {
  kind: "mesh" | "particles" | "model";
  /** its index in the arena's meshes, particles or models */
  index: number;
  /** the motions moving it (indices into `motions`, outermost first) */
  motions: number[];
  /** the phase-switched objects it lies under (indices into `switched`) */
  switched: number[];
}

export interface RaidShowcaseData {
  arena: ArenaData;
  /** the camera filming the screen; null: the scene has none (it films only into render textures) */
  camera: RaidShowcaseCamera | null;
  motions: ObjectMotion[];
  /** the parts that move or are switched by the phase (the others stand still and always show) */
  parts: RaidShowcasePart[];
  /** the objects the phase groups switch (Transform keys) */
  switched: string[];
  /** the phase groups in order: each group's objects (indices into `switched`) show iff the raid's phase is its phase */
  phases: { phase: number; objects: number[] }[];
  /**
   * A non-sequential raid's enemies as its scene stages them (its enemy assets): the model its Animator plays (index
   * into the arena's models; -1 none), its idle, selection and death effects (indices into `switched`; -1 none) and its
   * defeat volume (the Volume's object; null none). Empty for a sequential raid.
   */
  enemies: ShowcaseEnemy[];
}

export interface ShowcaseEnemy {
  /** the enemy's unit definition id (decimal) */
  definitionId: string;
  model: number;
  idle: number;
  select: number;
  death: number;
  volume: string | null;
}

/** Whether scene bundle `bundle` (loaded) is a raid's showcase scene (it runs a raid showcase script). */
export function isRaidShowcase(world: World, bundle: string): boolean {
  for (const sf of world.filesOf(bundle))
    for (const [pathId, o] of sf.objects) {
      if (o.classId !== CLASS.MonoBehaviour) continue;
      const name = world.scriptName(sf, world.read(sf, pathId));
      if (name && (SHOWCASE_SCRIPTS as readonly string[]).includes(name)) return true;
    }
  return false;
}

/** The showcase scene of `bundle` (loaded with its dependencies). Throws when it has no raid showcase script. */
export function extractRaidShowcase(world: World, bundle: string): RaidShowcaseData {
  // first pass: the scene script and the objects it shows (inactive in the scene until it shows them)
  const first = probeScene(world, bundle);
  const script = SHOWCASE_SCRIPTS.map((s) => first.behaviour(s)).find((b) => b !== null);
  if (!script) throw new Error(`${bundle}: no raid showcase scene`);
  const f = script.obj;
  const keyOf = (p: PPtr | undefined) => (p && p.pathId !== 0n ? first.transformKey(script.sf, p) : null);
  const shown = [f._rootObject as PPtr | undefined, ...((f._rootObjects as PPtr[] | undefined) ?? [])].flatMap((p) => keyOf(p) ?? []);
  // a non-sequential raid's enemy assets: their effects are switched on and off by the enemies' states
  const assets = ((f._enemyAssets as Record<string, unknown>[] | undefined) ?? []).map((a) => ({
    definitionId: String(a.DefinitionId ?? "0"),
    animator: keyOf(a.Animator as PPtr | undefined),
    vfx: (["IdleVfx", "SelectVfx", "DeathVfx"] as const).map((n) => keyOf(a[n] as PPtr | undefined)),
    volume: keyOf(a.Volume as PPtr | undefined),
  }));
  const effects = assets.flatMap((a) => a.vfx.filter((k): k is string => k !== null));

  // switching on an object already on changes nothing: only those the scene holds off are built as switched on (the
  // enemies' effects too: their states show them)
  const probe = probeScene(world, bundle, { activate: new Set([...shown, ...effects].filter((k) => !first.worldOf.has(k))), particles: true, nodes: true });
  const { motions, chainOf } = objectMotions(probe);

  // the phase groups (a sequential raid's)
  const switched: string[] = [];
  const phases = ((f._tierObjects as { PhaseIndex: number; Objects: PPtr[] }[] | undefined) ?? []).map((g) => ({
    phase: Number(g.PhaseIndex),
    objects: g.Objects.flatMap((p) => {
      const key = keyOf(p);
      if (!key) return [];
      if (!switched.includes(key)) switched.push(key);
      return [switched.indexOf(key)];
    }),
  }));
  for (const k of effects) if (!switched.includes(k)) switched.push(k);
  const switchedOver = (key: string): number[] => {
    const out: number[] = [];
    for (let k: string | undefined = key; k; k = probe.parentOf.get(k)) {
      const i = switched.indexOf(k);
      if (i >= 0) out.push(i);
    }
    return out;
  };
  const parts: RaidShowcasePart[] = [];
  const part = (kind: RaidShowcasePart["kind"], index: number, node: string | undefined) => {
    if (!node) return;
    const p = { kind, index, motions: chainOf(node), switched: switchedOver(node) };
    if (p.motions.length || p.switched.length) parts.push(p);
  };
  probe.meshNodes.forEach((n, i) => part("mesh", i, n.batched ? undefined : n.node));
  probe.data.particles.forEach((p, i) => part("particles", i, p.node));
  (probe.data.models ?? []).forEach((m, i) => part("model", i, m.node));

  const models = probe.data.models ?? [];
  const enemies = assets.map((a): ShowcaseEnemy => {
    const [idle, select, death] = a.vfx.map((k) => (k ? switched.indexOf(k) : -1)) as [number, number, number];
    return { definitionId: a.definitionId, model: a.animator ? models.findIndex((m) => m.node === a.animator) : -1, idle, select, death, volume: a.volume };
  });
  return { arena: probe.data, camera: cameraOf(world, bundle, probe, script, chainOf), motions, parts, switched, phases, enemies };
}

/** the camera filming the screen: the script's own, else the shown objects' enabled screen camera drawn last */
function cameraOf(world: World, bundle: string, probe: SceneProbe, script: { sf: SceneProbe["behaviours"][number]["sf"]; obj: Record<string, unknown> }, chainOf: (key: string) => number[]): RaidShowcaseCamera | null {
  const candidates: { obj: Record<string, unknown>; key: string; depth: number }[] = [];
  const own = script.obj._camera as PPtr | undefined;
  const ownAt = own && own.pathId !== 0n ? probe.resolve(script.sf, own) : null;
  const ownKey = ownAt ? probe.transformKey(script.sf, own!) : null;
  if (ownAt && ownKey) candidates.push({ obj: ownAt.obj, key: ownKey, depth: 0 });
  else {
    for (const sf of world.filesOf(bundle))
      for (const [pathId, o] of sf.objects) {
        if (o.classId !== CLASS.Camera) continue;
        const cam = world.read(sf, pathId);
        const target = cam.m_TargetTexture as PPtr | undefined;
        if (cam.m_Enabled === false || cam.m_Enabled === 0 || (target && target.pathId !== 0n)) continue;
        // a camera of a shown object (the built objects are the shown ones)
        const key = probe.transformKey(sf, cam.m_GameObject as PPtr);
        if (key && probe.worldOf.has(key)) candidates.push({ obj: cam, key, depth: Number(cam.m_Depth ?? 0) });
      }
  }
  // the camera drawn last (the highest depth) is the one seen
  const best = candidates.reduce<(typeof candidates)[number] | null>((a, c) => (!a || c.depth > a.depth ? c : a), null);
  const m = best ? probe.worldOf.get(best.key) : undefined;
  if (!best || !m) return null;
  const cam = best.obj;
  const bg = cam.m_BackGroundColor as { r?: number; g?: number; b?: number; a?: number } | undefined;
  return {
    position: mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! }),
    quaternion: mirrorQuaternion(quatOf(m)),
    lens: cameraLens(cam),
    near: Number(cam["near clip plane"] ?? 0.3),
    far: Number(cam["far clip plane"] ?? 1000),
    clearColor: Number(cam.m_ClearFlags ?? 1) === 2 ? [Number(bg?.r ?? 0), Number(bg?.g ?? 0), Number(bg?.b ?? 0), Number(bg?.a ?? 0)] : null,
    motions: chainOf(best.key),
  };
}

/** The buffers of a RaidShowcaseData, each once. */
export function raidShowcaseTransferables(d: RaidShowcaseData): ArrayBuffer[] {
  const out = new Set(arenaTransferables(d.arena));
  for (const m of d.motions) if (m.kind === "swing") out.add(m.frame.buffer as ArrayBuffer);
  return [...out];
}
