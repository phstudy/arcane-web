// A unit's model as plain data for the main thread (worker side): the prefab's node tree with its Animator's bones,
// the meshes it draws (skinned, rigid on a bone, or static), their toon materials and textures, and the Animator's
// clips resampled per bone. Every array is a typed array, handed over as a transfer (not copied).
//
// Which prefab: the one the game data names, by its asset id "<bundle>/<prefab>". A skin is a prefab of its own (its
// own bundle), so the model of a unit wearing one is that prefab: detailPrefab / battlePrefab pick the id. Nothing
// picks meshes inside a prefab: inactive GameObjects and disabled renderers are hidden, and the clips scale the bones of
// costume and prop meshes to (almost) zero or switch their GameObjects and renderers off while they are not in use,
// so every mesh of the prefab is built and the animation decides what is seen.
import type { ModelPixels } from "./bake/image";
import { resampleClip, type ClipData } from "../unity/anim";
import { clipFloat } from "../unity/clip-floats";
import { readAnimatorClips, type ControllerData } from "./animator";
import { decodeMesh, type MeshData } from "../unity/mesh";
import { spriteUvs, type SpriteUvTransform } from "../unity/sprite";
import { boneIndex, mirrorPosition, mirrorQuaternion, plainScale, skeletonFromAvatar, type Quat, type Vec3 } from "../unity/skeleton";
import type { SerializedFile } from "../unity/serialized";
import type { UnityShader } from "../unity/shader";
import { cubemapImages, ownImage, textureImage } from "../unity/texture";
import { ShaderTable, type UnityMaterialData } from "./shader-table";
import type { PPtr, Resolved, World } from "./world";
import { FALLBACK_UNIT } from "./plain";
import { prefabById } from "./prefab-id";

export interface UnitNode {
  name: string;
  parent: number;
  position: Vec3;
  quaternion: Quat;
  scale: Vec3;
  /** the GameObject is active (a hidden node hides its subtree) */
  active: boolean;
  /** its Transform's key ("file:path id"), as a scene or rig built from the same prefab names it (absent: a bone the
   *  avatar adds) */
  key?: string;
}

/** a material as its shader's own program reads it (three/unity-material.ts): shader and texture indices into UnitData */
export type UnitMaterial = { name: string } & UnityMaterialData;

/** a texture of a model or scene: RGBA (top row first) when made from its bundle, a bitmap when read baked */
export type UnitTexture = { name: string; width: number; height: number; /** a cube map: its six faces (+x, -x, +y, -y, +z, -z), as GPU data one each, as RGBA stacked (each top row first) */ cube?: boolean } & ModelPixels;

export interface UnitMesh {
  name: string;
  /** the node the mesh hangs on (a rigid mesh: its bone) */
  node: number;
  /** the node of the renderer's GameObject: the mesh shows while it and its parents are active */
  gameObject: number;
  geometry: Omit<MeshData, "bindPoses" | "boneHashes" | "rootBoneHash">;
  /** material per submesh (the last one repeats); -1: a submesh with another shader, not drawn */
  materials: number[];
  /** the renderer is enabled */
  visible: boolean;
  /** its GameObject's layer (lights light the layers of their culling mask) */
  layer: number;
  /** the renderer's shadow casting: 0 off, 1 on, 2 two sided, 3 shadows only */
  castShadows: number;
  /** the renderer blends the light probes (absent: it takes the scene's ambient) */
  lightProbes?: true;
  /** skinned: the bone nodes by slot and their inverse bind matrices (column-major) */
  skin?: { bones: number[]; bindPoses: Float32Array };
  /** rigid on its node, through this local matrix (column-major): a mesh with bind poses but no bone weights */
  local?: Float32Array;
  /** a sprite's order in its sorting layer: sprites draw in this order, whatever their depth */
  sortingOrder?: number;
}

export interface UnitData {
  /** the prefab's name */
  name: string;
  nodes: UnitNode[];
  meshes: UnitMesh[];
  materials: UnitMaterial[];
  /** the materials' shaders with their programs for the materials' keyword sets */
  shaders: UnityShader[];
  textures: UnitTexture[];
  clips: ClipData[];
  /** the Animator's controller: which clip plays for which trigger (battle units); absent without an Animator */
  controller?: ControllerData;
  /** the Animator steps on real time (its unscaled update mode), whatever the game's time scale */
  animatorUnscaled?: true;
  /**
   * the other Animators below the first (each with a controller): their GameObject's node, their controller and its
   * clips (bound to the transforms below that node). Such an Animator plays while its GameObject is active, from its
   * default state each time it becomes active (e.g. a model's broken pieces, switched on by the first one's clip).
   */
  subAnimators?: { node: number; clips: ClipData[]; controller: ControllerData }[];
  /** what was left out, and why (renderers with other shaders, missing meshes) */
  skipped: string[];
  /** its sub-object references and hit volume, when the prefab has them (battle effects find parts and hit points) */
  refs?: UnitRefs;
  /** the GameObject nodes of the renderers its material property stack names besides the unit shader's (its preset
   *  renderers), when the prefab has such a stack */
  stackPresets?: number[];
}

