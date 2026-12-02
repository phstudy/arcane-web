// A unit's model on the main thread: UnitData (content/unit.ts) as three.js objects with the toon materials, an
// AnimationMixer and the clips by name. A unit that cannot be converted shows as a placeholder capsule, so a screen
// never lacks a model. Everything a unit creates goes away with dispose() (GPU memory is tight on phones).
import * as THREE from "three";
import type { Assets } from "../content/assets";
import type { ControllerData } from "../content/animator";
import type { UnitData, UnitMaterial, UnitRefs, UnitTexture } from "../content/unit";
import { cubeTexture, disposeCameraPasses, setCameraPasses, sharedDefaults, unitTexture, unityAttributes, unityMaterials, UnityEnv, type UnityMaterialInput } from "./unity-material";

import type { ClipFloat } from "../unity/clip-floats";
import type { TouchArea } from "../battle/unit-touch";

export interface Unit {
  object3d: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  clips: Map<string, THREE.AnimationClip>;
  /** the Animator's controller (which clip plays for which trigger), when the unit has one */
  controller?: ControllerData;
  /** its Animator steps on real time (the unscaled update mode): its player takes the real step, not the game's */
  animatorUnscaled?: true;
  /** the other Animators below the first (content/unit.ts): their GameObject's object and controller (clips in `clips`) */
  subAnimators?: { object: THREE.Object3D; controller: ControllerData }[];
  /** why the placeholder shows instead of the model */
  failed?: string;
  /** its sub-object references and hit point (battle effects), when its prefab has them */
  refs?: UnitPartRefs;
  /**
   * the meshes its material property stack sets, as the battle's unit material controller makes it: the skinned meshes
   * drawn with the unit shader, and the meshes of the stack component's preset renderers
   */
  stackIncludes?: (mesh: THREE.Object3D) => boolean;
  /** the floats its clips drive besides placements and switches (a stage applies them): each the value the mixer
   *  last set on its object (`object.userData[key]`), what it drives, and its GameObject's node */
  floats?: UnitFloat[];
  dispose(): void;
}

/** a clip's material swap (THREE.AnimationClip userData.materialSwaps): the material a renderer's slot shows per sample
 *  (the unit's material index; -1: its own) */
export interface ClipMaterialSwap {
  node: number;
  slot: number;
  times: Float32Array;
  values: Float32Array;
}

/**
 * Shows material `material` (a UnitData material index; -1 or one not built for the slot: the renderer's own) in slot
 * `slot` of the renderer on GameObject node `node`.
 */
export function showSlotMaterial(unit: Pick<Unit, "object3d">, node: number, slot: number, material: number): void {
  const holder = unitRenderer(unit, node);
  if (!holder) return;
  const meshes = holder.children.filter((m) => m.userData.slot === slot);
  const shown = meshes.some((m) => m.userData.material === material) ? material : undefined;
  // the first material built for the slot is the renderer's own
  const own = meshes[0]?.userData.material as number | undefined;
  for (const m of meshes) m.visible = m.userData.material === (shown ?? own);
}

export interface UnitFloat {
  object: THREE.Object3D;
  key: string;
  node: number;
  drive: ClipFloat;
}

export interface UnitPartRefs {
  /** the part its references name by `id` (the fallback part for an unknown or empty id) */
  subObject(id: string): THREE.Object3D | null;
  /** where a shot from `from` (scene space) hits the model, into `out` */
  hitPosition(from: THREE.Vector3, out: THREE.Vector3): boolean;
  /** where an ability camera frames the unit (scene space), into `out` */
  abilityCameraPosition(out: THREE.Vector3): boolean;
  /** where a boss cinematic is put on the unit (scene space), into `out` */
  cinematicPosition(out: THREE.Vector3): boolean;
  /** the battle's target reticle on the unit: its scale */
  reticleScale: number;
  /** where the centred target reticle stands (scene space: the hit position plus the reticle's offset), into `out` */
  reticlePosition(out: THREE.Vector3): boolean;
  /** where a tap (or, `longPress`, a hold) on the unit is measured from (scene space), into `out` */
  touchPoint(longPress: boolean, out: THREE.Vector3): boolean;
  /** how a screen point's distance to the touch point is measured (absent: the plain distance) */
  touchArea?: TouchArea;
  /** where the health bar stands (scene space) on a unit whose model root is `root`, into `out`; false: the unit names
   *  no health bar reference */
  healthBarPosition(root: THREE.Object3D, out: THREE.Vector3): boolean;
  /** the node whose position gives the health bar's screen x, null: none */
  healthBarHorizontal: THREE.Object3D | null;
}

