// How a unit's detail model stands on the unit screens' 3D stage, from the components on its prefab's root: where it
// sits under the stage's marker (its details transform offset), on a squad slot and on a pack card, the store camera's
// start and target poses, and the three lights it brings. Values stay in the bundle's own (Unity) space: the stage converts them.
import type { PPtr } from "./world";
import type { World } from "./world";

export type V3 = [number, number, number];

export interface StageLight {
  position: V3;
  /** Euler angles, degrees (applied z, then x, then y) */
  euler: V3;
  color: [number, number, number];
  intensity: number;
  range?: number;
  innerAngle?: number;
  angle?: number;
}

export interface UnitStage {
  /** the model under the marker */
  offset: { position: V3; euler: V3; scale: V3 };
  /** the model under a squad select slot's marker (absent: none) */
  squadOffset?: { position: V3; euler: V3; scale: V3 };
  /** the model on a pack opening card (under its 3D root; absent: none) */
  packOffset?: { position: V3; euler: V3; scale: V3 };
  /** the model under the gear view's marker: only its turn counts (the view resets the model's place, then turns it) */
  gearOffset?: { position: V3; euler: V3; scale: V3 };
  camera: { startPos: V3; startFov: number; targetPos: V3; targetFov: number; targetEuler: V3 };
  /** the gear and sorcerer stone views' camera for this model (its local place, turn and field of view; absent: the
   *  view's own camera stays as its prefab has it) */
  viewCameras?: { gear?: CamSetup; sorcerer?: CamSetup };
  lights: { directional: StageLight; point: StageLight; spot: StageLight } | null;
}

/** a camera's local place, turn (Euler degrees) and field of view, as the model's stage component sets a view's camera */
export interface CamSetup {
  position: V3;
  euler: V3;
  fov: number;
}

const GAME_OBJECT = 1;
const MONO_BEHAVIOUR = 114;
const ASSET_BUNDLE = 142;

type Obj = Record<string, unknown>;
const v3 = (v: unknown, d: V3 = [0, 0, 0]): V3 => {
  const o = v as { x?: number; y?: number; z?: number } | undefined;
  return o ? [o.x ?? d[0], o.y ?? d[1], o.z ?? d[2]] : d;
};
const num = (v: unknown, d = 0) => (typeof v === "number" ? v : d);

function camSetup(v: unknown): CamSetup | undefined {
  const c = (v as Obj | undefined)?.camSetup as Obj | undefined;
  if (!c) return undefined;
  const t = (c.transform ?? {}) as Obj;
  return { position: v3(t.pos), euler: v3(t.rotation), fov: num(c.fov, 60) };
}

function light(l: unknown): StageLight | null {
  if (!l || typeof l !== "object") return null;
  const o = l as Obj;
  const t = (o.transform ?? {}) as Obj;
  const c = (o.color ?? {}) as { r?: number; g?: number; b?: number };
  return {
    position: v3(t.pos),
    euler: v3(t.rotation),
    color: [c.r ?? 1, c.g ?? 1, c.b ?? 1],
    intensity: num(o.intensity, 1),
    ...("range" in o ? { range: num(o.range) } : {}),
    ...("innerSpotAngle" in o ? { innerAngle: num(o.innerSpotAngle) } : {}),
    ...("spotAngle" in o ? { angle: num(o.spotAngle) } : {}),
  };
}

/**
 * The stage values of prefab `name` (e.g. "u_hr_hero") of a unit bundle. A part the prefab lacks keeps the neutral
 * value: no offset, the camera's start and target at the marker's origin with the view's 60° / 50° field of view.
 */
export function extractUnitStage(world: World, bundle: string, name: string): UnitStage {
  const out: UnitStage = {
    offset: { position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] },
    camera: { startPos: [0, 0, 0], startFov: 60, targetPos: [0, 0, 0], targetFov: 50, targetEuler: [0, 0, 0] },
    lights: null,
  };
  for (const sf of world.filesOf(bundle)) {
    for (const o of sf.objects.values()) {
      if (o.classId !== ASSET_BUNDLE) continue;
      for (const [path, info] of world.read(sf, o.pathId).m_Container as [string, { asset: PPtr }][]) {
        if (path.slice(path.lastIndexOf("/") + 1).toLowerCase() !== `${name.toLowerCase()}.prefab`) continue;
        const at = world.resolve(sf, info.asset);
        if (!at || at.sf.objects.get(at.pathId)?.classId !== GAME_OBJECT) continue;
        for (const { component } of world.read(at.sf, at.pathId).m_Component as { component: PPtr }[]) {
          const c = world.resolve(at.sf, component);
          if (!c || c.sf.objects.get(c.pathId)?.classId !== MONO_BEHAVIOUR) continue;
          const mb = world.read(c.sf, c.pathId);
          const script = world.scriptName(c.sf, mb);
          if (script === "UnitDetailsModelTransformOffset") out.offset = { position: v3(mb.Position), euler: v3(mb.Rotation), scale: v3(mb.Scale, [1, 1, 1]) };
          if (script === "SquadSelectModelTransformOffset") out.squadOffset = { position: v3(mb.Position), euler: v3(mb.Rotation), scale: v3(mb.Scale, [1, 1, 1]) };
          if (script === "UnitGearModelTransformOffset") out.gearOffset = { position: v3(mb.Position), euler: v3(mb.Rotation), scale: v3(mb.Scale, [1, 1, 1]) };
          if (script === "PackOpeningModelTransformOffset") out.packOffset = { position: v3(mb.Position), euler: v3(mb.Rotation), scale: v3(mb.Scale, [1, 1, 1]) };
          const p = mb.properties as Obj | undefined;
          if (p && "StoreStartPos" in p) {
            out.camera = {
              startPos: v3(p.StoreStartPos),
              startFov: num(p.StoreStartFov, 60),
              targetPos: v3(p.StoreTargetPos),
              targetFov: num(p.StoreTargetFov, 50),
              targetEuler: v3(p.TargetAngle),
            };
            const gear = camSetup(p.GearViewSetting);
            const sorcerer = camSetup(p.SorcererViewSetting);
            if (gear || sorcerer) out.viewCameras = { ...(gear ? { gear } : {}), ...(sorcerer ? { sorcerer } : {}) };
            const ls = (p.lightSetup ?? {}) as Obj;
            const [d, pt, s] = [light(ls.directionalLight), light(ls.pointLight), light(ls.spotLight)];
            out.lights = d && pt && s ? { directional: d, point: pt, spot: s } : null;
          }
        }
        return out;
      }
    }
  }
  throw new Error(`${bundle}: no prefab "${name}"`);
}