/**
 * A unit's sub-object references (ids naming parts of the model, e.g. its body or a hand, and the part an unknown id
 * gives) and its hit volume: a box (centre, half size) in the space of the references' node, and the point inside it a
 * shot aims at. Positions in three.js space (mirrored x).
 */
export interface UnitRefs {
  /** the node holding the references (the box's space) */
  node: number;
  /** the node an unknown or empty id gives: the default reference, else the references' own node */
  fallback: number;
  /** node by id */
  ids: Record<string, number>;
  hitPosition: Vec3;
  hitCenter: Vec3;
  hitExtent: Vec3;
  /** where an ability camera frames the unit, in the references' node's space (absent in data made before it) */
  abilityCamOffset?: Vec3;
  /** where a boss cinematic is put on the unit, in the references' node's space (absent in data made before it) */
  cinematicOffset?: Vec3;
  /** the battle's target reticle on the unit: its scale, and the centred reticle's offset from the hit position (absent
   *  in data made before them) */
  reticleScale?: number;
  centerReticleOffset?: Vec3;
  /** a hold's touch point rises this far above the hit position (absent in data made before it) */
  longPressOffset?: Vec3;
  /** how a screen point's distance to the touch point is measured: type 0 plain, 1 a point, 2 a capsule's two ends;
   *  `center` / `end` are scene offsets from the touch point, the distance is divided by `scale` (absent in data made
   *  before it) */
  touchArea?: { type: number; center: Vec3; end: Vec3; scale: number };
  /** where the unit's health bar stands: its reference node's position plus `offset` (scene space) plus `localOffset`
   *  turned and scaled as the unit is; `horizontal` (-1: none) gives the bar's screen x instead; without a reference
   *  the node is `fallback` (absent in data made before it) */
  healthBar?: { node: number; horizontal: number; offset: Vec3; localOffset: Vec3 };
}


const MATERIAL_STACK = "MaterialPropertyStack";
const SUB_OBJECT_REFS = new Set(["UnitSubObjectRefComponent", "SubObjectRefComponent"]);
const CLASS = { MonoBehaviour: 114, GameObject: 1, Transform: 4, RectTransform: 224, MeshRenderer: 23, Texture2D: 28, Cubemap: 89, MeshFilter: 33, Animator: 95, SkinnedMeshRenderer: 137, AssetBundle: 142, SpriteRenderer: 212 } as const;
/** the 2D animation package's component deforming a sprite by bones */
const SPRITE_SKIN = "SpriteSkin";

interface At extends Resolved {
  obj: Record<string, unknown>;
}

/**
 * The unit prefab `assetId` ("<bundle>/<prefab>", empty: the fallback model) as UnitData; its bundle must be loaded.
 * "<bundle>/<prefab>#<path>" builds the object at `path` (child names from the prefab's root) of a prefab with what is
 * under it, in its parent's space: an animated model inside a view (e.g. a view's 3D hands under its world space).
 * Throws when the bundle has no such prefab or object, or it has nothing to draw.
 */
export function extractUnit(world: World, assetId: string): UnitData {
  return new UnitBuilder(world).build(findPrefab(world, assetId || FALLBACK_UNIT));
}

/**
 * The animated model whose Animator sits on GameObject `pathId` of file `sf` (an object of a loaded scene or prefab:
 * its node tree from that object down), as UnitData; the object's own local placement is its root node's. Throws when
 * it has nothing to draw.
 */
export function extractUnitAt(world: World, sf: SerializedFile, pathId: bigint): UnitData {
  return new UnitBuilder(world).build({ sf, pathId, obj: world.read(sf, pathId) });
}