const nodeName = (i: number) => `n${i}`;

/** A built unit's node object by its Transform key (UnitNode.key), or undefined when no node has it. */
export function unitNodeByKey(unit: Pick<Unit, "object3d">, key: string): THREE.Object3D | undefined {
  const i = (unit.object3d.userData.nodeKeys as (string | undefined)[] | undefined)?.indexOf(key) ?? -1;
  return i < 0 ? undefined : (unit.object3d.getObjectByName(nodeName(i)) ?? undefined);
}
/** the holder of a renderer's meshes (its toon and outline meshes), by the renderer's GameObject node */
const rendererName = (gameObject: number) => `r${gameObject}`;
/** one sorting order step above every render queue (queues run 0..5000) */
const SORTING_STEP = 10000;

/** the holder of the meshes of the renderer on the unit's GameObject node `gameObject`, if it draws one there */
export function unitRenderer(unit: Pick<Unit, "object3d">, gameObject: number): THREE.Object3D | undefined {
  return unit.object3d.getObjectByName(rendererName(gameObject));
}

/**
 * The GPU textures of the units built from one UnitData (a battle spawns the same unit again and again): made and
 * uploaded once, disposed with the last unit using them.
 */
const textureUsers = new WeakMap<UnitTexture, { texture: THREE.Texture; users: number }>();

function sharedTexture(t: UnitTexture): { texture: THREE.Texture; release(): void } {
  let held = textureUsers.get(t);
  if (!held) {
    held = { texture: unitTexture(t), users: 0 };
    textureUsers.set(t, held);
  }
  held.users++;
  const h = held;
  let released = false;
  return {
    texture: h.texture,
    release() {
      if (released) return;
      released = true;
      if (--h.users === 0) {
        h.texture.dispose();
        textureUsers.delete(t);
      }
    },
  };
}

/** The model of a UnitData lit by the scene's `env` (the placeholder when the data does not convert). */
export function buildUnit(data: UnitData, env: UnityEnv = new UnityEnv()): Unit {
  const owned: { dispose(): void }[] = [];
  try {
    return build(data, env, owned);
  } catch (e) {
    for (const o of owned) o.dispose();
    return placeholderUnit(e instanceof Error ? e.message : String(e));
  }
}