/** The buffers of a UnitData, each once (clips share their times). */
export function unitTransferables(d: UnitData): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (a: ArrayBufferView | undefined) => a && out.add(a.buffer as ArrayBuffer);
  for (const m of d.meshes) {
    const g = m.geometry;
    for (const a of [g.positions, g.normals, g.tangents, g.uv, g.colors, g.skinIndices, g.skinWeights, g.indices, m.skin?.bindPoses, m.local]) add(a);
  }
  for (const t of d.textures) {
    add(t.rgba);
    for (const g of t.gpu ?? []) for (const l of g.levels) add(l);
  }
  for (const c of [...d.clips, ...(d.subAnimators ?? []).flatMap((a) => a.clips)]) {
    add(c.times);
    for (const t of c.tracks) add(t.values);
  }
  return [...out];
}

function findPrefab(world: World, id: string): At {
  const hash = id.indexOf("#");
  const assetId = hash < 0 ? id : id.slice(0, hash);
  const root = findPrefabRoot(world, assetId);
  if (hash < 0) return root;
  let go = root;
  for (const step of id.slice(hash + 1).split("/")) {
    const tr = world.resolve(go.sf, (go.obj.m_Component as { component: PPtr }[])[0]!.component);
    const children = tr ? (world.read(tr.sf, tr.pathId).m_Children as PPtr[]) : [];
    let next: At | null = null;
    for (const c of children) {
      const ct = world.resolve(tr!.sf, c);
      const cg = ct && world.resolve(ct.sf, world.read(ct.sf, ct.pathId).m_GameObject as PPtr);
      const obj = cg && world.read(cg.sf, cg.pathId);
      if (cg && obj && obj.m_Name === step) {
        next = { ...cg, obj };
        break;
      }
    }
    if (!next) throw new Error(`${id}: no "${step}"`);
    go = next;
  }
  return go;
}

function findPrefabRoot(world: World, assetId: string): At {
  const slash = assetId.indexOf("/");
  if (slash < 0) throw new Error(`${assetId}: not an asset id "<bundle>/<prefab>"`);
  const bundle = assetId.slice(0, slash);
  const byId = prefabById(world, bundle, assetId.slice(slash + 1));
  if (byId) return { ...byId, obj: world.read(byId.sf, byId.pathId) };
  const suffix = `/${assetId.slice(slash + 1).toLowerCase()}.prefab`;
  for (const sf of world.filesOf(bundle)) {
    for (const o of sf.objects.values()) {
      if (o.classId !== CLASS.AssetBundle) continue;
      for (const [path, info] of world.read(sf, o.pathId).m_Container as [string, { asset: PPtr }][]) {
        if (!`/${path.toLowerCase()}`.endsWith(suffix)) continue;
        const at = world.resolve(sf, info.asset);
        if (at && at.sf.objects.get(at.pathId)?.classId === CLASS.GameObject) return { ...at, obj: world.read(at.sf, at.pathId) };
      }
    }
  }
  throw new Error(`${assetId}: no such prefab in ${bundle}`);
}

interface Renderer {
  /** the renderer's GameObject */
  node: number;
  go: At;
  comp: At;
}

class UnitBuilder {
  private readonly nodes: UnitNode[] = [];
  /** node of a Transform, by file + path id */
  private readonly nodeOfTransform = new Map<string, number>();
  private readonly renderers: Renderer[] = [];
  /** the sprite skins (their bones) by the node of their GameObject */
  private readonly spriteSkins = new Map<number, At>();
  private animator: { node: number; at: At } | undefined;
  /** the Animators with a controller met after the first */
  private readonly subAnimatorsAt: { node: number; at: At }[] = [];
  /** the first sub-object reference component met, with its node */
  private refsAt: { node: number; at: At } | undefined;
  /** the material property stack component met first */
  private stackAt: At | undefined;
  private readonly materials: UnitMaterial[] = [];
  private readonly materialIndex = new Map<string, number | null>();
  /** shader name by material key, for the skipped list */
  private readonly shaderOf = new Map<string, string>();
  private readonly textures: UnitTexture[] = [];
  private readonly textureIndex = new Map<string, number>();
  private readonly skipped: string[] = [];
  private nodeOfHash = new Map<number, number>();
  /** the GameObjects below the Animator by path hash (on / off curves) */
  private gameObjectOfHash = new Map<number, number>();

  private readonly shaderTable: ShaderTable;

  constructor(private readonly world: World) {
    this.shaderTable = new ShaderTable(world);
  }

  build(root: At): UnitData {
    this.walk(root, -1);
    if (this.animator) this.rig(this.animator);
    const meshes = this.renderers.flatMap((r) => this.mesh(r) ?? []);
    if (!meshes.length) throw new Error(`${String(root.obj.m_Name)}: nothing to draw${this.skipped.length ? ` (${this.skipped.join("; ")})` : ""}`);
    const anim = this.animator ? this.clips(this.animator.at) : { clips: [], controller: undefined };
    const subAnimators = this.subAnimatorsAt.flatMap(({ node, at }) => {
      this.bindBelow(node);
      const sub = this.clips(at);
      return sub.controller ? [{ node, clips: sub.clips, controller: sub.controller }] : [];
    });
    return {
      name: String(root.obj.m_Name),
      nodes: this.nodes,
      meshes,
      materials: this.materials,
      shaders: this.shaderTable.shaders,
      textures: this.textures,
      clips: anim.clips,
      ...(anim.controller ? { controller: anim.controller } : {}),
      // update modes: 0 normal, 1 with the physics, 2 unscaled time
      ...(this.animator && Number(this.animator.at.obj.m_UpdateMode ?? 0) === 2 ? { animatorUnscaled: true as const } : {}),
      ...(subAnimators.length ? { subAnimators } : {}),
      skipped: this.skipped,
      ...(this.refsAt ? { refs: this.refs(this.refsAt) } : {}),
      ...(this.stackAt ? { stackPresets: this.stackPresets(this.stackAt) } : {}),
    };
  }

  /** the GameObject nodes of a material property stack's preset renderers */
  private stackPresets(at: At): number[] {
    return ((at.obj._presetRenderers as PPtr[] | undefined) ?? []).flatMap((pptr) => {
      const r = this.at(at.sf, pptr);
      const go = r && this.at(r.sf, r.obj.m_GameObject as PPtr);
      const first = go && (go.obj.m_Component as { component: PPtr }[] | undefined)?.[0]?.component;
      const tr = go && first ? this.world.resolve(go.sf, first) : null;
      const node = tr ? this.nodeOfTransform.get(this.key(tr)) : undefined;
      return node === undefined ? [] : [node];
    });
  }

  /** the sub-object references' nodes (a GameObject's node by its Transform) and the hit volume */
  private refs({ node, at }: { node: number; at: At }): UnitRefs {
    const o = at.obj as { _defaultReference?: PPtr; _references?: { Id: string; Object: PPtr }[]; _hitPosition?: Vec3Like; _hitVolume?: { m_Center: Vec3Like; m_Extent: Vec3Like }; _abilityCamOffset?: Vec3Like; _cinematicOffset?: Vec3Like; _reticleScale?: number; _centerReticleOffset?: Vec3Like; _longPressOffset?: Vec3Like; _touchArea?: { Center?: Vec3Like; Type?: number; Scale?: number; End?: Vec3Like }; _healthBar?: { Reference?: PPtr; HorizontalReference?: PPtr; Offset?: Vec3Like; LocalOffset?: Vec3Like } };
    const nodeOfGo = (pptr: PPtr | undefined): number => {
      const go = pptr && pptr.pathId !== 0n ? this.at(at.sf, pptr) : null;
      const first = go && (go.obj.m_Component as { component: PPtr }[] | undefined)?.[0]?.component;
      const tr = go && first ? this.world.resolve(go.sf, first) : null;
      return tr ? (this.nodeOfTransform.get(this.key(tr)) ?? -1) : -1;
    };
    const ids: Record<string, number> = {};
    for (const r of o._references ?? []) {
      const n = nodeOfGo(r.Object);
      if (n >= 0 && !(r.Id in ids)) ids[r.Id] = n;
    }
    const zero = { x: 0, y: 0, z: 0 };
    const extent = o._hitVolume?.m_Extent ?? zero;
    // the default reference, else the references' own node (as the game reads it: never none)
    const byDefault = nodeOfGo(o._defaultReference);
    const fallback = byDefault >= 0 ? byDefault : node;
    const barRef = nodeOfGo(o._healthBar?.Reference);
    return {
      node,
      fallback,
      ids,
      hitPosition: mirrorPosition(o._hitPosition ?? zero),
      abilityCamOffset: mirrorPosition(o._abilityCamOffset ?? zero),
      cinematicOffset: mirrorPosition(o._cinematicOffset ?? zero),
      reticleScale: typeof o._reticleScale === "number" ? o._reticleScale : 1,
      centerReticleOffset: mirrorPosition(o._centerReticleOffset ?? zero),
      longPressOffset: mirrorPosition(o._longPressOffset ?? zero),
      healthBar: { node: barRef >= 0 ? barRef : fallback, horizontal: nodeOfGo(o._healthBar?.HorizontalReference), offset: mirrorPosition(o._healthBar?.Offset ?? zero), localOffset: mirrorPosition(o._healthBar?.LocalOffset ?? zero) },
      touchArea: { type: Number(o._touchArea?.Type ?? 0), center: mirrorPosition(o._touchArea?.Center ?? zero), end: mirrorPosition(o._touchArea?.End ?? zero), scale: typeof o._touchArea?.Scale === "number" ? o._touchArea.Scale : 1 },
      hitCenter: mirrorPosition(o._hitVolume?.m_Center ?? zero),
      hitExtent: [extent.x, extent.y, extent.z],
    };
  }