/** A unit's model ("<bundle>/<prefab>", see content/unit.ts) from the asset worker; the placeholder when it does not convert. */
export async function loadUnit(assets: Pick<Assets, "unit">, assetId: string, env?: UnityEnv): Promise<Unit> {
  let data: UnitData;
  try {
    data = await assets.unit(assetId);
  } catch (e) {
    return placeholderUnit(`${assetId}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return buildUnit(data, env);
}

/** A grey capsule of a unit's size, standing on the origin. */
export function placeholderUnit(failed: string): Unit {
  const geometry = new THREE.CapsuleGeometry(0.25, 0.7, 4, 12);
  geometry.translate(0, 0.6, 0);
  const material = new THREE.MeshBasicMaterial({ color: 0x8a8f99 });
  const object3d = new THREE.Group();
  object3d.name = "placeholder";
  object3d.add(new THREE.Mesh(geometry, material));
  return {
    object3d,
    mixer: new THREE.AnimationMixer(object3d),
    clips: new Map(),
    failed,
    dispose() {
      geometry.dispose();
      material.dispose();
      object3d.removeFromParent();
    },
  };
}

/** the original's program texts by shader and variant, shared by every unit (three.js compiles each text once) */
const programs = new Map<string, { vertex: string; fragment: string }>();

function build(data: UnitData, env: UnityEnv, owned: { dispose(): void }[]): Unit {
  const root = new THREE.Group();
  root.name = data.name;
  // each node's Transform key (a stage ties the model's nodes to the same prefab's object tree by them)
  root.userData.nodeKeys = data.nodes.map((n) => n.key);
  const nodes = data.nodes.map((n, i) => {
    const o = new THREE.Bone();
    o.name = nodeName(i);
    o.userData.name = n.name;
    o.position.fromArray(n.position);
    o.quaternion.fromArray(n.quaternion);
    o.scale.fromArray(n.scale);
    o.visible = n.active;
    return o;
  });
  data.nodes.forEach((n, i) => {
    if (n.parent < 0) root.add(nodes[i]!);
    else {
      const parent = nodes[n.parent];
      if (!parent || n.parent === i) throw new Error(`node ${i}: bad parent ${n.parent}`);
      parent.add(nodes[i]!);
    }
  });

  const textures = data.textures.map((t) => {
    if (t.cube) {
      const cube = cubeTexture(t);
      owned.push(cube);
      return cube;
    }
    const held = sharedTexture(t);
    owned.push({ dispose: held.release });
    return held.texture;
  });
  // a material whose built-in shader the app package did not give (no package imported) is null: not drawn
  const inputs = (data.materials as (UnitMaterial | null)[]).map((m): UnityMaterialInput | null => {
    if (!m) return null;
    const shader = data.shaders[m.shader];
    if (!shader) throw new Error(`material ${m.name}: no shader ${m.shader}`);
    return {
      shader,
      keywords: m.keywords,
      floats: m.floats,
      colors: m.colors,
      textures: Object.fromEntries(Object.entries(m.textures).map(([k, t]) => [k, { texture: t.texture >= 0 ? (textures[t.texture] ?? null) : null, st: t.st }])),
      queue: m.queue,
    };
  });
  const defaults = sharedDefaults();
  // the materials clips swap into a renderer's slots: per renderer GameObject node, per slot
  const swapsOf = new Map<number, Map<number, Set<number>>>();
  for (const c of [...data.clips, ...(data.subAnimators ?? []).flatMap((a) => a.clips)])
    for (const t of c.tracks) {
      if (t.property !== "material" || t.slot === undefined) continue;
      let slots = swapsOf.get(t.node);
      if (!slots) swapsOf.set(t.node, (slots = new Map()));
      let set = slots.get(t.slot);
      if (!set) slots.set(t.slot, (set = new Set()));
      for (const v of t.values) if (v >= 0) set.add(v);
    }

  for (const m of data.meshes) {
    const g = m.geometry;
    const geometry = new THREE.BufferGeometry();
    owned.push(geometry);
    geometry.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
    if (g.normals) geometry.setAttribute("normal", new THREE.BufferAttribute(g.normals, 3));
    if (g.uv) geometry.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
    if (g.uv2) geometry.setAttribute("uv2", new THREE.BufferAttribute(g.uv2, 2));
    if (g.tangents) geometry.setAttribute("tangent", new THREE.BufferAttribute(g.tangents, 4));
    if (g.colors) geometry.setAttribute("vcolor", new THREE.BufferAttribute(g.colors, 4));
    geometry.setIndex(new THREE.BufferAttribute(g.indices, 1));
    unityAttributes(geometry);
    const parent = nodes[m.node];
    if (!parent) throw new Error(`mesh ${m.name}: no node ${m.node}`);

    let skeleton: THREE.Skeleton | null = null;
    if (m.skin) {
      if (!g.skinIndices || !g.skinWeights) throw new Error(`mesh ${m.name}: skinned without weights`);
      geometry.setAttribute("skinIndex", new THREE.BufferAttribute(g.skinIndices, 4));
      geometry.setAttribute("skinWeight", new THREE.BufferAttribute(g.skinWeights, 4));
      const bones = m.skin.bones.map((b) => {
        const bone = nodes[b];
        if (!bone) throw new Error(`mesh ${m.name}: no bone node ${b}`);
        return bone;
      });
      const inverses = bones.map((_, i) => new THREE.Matrix4().fromArray(m.skin!.bindPoses, i * 16));
      skeleton = new THREE.Skeleton(bones, inverses);
      owned.push(skeleton);
    }
    const meshes: THREE.Mesh[] = [];
    // a draw per submesh and pass, in the pass's render queue (the pass order within it); a slot whose material a clip
    // swaps also gets the draws of each material swapped in, hidden until a clip shows them (MaterialSwaps)
    g.groups.forEach((grp, i) => {
      const mi = m.materials[Math.min(i, m.materials.length - 1)]!;
      const swapped = [...(swapsOf.get(m.gameObject)?.get(i) ?? [])].filter((s) => s !== mi);
      for (const material of [mi, ...swapped]) {
        if (material === -1) continue; // a submesh drawn with a shader that has no program here
        const input = inputs[material];
        if (input === undefined) throw new Error(`mesh ${m.name}: no material ${material}`);
        if (input === null) continue;
        const own = unityMaterials(input, env, defaults, null, programs, { skinned: !!skeleton });
        if (!own) continue;
        owned.push({ dispose: () => disposeCameraPasses(own) });
        for (const [pi, p] of own.passes.entries()) {
          owned.push(p.material);
          const mesh = skeleton ? new THREE.SkinnedMesh(geometry, p.material) : new THREE.Mesh(geometry, p.material);
          if (mesh instanceof THREE.SkinnedMesh) mesh.bind(skeleton!, new THREE.Matrix4());
          // sprites draw by their sorting order first (the engine sorts by it before the render queue)
          mesh.renderOrder = (m.sortingOrder ?? 0) * SORTING_STEP + p.queue + p.pass / 100;
          mesh.userData.layer = m.layer;
          if (m.lightProbes) mesh.userData.lightProbes = true;
          if (pi === 0) setCameraPasses(mesh, own, m.castShadows);
          mesh.onBeforeRender = (_r, _s, c, geo) => {
            own.bind(mesh, c, geo);
            geo.setDrawRange(grp.start, grp.count);
          };
          mesh.onAfterRender = (_r, _s, _c, geo) => geo.setDrawRange(0, Infinity);
          if (swapped.length) {
            mesh.userData.slot = i;
            mesh.userData.material = material;
            mesh.visible = material === mi;
          }
          meshes.push(mesh);
        }
      }
    });
    // the renderer's meshes under one holder, which its enabled flag (and clips) switch on and off
    const holder = new THREE.Group();
    holder.name = rendererName(m.gameObject);
    holder.visible = m.visible;
    const owner = nodes[m.gameObject];
    if (!owner) throw new Error(`mesh ${m.name}: no node ${m.gameObject}`);
    // a rigid mesh rides on its bone, away from its GameObject: it still shows only while that GameObject is active
    if (owner !== parent) followActive(holder, owner);
    for (const mesh of meshes) {
      mesh.name = m.name;
      mesh.frustumCulled = false; // bounds of the bind pose do not follow the animation
      if (m.local) {
        new THREE.Matrix4().fromArray(m.local).decompose(mesh.position, mesh.quaternion, mesh.scale);
      }
      holder.add(mesh);
    }
    parent.add(holder);
  }

  const clips = new Map<string, THREE.AnimationClip>();
  const floats: UnitFloat[] = [];
  /** a float's slot on its GameObject's node, made once per (node, binding) */
  const floatKey = (t: (typeof data.clips)[number]["tracks"][number]): string | null => {
    const b = t.binding;
    const drive = t.drive;
    if (!b || !drive) return null;
    const key = `f${b.typeID}_${b.customType}_${b.attribute >>> 0}`;
    const object = nodes[t.node]!;
    if (!(key in object.userData)) {
      object.userData[key] = t.values[0] ?? 0;
      floats.push({ object, key, node: t.node, drive });
    }
    return key;
  };
  for (const c of [...data.clips, ...(data.subAnimators ?? []).flatMap((a) => a.clips)]) {
    const tracks = c.tracks.flatMap((t): THREE.KeyframeTrack[] => {
      if (!nodes[t.node]) throw new Error(`clip ${c.name}: no node ${t.node}`);
      // a material swap is posed by its animator (MaterialSwaps), not by the mixer
      if (t.property === "material") return [];
      if (t.property === "float") {
        const key = floatKey(t);
        return key ? [new THREE.NumberKeyframeTrack(`${nodeName(t.node)}.userData.${key}`, c.times, t.values)] : [];
      }
      if (t.property === "active" || t.property === "enabled") {
        // on / off: the GameObject's node, or its renderer's holder (absent: a renderer the unit does not draw)
        const target = t.property === "active" ? nodeName(t.node) : rendererName(t.node);
        if (t.property === "enabled" && !root.getObjectByName(target)) return [];
        return [new THREE.BooleanKeyframeTrack(`${target}.visible`, c.times, Array.from(t.values, (v) => v !== 0))];
      }
      const name = `${nodeName(t.node)}.${t.property}`;
      return [t.property === "quaternion" ? new THREE.QuaternionKeyframeTrack(name, c.times, t.values) : new THREE.VectorKeyframeTrack(name, c.times, t.values)];
    });
    // a clip of no length (a pose) lasts until its last key: three.js samples a zero-length clip at NaN
    const clip = new THREE.AnimationClip(c.name, c.duration > 0 ? c.duration : (c.times[c.times.length - 1] ?? 0), tracks);
    clip.userData.loop = c.loop; // the original's loop time flag: the scene plays looping clips with LoopRepeat, others once
    const swaps: ClipMaterialSwap[] = c.tracks.flatMap((t) => (t.property === "material" && t.slot !== undefined ? [{ node: t.node, slot: t.slot, times: c.times, values: t.values }] : []));
    if (swaps.length) clip.userData.materialSwaps = swaps;
    clips.set(c.name, clip);
  }
  const mixer = new THREE.AnimationMixer(root);
  return {
    object3d: root,
    mixer,
    clips,
    ...(data.controller ? { controller: data.controller } : {}),
    ...(data.animatorUnscaled ? { animatorUnscaled: true as const } : {}),
    ...(data.subAnimators?.length ? { subAnimators: data.subAnimators.map((a) => ({ object: nodes[a.node]!, controller: a.controller })) } : {}),
    ...(data.refs ? { refs: partRefs(data.refs, nodes) } : {}),
    stackIncludes: stackIncludes(new Set((data.stackPresets ?? []).map(rendererName))),
    floats,
    dispose() {
      mixer.stopAllAction();
      for (const clip of clips.values()) mixer.uncacheClip(clip);
      for (const o of owned) o.dispose();
      root.removeFromParent();
    },
  };
}

/** the unit shader's name (its passes' materials are named "<shader>/<pass>") */
const UNIT_SHADER = "Glunies/Unit/";

export function stackIncludes(presetHolders: ReadonlySet<string>): (mesh: THREE.Object3D) => boolean {
  return (o) => {
    const m = (o as THREE.Mesh).material;
    if (!m || Array.isArray(m)) return false;
    if (o instanceof THREE.SkinnedMesh && m.name.startsWith(UNIT_SHADER)) return true;
    for (let p = o.parent; p; p = p.parent) if (presetHolders.has(p.name)) return true;
    return false;
  };
}

const barLocal = new THREE.Vector3();
const barLinear = new THREE.Matrix3();

/**
 * Where a unit's health bar stands (scene space), into `out`: its reference node's position, plus the offset (scene
 * space), plus the local offset turned and scaled as the unit's model `root` is (not moved by it); false when the
 * unit names no reference node.
 */
export function healthBarPoint(bar: UnitRefs["healthBar"], nodes: readonly THREE.Object3D[], root: THREE.Object3D, out: THREE.Vector3): boolean {
  const ref = bar && nodes[bar.node];
  if (!bar || !ref) return false;
  root.updateWorldMatrix(true, false);
  ref.updateWorldMatrix(true, false);
  ref.getWorldPosition(out);
  out.x += bar.offset[0];
  out.y += bar.offset[1];
  out.z += bar.offset[2];
  out.add(barLocal.fromArray(bar.localOffset).applyMatrix3(barLinear.setFromMatrix4(root.matrixWorld)));
  return true;
}

const hitLocal = new THREE.Vector3();
const hitAim = new THREE.Vector3();
const hitBox = new THREE.Box3();
const hitRay = new THREE.Ray();

/**
 * The parts a unit's references name, and its hit point: a shot from a point inside the hit volume hits there; from
 * outside it hits where the line from the point toward the aim point enters the volume, or the aim point when it
 * misses the volume (all in the references' node's space).
 */
function partRefs(r: UnitRefs, nodes: THREE.Object3D[]): UnitPartRefs {
  const fallback = nodes[r.fallback] ?? null;
  const space = nodes[r.node] ?? null;
  return {
    subObject: (id) => (id && id in r.ids ? (nodes[r.ids[id]!] ?? fallback) : fallback),
    abilityCameraPosition(out) {
      if (!space) return false;
      space.updateWorldMatrix(true, false);
      return Boolean(space.localToWorld(out.fromArray(r.abilityCamOffset ?? [0, 0, 0])));
    },
    reticleScale: r.reticleScale ?? 1,
    reticlePosition(out) {
      if (!space) return false;
      space.updateWorldMatrix(true, false);
      const off = r.centerReticleOffset ?? [0, 0, 0];
      return Boolean(space.localToWorld(out.set(r.hitPosition[0] + off[0], r.hitPosition[1] + off[1], r.hitPosition[2] + off[2])));
    },
    touchPoint(longPress, out) {
      if (!space) return false;
      space.updateWorldMatrix(true, false);
      const off = longPress ? (r.longPressOffset ?? [0, 0, 0]) : [0, 0, 0];
      return Boolean(space.localToWorld(out.set(r.hitPosition[0] + off[0]!, r.hitPosition[1] + off[1]!, r.hitPosition[2] + off[2]!)));
    },
    ...(r.touchArea ? { touchArea: r.touchArea } : {}),
    healthBarPosition: (root, out) => healthBarPoint(r.healthBar, nodes, root, out),
    healthBarHorizontal: (r.healthBar && nodes[r.healthBar.horizontal]) ?? null,
    cinematicPosition(out) {
      if (!space) return false;
      space.updateWorldMatrix(true, false);
      return Boolean(space.localToWorld(out.fromArray(r.cinematicOffset ?? [0, 0, 0])));
    },
    hitPosition(from, out) {
      if (!space) return false;
      space.updateWorldMatrix(true, false);
      space.worldToLocal(hitLocal.copy(from));
      const [cx, cy, cz] = r.hitCenter;
      const [ex, ey, ez] = r.hitExtent;
      hitBox.min.set(cx - ex, cy - ey, cz - ez);
      hitBox.max.set(cx + ex, cy + ey, cz + ez);
      hitAim.fromArray(r.hitPosition);
      if (hitBox.containsPoint(hitLocal)) out.copy(hitLocal);
      else {
        hitRay.origin.copy(hitLocal);
        hitRay.direction.subVectors(hitAim, hitLocal).normalize();
        if (!hitRay.intersectBox(hitBox, out)) out.copy(hitAim);
      }
      space.localToWorld(out);
      return true;
    },
  };
}

/**
 * Makes `holder` visible only while its own flag is on and `gameObject` and its parents are: for a mesh drawn away from
 * its GameObject's node. Three.js reads `visible` while it walks the scene each frame, so this follows the clips.
 */
function followActive(holder: THREE.Object3D, gameObject: THREE.Object3D): void {
  let own = holder.visible;
  Object.defineProperty(holder, "visible", {
    get: () => {
      if (!own) return false;
      for (let o: THREE.Object3D | null = gameObject; o; o = o.parent) if (!o.visible) return false;
      return true;
    },
    set: (v: boolean) => void (own = v),
  });
}