  private key(r: Resolved): string {
    return `${r.sf.name}:${r.pathId}`;
  }

  private at(sf: SerializedFile, pptr: PPtr): At | null {
    const r = this.world.resolve(sf, pptr);
    return r ? { ...r, obj: this.world.read(r.sf, r.pathId) } : null;
  }

  private classOf(r: Resolved): number | undefined {
    return r.sf.objects.get(r.pathId)?.classId;
  }

  private walk(go: At, parent: number): void {
    const comps = (go.obj.m_Component as { component: PPtr }[]).flatMap((c) => {
      const r = this.world.resolve(go.sf, c.component);
      return r ? [{ ...r, obj: this.world.read(r.sf, r.pathId), classId: this.classOf(r) }] : [];
    });
    const tr = comps.find((c) => c.classId === CLASS.Transform || c.classId === CLASS.RectTransform);
    if (!tr) throw new Error(`${String(go.obj.m_Name)}: GameObject without Transform`);
    const t = tr.obj as { m_LocalPosition: Vec3Like; m_LocalRotation: Vec3Like; m_LocalScale: Vec3Like; m_Children: PPtr[] };
    const node = this.nodes.length;
    this.nodes.push({
      name: String(go.obj.m_Name),
      parent,
      position: mirrorPosition(t.m_LocalPosition),
      quaternion: mirrorQuaternion(t.m_LocalRotation),
      scale: plainScale(t.m_LocalScale),
      active: go.obj.m_IsActive !== false,
      key: this.key(tr),
    });
    this.nodeOfTransform.set(this.key(tr), node);
    for (const c of comps) {
      if (c.classId === CLASS.SkinnedMeshRenderer || c.classId === CLASS.MeshRenderer || c.classId === CLASS.SpriteRenderer) this.renderers.push({ node, go, comp: c });
      if (c.classId === CLASS.MonoBehaviour && this.world.scriptName(c.sf, c.obj) === SPRITE_SKIN) this.spriteSkins.set(node, c);
      if (c.classId === CLASS.MonoBehaviour && !this.refsAt && SUB_OBJECT_REFS.has(this.world.scriptName(c.sf, c.obj) ?? "")) this.refsAt = { node, at: c };
      if (c.classId === CLASS.MonoBehaviour && !this.stackAt && this.world.scriptName(c.sf, c.obj) === MATERIAL_STACK) this.stackAt = c;
      if (c.classId === CLASS.Animator) {
        const a = c.obj as { m_Avatar: PPtr; m_Controller: PPtr };
        // a generic Animator may have no avatar: its clips bind the transforms below it by path
        if (a.m_Controller.pathId !== 0n) {
          if (!this.animator) this.animator = { node, at: c };
          else this.subAnimatorsAt.push({ node, at: c });
        }
      }
    }
    for (const child of t.m_Children) {
      const ct = this.at(tr.sf, child);
      const cg = ct && this.at(ct.sf, (ct.obj as { m_GameObject: PPtr }).m_GameObject);
      if (cg) this.walk(cg, node);
    }
  }

  /** the nodes below `top` (inclusive) with their paths relative to it */
  private subtree(top: number): { node: number; path: string }[] {
    const out = [{ node: top, path: "" }];
    for (let i = top + 1; i < this.nodes.length; i++) {
      const p = out.find((o) => o.node === this.nodes[i]!.parent);
      if (p) out.push({ node: i, path: p.path ? `${p.path}/${this.nodes[i]!.name}` : this.nodes[i]!.name });
    }
    return out;
  }

  /** a generic Animator's bindings: the transforms (and GameObjects) below its node by path hash */
  private bindBelow(node: number): void {
    const below = this.subtree(node);
    const index = boneIndex(below.map((b) => b.path));
    this.gameObjectOfHash = new Map([...index].map(([h, i]) => [h, below[i]!.node]));
    this.nodeOfHash = this.gameObjectOfHash;
  }

  /** bones by path hash: the transforms below the Animator, or its Avatar's skeleton added below its node */
  private rig({ node, at }: { node: number; at: At }): void {
    const a = at.obj as { m_Avatar: PPtr; m_HasTransformHierarchy: boolean };
    const below = this.subtree(node);
    const index = boneIndex(below.map((b) => b.path));
    this.gameObjectOfHash = new Map([...index].map(([h, i]) => [h, below[i]!.node]));
    if (a.m_HasTransformHierarchy || a.m_Avatar.pathId === 0n) {
      this.nodeOfHash = this.gameObjectOfHash;
      return;
    }
    const avatar = this.at(at.sf, a.m_Avatar);
    if (!avatar) throw new Error(`${this.nodes[node]!.name}: avatar not loaded`);
    const skeleton = skeletonFromAvatar(avatar.obj, this.nodes[node]!.name);
    const map: number[] = [];
    skeleton.forEach((b, i) => {
      if (b.parent < 0) {
        map[i] = node; // the Animator's own GameObject
        return;
      }
      map[i] = this.nodes.length;
      this.nodes.push({ name: b.name, parent: map[b.parent]!, position: b.position, quaternion: b.quaternion, scale: b.scale, active: true });
    });
    const bones = boneIndex(skeleton.map((b) => b.path));
    this.nodeOfHash = new Map([...bones].map(([h, i]) => [h, map[i]!]));
    // exposed transforms: GameObjects below the Animator named like a bone follow that bone
    const byName = new Map<string, number>();
    const dup = new Set<string>();
    skeleton.forEach((b, i) => {
      if (b.parent < 0) return;
      if (byName.has(b.name)) dup.add(b.name);
      byName.set(b.name, map[i]!);
    });
    for (const { node: n } of below) {
      const bone = n === node || dup.has(this.nodes[n]!.name) ? undefined : byName.get(this.nodes[n]!.name);
      if (bone === undefined) continue;
      Object.assign(this.nodes[n]!, { parent: bone, position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] });
    }
  }

  private mesh(r: Renderer): UnitMesh | null {
    if (this.classOf(r.comp) === CLASS.SpriteRenderer) return this.spriteMesh(r);
    const smr = this.classOf(r.comp) === CLASS.SkinnedMeshRenderer;
    const label = `${String(r.go.obj.m_Name)}`;
    let meshAt: At | null = null;
    if (smr) meshAt = this.at(r.comp.sf, r.comp.obj.m_Mesh as PPtr);
    else {
      const filter = (r.go.obj.m_Component as { component: PPtr }[])
        .map((c) => this.world.resolve(r.go.sf, c.component))
        .find((c) => c && this.classOf(c) === CLASS.MeshFilter);
      const f = filter && this.world.read(filter.sf, filter.pathId);
      meshAt = f ? this.at(filter.sf, f.m_Mesh as PPtr) : null;
    }
    if (!meshAt) {
      this.skipped.push(`${label}: mesh not in the loaded bundles`);
      return null;
    }
    const materials = (r.comp.obj.m_Materials as PPtr[]).map((m) => this.material(r.comp.sf, m));
    if (!materials.length || materials.some((m) => m === undefined)) {
      this.skipped.push(`${label}: material not in the loaded bundles`);
      return null;
    }
    if (materials.some((m) => m === null)) {
      const shaders = (r.comp.obj.m_Materials as PPtr[]).flatMap((m, i) => (materials[i] === null ? [this.shaderOf.get(this.key(this.world.resolve(r.comp.sf, m)!)) ?? "?"] : []));
      const all = materials.every((m) => m === null);
      this.skipped.push(`${label}: ${all ? "not drawn" : "submeshes not drawn"}, no program to draw with (${shaders.join(", ")})`);
      if (all) return null;
    }
    const data = decodeMesh(meshAt.obj, (name) => this.world.resource(name));
    const { bindPoses, boneHashes, rootBoneHash: _root, ...geometry } = data;
    const visible = r.comp.obj.m_Enabled !== false && r.comp.obj.m_Enabled !== 0;
    const out: UnitMesh = { name: data.name, node: r.node, gameObject: r.node, geometry, materials: materials.map((m) => m ?? -1), visible, layer: Number(r.go.obj.m_Layer ?? 0), castShadows: Number(r.comp.obj.m_CastShadows ?? 1), ...(Number(r.comp.obj.m_LightProbeUsage ?? 0) === 1 ? { lightProbes: true as const } : {}) };
    const poses = bindPoses.length / 16;
    if (!smr || poses === 0) return out;
    const boneRefs = r.comp.obj.m_Bones as PPtr[];
    const bones = boneRefs.length
      ? boneRefs.map((b) => {
          const t = this.world.resolve(r.comp.sf, b);
          return t ? this.nodeOfTransform.get(this.key(t)) : undefined;
        })
      : boneHashes.map((h) => this.nodeOfHash.get(h));
    if (bones.length < poses || bones.some((b) => b === undefined)) {
      this.skipped.push(`${label}: bones not found`);
      return null;
    }
    if (!data.skinIndices) {
      // bind poses without bone weights: the whole mesh follows its first bone
      out.node = bones[0]!;
      out.local = bindPoses.slice(0, 16);
      return out;
    }
    out.skin = { bones: bones as number[], bindPoses };
    return out;
  }

  /**
   * A sprite renderer's sprite as a mesh: the sprite's own vertices, triangles and bind poses (its render data), its
   * texture as the material's main texture (as the renderer sets it), the renderer's colour on every vertex, its
   * sorting order kept; deformed by the bones of its sprite skin when it has one (as a skinned mesh: bone placements
   * times the sprite's bind poses).
   */
  private spriteMesh(r: Renderer): UnitMesh | null {
    const label = String(r.go.obj.m_Name);
    const o = r.comp.obj as { m_Sprite: PPtr; m_Materials: PPtr[]; m_Color?: { r: number; g: number; b: number; a: number }; m_SortingOrder?: number; m_Enabled?: unknown };
    const sprite = o.m_Sprite.pathId === 0n ? null : this.at(r.comp.sf, o.m_Sprite);
    if (!sprite) {
      this.skipped.push(`${label}: sprite not in the loaded bundles`);
      return null;
    }
    const rd = sprite.obj.m_RD as Record<string, unknown> & { texture: PPtr };
    const texture = this.texture(sprite.sf, rd.texture);
    const material = o.m_Materials[0] ? this.spriteMaterial(r.comp.sf, o.m_Materials[0], texture) : undefined;
    if (material === undefined || material === null) {
      this.skipped.push(`${label}: ${material === null ? "no program to draw its material with" : "material not in the loaded bundles"}`);
      return null;
    }
    const data = decodeMesh({ m_Name: sprite.obj.m_Name, m_VertexData: rd.m_VertexData, m_IndexBuffer: rd.m_IndexBuffer, m_SubMeshes: rd.m_SubMeshes, m_IndexFormat: 0, m_BindPose: rd.m_Bindpose });
    const { bindPoses, boneHashes: _h, rootBoneHash: _root, ...geometry } = data;
    // a tight sprite mesh keeps no texture coordinates: they come from its positions (the engine maps it onto its texture)
    const tex = this.world.resolve(sprite.sf, rd.texture);
    if (tex && rd.uvTransform && (!geometry.uv || geometry.uv.every((x, i) => x === (i % 2 ? 1 : 0)))) {
      const t = this.world.read(tex.sf, tex.pathId) as { m_Width: number; m_Height: number };
      const engine = geometry.positions.map((x, i) => (i % 3 === 0 ? -x : x));
      const uv = spriteUvs(engine, rd.uvTransform as SpriteUvTransform, t.m_Width, t.m_Height);
      // decoded meshes count v from the top row (as their textures are decoded)
      for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i]!;
      geometry.uv = uv;
    }
    const c = o.m_Color ?? { r: 1, g: 1, b: 1, a: 1 };
    if (!geometry.colors) {
      const colors = new Float32Array(geometry.vertexCount * 4);
      for (let i = 0; i < geometry.vertexCount; i++) colors.set([c.r, c.g, c.b, c.a], i * 4);
      geometry.colors = colors;
    }
    const visible = o.m_Enabled !== false && o.m_Enabled !== 0;
    const out: UnitMesh = { name: data.name, node: r.node, gameObject: r.node, geometry, materials: [material], visible, layer: Number(r.go.obj.m_Layer ?? 0), castShadows: 0, sortingOrder: Number(o.m_SortingOrder ?? 0) };
    const skin = this.spriteSkins.get(r.node);
    if (!skin || !data.skinIndices || bindPoses.length === 0) return out;
    const bones = ((skin.obj.m_BoneTransforms as PPtr[] | undefined) ?? []).map((b) => {
      const t = this.world.resolve(skin.sf, b);
      return t ? this.nodeOfTransform.get(this.key(t)) : undefined;
    });
    if (bones.length < bindPoses.length / 16 || bones.some((b) => b === undefined)) {
      this.skipped.push(`${label}: sprite bones not found`);
      return null;
    }
    out.skin = { bones: bones as number[], bindPoses };
    return out;
  }

  /** a sprite renderer's material with the sprite's texture as its main texture (one material per texture) */
  private spriteMaterial(sf: SerializedFile, pptr: PPtr, texture: number | undefined): number | null | undefined {
    const at = this.world.resolve(sf, pptr);
    if (!at) return undefined;
    const key = `${this.key(at)}|${texture ?? -1}`;
    if (this.materialIndex.has(key)) return this.materialIndex.get(key)!;
    const m = this.world.read(at.sf, at.pathId);
    const tex = (p: PPtr) => this.texture(at.sf, p);
    const unity = this.shaderTable.material(at.sf, m, tex) ?? this.shaderTable.builtinMaterial(at.sf, m, tex);
    let index: number | null = null;
    if (unity) {
      index = this.materials.length;
      this.materials.push({ name: String(m.m_Name), ...unity, textures: { ...unity.textures, _MainTex: { texture: texture ?? -1, st: [1, 1, 0, 0] } } });
    }
    this.materialIndex.set(key, index);
    return index;
  }

  /** the material's index; null when it is drawn with another shader, undefined when it is not loaded */
  private material(sf: SerializedFile, pptr: PPtr): number | null | undefined {
    const at = this.world.resolve(sf, pptr);
    if (!at) return undefined;
    const key = this.key(at);
    if (this.materialIndex.has(key)) return this.materialIndex.get(key)!;
    const m = this.world.read(at.sf, at.pathId);
    const shader = this.shaderName(at.sf, m.m_Shader as PPtr);
    this.shaderOf.set(key, shader ?? "shader not loaded");
    const unity = this.shaderTable.material(at.sf, m, (p) => this.texture(at.sf, p));
    let index: number | null = null;
    if (unity) {
      index = this.materials.length;
      this.materials.push({ name: String(m.m_Name), ...unity });
    }
    this.materialIndex.set(key, index);
    return index;
  }

  private shaderName(sf: SerializedFile, pptr: PPtr): string | undefined {
    const at = this.world.resolve(sf, pptr);
    if (!at) return undefined;
    const parsed = this.world.read(at.sf, at.pathId).m_ParsedForm as { m_Name?: string } | undefined;
    return parsed?.m_Name;
  }

  private texture(sf: SerializedFile, pptr: PPtr): number | undefined {
    const at = this.world.resolve(sf, pptr);
    const cube = at && this.classOf(at) === CLASS.Cubemap;
    if (!at || (this.classOf(at) !== CLASS.Texture2D && !cube)) return undefined;
    const key = this.key(at);
    let index = this.textureIndex.get(key);
    if (index === undefined) {
      const tex = this.world.read(at.sf, at.pathId);
      let gpu: ReturnType<typeof cubemapImages>;
      try {
        const res = (name: string) => this.world.resource(name);
        gpu = (cube ? cubemapImages(tex, res) : [textureImage(tex, res)]).map(ownImage);
      } catch (e) {
        // a texture in a format not decoded yet: the material draws without it (as a scene's does), the rest of the
        // model still shows
        this.skipped.push(`texture ${String(tex.m_Name)}: ${e instanceof Error ? e.message : String(e)}`);
        return undefined;
      }
      index = this.textures.length;
      this.textures.push({ name: String(tex.m_Name), width: gpu[0]!.width, height: gpu[0]!.height, gpu, ...(cube ? { cube: true } : {}) });
      this.textureIndex.set(key, index);
    }
    return index;
  }

  private clips(animator: At): { clips: ClipData[]; controller: ControllerData | undefined } {
    const out = readAnimatorClips(this.world, animator, (clip, sf) => {
      // a material a clip swaps in (a renderer's material reference curve): one of the unit's materials too
      const mapping = (clip.m_ClipBindingConstant as { pptrCurveMapping?: PPtr[] }).pptrCurveMapping ?? [];
      const materialOf = (i: number) => {
        const m = mapping[i];
        return m && m.pathId !== 0n ? (this.material(sf, m) ?? undefined) : undefined;
      };
      const { skipped: _s, ...data } = resampleClip(clip, (h) => this.nodeOfHash.get(h), { gameObjectOf: (h) => this.gameObjectOfHash.get(h), floats: true, materialOf });
      // of the other floats, those the stages play (a particle system's emission and start colour, material colours)
      data.tracks = data.tracks.flatMap((t) => {
        if (t.property !== "float") return [t];
        const drive = t.binding ? clipFloat(t.binding) : null;
        return drive ? [{ ...t, drive }] : [];
      });
      return data;
    });
    if (out.error) this.skipped.push(`animator controller: ${out.error}`);
    return { clips: out.clips, controller: out.controller };
  }
}

interface Vec3Like {
  x: number;
  y: number;
  z: number;
  w?: number;
}

