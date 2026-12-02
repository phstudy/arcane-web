// The 3D stage inside a UI view: what a view prefab puts under its world space (a backdrop, the pack opening's hands
// and cards, a raid chest) drawn as the original sets it up, under the view's 2D canvas. The view's object tree is a
// rig (cine/rig.ts) built from the prefab (Assets.cinematic): its meshes and particle systems follow their objects
// (three/cinematic-visuals.ts), its lights and global rim light the stage, and its own camera object films it with the
// lens of its Camera component. Prefabs the view's code instantiates under one of its objects (a pack's card) are
// trees of their own, placed under that object.
//
// An object with an Animator is an animated model: built with its skinning and clips (Assets.unit of
// "<bundle>/<prefab>#<path>") and played by its controller (three/model-animator.ts) as the unit stages do; each frame
// its bones' placements and its objects' active flags (its clips switch its effects on and off) are copied onto the
// tree, so the particle systems under its bones follow them; the other floats its clips drive (a particle system's
// emission switch, start colour, start speed and burst counts, a camera's field of view, a virtual camera's lens) go
// onto the tree, and the material properties of a renderer the model draws itself go on that renderer's material
// property stack (the stack a sequence's material actions on that object use too). An object with a legacy
// Animation that plays by itself plays its clip: every channel of its objects' local placements (position, rotation
// and scale on all axes), their switches and the same floats.
//
// The view's sequences (screens/view-sequencer.ts) move, switch and trigger the stage's objects through `node`: an
// object handed to the sequence engine stands where the tree has it (the stage's space, three.js terms) and what an
// action moved is written back onto the tree. Time comes from the caller (`update(now)`, seconds).
import { frameStep } from "../motion/clock";
import * as THREE from "three";
import type { CinematicData } from "../content/cinematic";
import type { ArenaData } from "../content/arena";
import type { PrefabPart } from "../content/prefab-part";
import type { PostShaders } from "../content/post-shaders";
import type { SequenceNode } from "../battle/sequence";
import type { UiAnimProp, UiClip } from "../content/ui-animation";
import { sampleTrack } from "../motion/clip-track";
import type { ClipFloat } from "../unity/clip-floats";
import { ClipMaterialValues, MaterialPropertyStack, type MaterialAccess } from "./material-stack";
import { CameraRig } from "../cine/rig";
import { applyCameraState } from "../cine/three";
import { CinematicVisuals } from "./cinematic-visuals";
import { applyLens } from "./lens";
import { ModelAnimator } from "./model-animator";
import { unitRenderer, type Unit } from "./unit";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";
import { applyEnvironment, cubeTexture, setGlobalRim, UnityEnv } from "./unity-material";
import { UnityPost } from "./unity-post";
import { BackdropTexture, type StageBackdrop } from "./stage-backdrop";
import { canvasScaleFactor } from "../ui/layout";
import type { UiOf } from "../ui/tree";

/** engine space ↔ the client's (mirrored on x) */
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const tmpM = new THREE.Matrix4();
const engineM = new THREE.Matrix4();
/** a model root object's placement within its model (holdAtRoot) */
const holdM = new THREE.Matrix4();
const tmpP = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
/** a Unity camera looks along its +z, three's along its -z */
const HALF_TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** an animated model of a tree: its unit, its controller and which tree node each of its nodes is */
interface StageModel {
  unit: Unit;
  anim: ModelAnimator;
  /** the tree node of the Animator's object */
  root: number;
  /** what places the unit: the world placement of the root's parent (client space) */
  holder: THREE.Group;
  links: { object: THREE.Object3D; node: number }[];
  /** the tree node of each of its objects */
  floatNodes: Map<THREE.Object3D, number>;
  /** its object was on when last stepped (an Animator starts over each time its object comes on) */
  on: boolean;
  /** the material property stacks of its own renderers, by tree node (null: none there), made when first asked for */
  renderers: Map<number, ModelRenderer | null>;
}

/** a renderer an animated model draws itself: its material property stack and the values its clips put on it */
interface ModelRenderer {
  stack: MaterialPropertyStack;
  clip: ClipMaterialValues;
}

/** A prefab's object tree on the stage: the view's own, or a prefab its code put under one of its objects. */
export class StageTree {
  readonly rig: CameraRig;
  readonly visuals: CinematicVisuals;
  readonly models: StageModel[] = [];
  /** the root's placement under its parent object (engine space), set by the view's code */
  readonly rootPosition = new THREE.Vector3();
  readonly rootRotation = new THREE.Quaternion();
  readonly rootScale = new THREE.Vector3(1, 1, 1);
  /** shown (a hidden tree draws nothing: its root object is switched off) */
  active = true;
  /**
   * the root follows only its parent's position (rootPosition is a point in the parent's space); its rotation and
   * scale stand in the world as given (an object placed where a canvas item is, without taking the canvas's scale)
   */
  followsPosition = false;
  /** the legacy Animation clips its objects play (each from when the tree came, once or looping) */
  private readonly legacy: {
    node: number;
    clip: UiClip;
    loop: boolean;
    time: number;
    /** each track's node (-1: none) */
    targets: number[];
    /** it plays by itself: from the start each time its object comes on (whether it was on, as last placed) */
    auto?: { on: boolean };
  }[] = [];
  private readonly handed = new Map<number, StageNode>();
  /** the field of view clips set on the cameras of its objects, by node */
  private readonly fovs = new Map<number, number>();

  constructor(
    readonly data: CinematicData,
    env: UnityEnv,
    /** the object it hangs under (null: the stage's own root, at the origin) */
    readonly parent: { tree: StageTree; node: number } | null,
  ) {
    this.rig = new CameraRig(data.rig);
    const r = data.rig.nodes[0]!;
    if (parent) {
      this.rootPosition.set(...r.position);
      this.rootRotation.set(...r.rotation);
      this.rootScale.set(...r.scale);
    }
    this.place();
    this.visuals = new CinematicVisuals(data, this.rig, env);
  }

  /** the node at `path` below the root ("A/B"; "" the root), -1 if none */
  find(path: string): number {
    return path ? this.rig.find(path) : 0;
  }

  /** a node's world placement in the client's space (as of the last placement) */
  clientWorld(node: number, out: THREE.Matrix4): THREE.Matrix4 {
    this.rig.worldMatrix(node, engineM);
    return out.copy(MIRROR).multiply(engineM).multiply(MIRROR);
  }

  /** places the tree: its root under its parent object (or at the origin), the rest from their local placements */
  place(): void {
    const root = this.rig.nodes[0]!;
    if (this.parent) {
      const pm = this.parent.tree.rig.worldMatrix(this.parent.node, tmpM);
      if (this.followsPosition) {
        root.position.copy(tmpP.copy(this.rootPosition).applyMatrix4(pm));
        root.rotation.copy(this.rootRotation);
        root.scale.copy(this.rootScale);
      } else {
        const local = new THREE.Matrix4().compose(this.rootPosition, this.rootRotation, this.rootScale);
        pm.multiply(local).decompose(tmpP, tmpQ, tmpS);
        root.position.copy(tmpP);
        root.rotation.copy(tmpQ);
        root.scale.copy(tmpS);
      }
      root.active = this.active && this.parent.tree.rig.poses[this.parent.node]!.active;
    } else {
      root.position.set(0, 0, 0);
      root.rotation.identity();
      root.active = this.active;
    }
    this.rig.placeNodes();
    if (this.cameraCanvases.length) {
      for (const c of this.cameraCanvases) this.pinToCamera(c);
      this.rig.placeNodes();
    }
  }

  /**
   * The screen space camera canvases of the tree: the engine stands each on its camera's view plane every frame, at
   * the canvas's plane distance in front of the camera, turned like it, scaled so the canvas covers the camera's view
   * (its height in canvas units the screen's over the canvas scaler's factor). The prefab keeps no such placement (a
   * zero scale): their children (a backdrop's particle systems) stand nowhere until placed.
   */
  readonly cameraCanvases: CameraCanvas[] = [];

  private pinToCamera(c: CameraCanvas): void {
    const cam = this.rig.poses[c.camera];
    const n = this.rig.nodes[c.node];
    if (!cam || !n) return;
    const unitsPerCanvasUnit = c.unitsPerCanvasUnit();
    if (!(unitsPerCanvasUnit > 0)) return;
    // the engine's camera looks along its +z
    tmpP.set(0, 0, c.planeDistance).applyQuaternion(cam.rotation).add(cam.position);
    this.rig.setWorld(c.node, tmpP, cam.rotation);
    const parentScale = n.parent >= 0 ? this.rig.worldScaleOf(n.parent) : null;
    n.scale.set(unitsPerCanvasUnit, unitsPerCanvasUnit, unitsPerCanvasUnit);
    if (parentScale) n.scale.divide(parentScale);
  }

  /** each object's parts by the ids its sub-object reference component names them (node → id → node) */
  private readonly subObjects = new Map<number, Map<string, number>>();

  /** Object `node` names its part `part` by `id` (a sub-object reference: a sequence binding "door/animator"). */
  setSubObject(node: number, id: string, part: number): void {
    let m = this.subObjects.get(node);
    if (!m) this.subObjects.set(node, (m = new Map()));
    m.set(id, part);
  }

  /** the part object `node` names by `id`, or -1 */
  subObject(node: number, id: string): number {
    return this.subObjects.get(node)?.get(id) ?? -1;
  }

  /** The object at `node` as the sequence engine handles it (one per node). */
  node(node: number): StageNode {
    let n = this.handed.get(node);
    if (!n) this.handed.set(node, (n = new StageNode(this, node)));
    return n;
  }

  /** the handed objects take the tree's placements (before the sequences step) */
  readHanded(): void {
    for (const n of this.handed.values()) n.read();
  }

  /** what the sequences moved goes back onto the tree */
  writeHanded(): void {
    for (const n of this.handed.values()) n.write();
  }

  /**
   * The material property stack of the renderer an animated model draws itself on the object at `node` (its meshes are
   * the model's, not the tree's): what the model's clips set and what a sequence's material actions set stack on it.
   * Null when no model draws a renderer there.
   */
  modelMaterials(node: number): ModelRenderer | null {
    for (const m of this.models) {
      const known = m.renderers.get(node);
      if (known !== undefined) return known;
      const link = m.links.find((l) => l.node === node);
      if (!link) continue;
      const i = /^n(\d+)$/.exec(link.object.name);
      const holder = i ? unitRenderer(m.unit, Number(i[1])) : undefined;
      let r: ModelRenderer | null = null;
      if (holder) {
        const stack = new MaterialPropertyStack(holder);
        r = { stack, clip: new ClipMaterialValues(stack, () => [holder]) };
      }
      m.renderers.set(node, r);
      return r;
    }
    return null;
  }

  modelAt(node: number): StageModel | undefined {
    return this.models.find((m) => m.root === node);
  }

  /**
   * The Animator object at `path` is drawn and played by `unit` (built from "<bundle>/<prefab>#<path>" of the same
   * prefab, so its nodes name the tree's objects by their keys); its meshes are no longer the tree's to draw.
   * `fallbackIdle`: the clip a model without a controller loops. Returns what places the model (add it to the scene).
   */
  addModel(path: string, unit: Unit, fallbackIdle?: string): THREE.Group {
    const root = this.find(path);
    if (root < 0) {
      unit.dispose();
      throw new Error(`no "${path}" in ${this.data.rig.nodes[0]!.name}`);
    }
    const byKey = new Map<string, number>();
    this.data.rig.nodes.forEach((n, i) => n.key && byKey.set(n.key, i));
    const links: StageModel["links"] = [];
    const covered = new Set<number>();
    const keys = (unit.object3d.userData.nodeKeys as (string | undefined)[] | undefined) ?? [];
    unit.object3d.traverse((o) => {
      const i = /^n(\d+)$/.exec(o.name);
      const key = i ? keys[Number(i[1])] : undefined;
      const node = key === undefined ? undefined : byKey.get(key);
      if (node === undefined) return;
      links.push({ object: o, node });
      covered.add(node);
    });
    this.visuals.exclude(covered);
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.add(unit.object3d);
    this.models.push({ unit, anim: new ModelAnimator(unit, fallbackIdle, false), root, holder, links, floatNodes: new Map(links.map((l) => [l.object, l.node])), on: this.rig.poses[root]?.active ?? false, renderers: new Map() });
    return holder;
  }

  /**
   * The object at `node` plays `clip` of its legacy Animation by itself (looping when `loop`): from the start whenever
   * its object comes on (on now: from now), every channel the clip holds on the objects at its paths below it (an
   * object's own animation, e.g. a platform's bob, a board a timeline switches on).
   */
  addLegacy(node: number, clip: UiClip, loop: boolean): void {
    this.legacy.push({ node, clip, loop, time: 0, targets: this.legacyTargets(node, clip), auto: { on: this.rig.poses[node]?.active ?? false } });
  }

  /**
   * The object at `node` plays `clip` of its legacy Animation from `at` seconds into it (looping when `loop`), instead
   * of any clip it played (a view's code playing a clip by name; at its length: sampled at its end).
   */
  playLegacy(node: number, clip: UiClip, loop: boolean, at = 0): void {
    for (let i = this.legacy.length - 1; i >= 0; i--) if (this.legacy[i]!.node === node) this.legacy.splice(i, 1);
    this.legacy.push({ node, clip, loop, time: at, targets: this.legacyTargets(node, clip) });
  }

  private legacyTargets(node: number, clip: UiClip): number[] {
    const base = this.pathOf(node);
    return clip.tracks.map((tr) => (tr.path ? this.rig.find(base ? `${base}/${tr.path}` : tr.path) : node));
  }

  private stepLegacy(dt: number, now: number): void {
    for (const l of this.legacy) {
      if (l.auto) {
        const on = this.rig.poses[l.node]?.active ?? false;
        if (on && !l.auto.on) l.time = -dt;
        l.auto.on = on;
        if (!on) continue;
      }
      l.time += dt;
      const { clip } = l;
      const t = l.loop && clip.duration > 0 ? l.time % clip.duration : Math.min(l.time, clip.duration);
      /** the rotations the clip sets this frame, by node: the quaternion's channels as they come */
      const turns = new Map<number, number[]>();
      clip.tracks.forEach((tr, k) => {
        const node = l.targets[k]!;
        const n = this.rig.nodes[node];
        if (!n) return;
        const v = sampleTrack(clip, tr.values, t);
        const prop: UiAnimProp = tr.prop;
        if (prop === "float") {
          if (tr.drive) this.drive(node, tr.drive, v, now);
          return;
        }
        const dot = prop.indexOf(".");
        const head = dot < 0 ? prop : prop.slice(0, dot);
        const axis = prop.slice(dot + 1) as "x" | "y" | "z" | "w";
        if (head === "position" && axis !== "w") n.position[axis] = v;
        else if (head === "scale" && axis !== "w") n.scale[axis] = v;
        else if (head === "quaternion") {
          let q = turns.get(node);
          if (!q) turns.set(node, (q = [0, 0, 0, 1]));
          q["xyzw".indexOf(axis)] = v;
        } else if (prop === "active") n.active = v > 0.5;
      });
      // channels sampled apart: normalized together
      for (const [node, q] of turns) this.rig.nodes[node]!.rotation.set(q[0]!, q[1]!, q[2]!, q[3]!).normalize();
    }
  }

  /**
   * A float a clip drives on the object at `node` (`now`: the stage's clock): a camera's field of view, a virtual
   * camera's lens, or what its drawn objects take (CinematicVisuals.drive).
   */
  private drive(node: number, f: ClipFloat, value: number, now: number): void {
    if (f.kind === "cameraFov") this.fovs.set(node, value);
    else if (f.kind === "lensFov") {
      const lens = this.rig.lensOf(node);
      if (lens) lens.fov = value;
    } else this.visuals.drive(node, f, value, now);
  }

  /** the field of view a clip set on the camera at `node`, if any */
  fovOf(node: number): number | undefined {
    return this.fovs.get(node);
  }

  /** a node's path below the root */
  private pathOf(node: number): string {
    const names: string[] = [];
    for (let i = node; i > 0; i = this.rig.nodes[i]!.parent) names.unshift(this.rig.nodes[i]!.name);
    return names.join("/");
  }

  /**
   * `dt` seconds pass (to `now`, the stage's clock): the models play and their nodes go onto the tree (and the floats
   * their clips drive onto its particle systems and materials), the tree is placed, the models follow it
   */
  step(dt: number, now = 0): void {
    this.stepLegacy(dt, now);
    for (const m of this.models) {
      const on = this.rig.poses[m.root]?.active ?? false;
      const came = on && !m.on;
      m.on = on;
      // off, its Animator waits; on again, it starts over from its controller's default state (unless it keeps it)
      if (!on) continue;
      if (came && !m.unit.controller?.keepState) m.anim.restart(0);
      else m.anim.update(dt);
      for (const f of m.unit.floats ?? []) {
        const node = m.floatNodes.get(f.object);
        if (node === undefined) continue;
        const value = f.object.userData[f.key] as number;
        // a material value on a renderer the model draws itself goes on that renderer's stack
        const own = f.drive.kind === "material" ? this.modelMaterials(node) : null;
        if (own && f.drive.kind === "material") own.clip.set(f.drive.hash, f.drive.channel, value);
        else this.drive(node, f.drive, value, now);
      }
      for (const { object, node } of m.links) {
        const n = this.rig.nodes[node]!;
        // the model's nodes are in the client's space: mirrored back on x
        n.position.set(-object.position.x, object.position.y, object.position.z);
        n.rotation.set(object.quaternion.x, -object.quaternion.y, -object.quaternion.z, object.quaternion.w);
        n.scale.copy(object.scale);
        // its own object's switch is the tree's (a sequence or a timeline switches it), not its clips'
        if (node !== m.root) n.active = object.visible;
      }
    }
    this.place();
    for (const m of this.models) {
      const parent = this.rig.nodes[m.root]!.parent;
      if (parent >= 0) this.clientWorld(parent, m.holder.matrix);
      else if (this.parent) this.holdAtRoot(m);
      else m.holder.matrix.identity();
      m.holder.matrixWorldNeedsUpdate = true;
      m.holder.visible = this.rig.poses[m.root]!.active;
    }
  }

  /**
   * A model standing for the root of a tree put under another tree's object (a reward's chest, a pack's model): its root
   * object stands where the tree's root is placed (under that object), whatever the model's own root placement says.
   */
  private holdAtRoot(m: StageModel): void {
    this.clientWorld(m.root, m.holder.matrix);
    const own = m.links.find((l) => l.node === m.root)?.object;
    if (!own) return;
    // the root object's placement within the model (from the model's top down to it), taken back out
    holdM.identity();
    for (let o: THREE.Object3D | null = own; o && o !== m.holder; o = o.parent) {
      o.updateMatrix();
      holdM.premultiply(o.matrix);
    }
    m.holder.matrix.multiply(holdM.invert());
  }

  /** its models and drawn objects go */
  dispose(): void {
    for (const m of this.models.splice(0)) {
      m.holder.removeFromParent();
      m.unit.dispose();
    }
    this.visuals.dispose();
  }
}

/** An object of a stage tree as the sequence engine sees it: placed in the stage's space, switchable, animated. */
export class StageNode implements SequenceNode {
  readonly object3d = new THREE.Object3D();
  private readonly last = { p: new THREE.Vector3(), q: new THREE.Quaternion(), s: new THREE.Vector3() };

  constructor(
    readonly tree: StageTree,
    readonly index: number,
  ) {
    this.read();
  }

  /** its renderer's material property stack (shared with the clips that drive its materials): an animated model's own
   *  renderer's when the model draws it */
  get materials(): MaterialAccess {
    return this.tree.modelMaterials(this.index)?.stack ?? this.tree.visuals.materialsOf(this.index);
  }

  get animator(): { setTrigger(name: string): void } | null {
    return this.tree.modelAt(this.index)?.anim ?? null;
  }

  /** the part its sub-object reference component names `id` (null: none of that id) */
  subNode(id: string): StageNode | null {
    const part = this.tree.subObject(this.index, id);
    return part >= 0 ? this.tree.node(part) : null;
  }

  setActive(on: boolean): void {
    this.tree.rig.nodes[this.index]!.active = on;
    if (this.index === 0) this.tree.active = on;
    // an object of an animated model: its switch lives on the model's object (the tree reads it back each step, as
    // the clips set it), so a view's switch goes there too (a pack card's 3D root off until the card is turned)
    for (const m of this.tree.models) for (const l of m.links) if (l.node === this.index && l.node !== m.root) l.object.visible = on;
  }

  read(): void {
    this.tree.clientWorld(this.index, tmpM).decompose(this.last.p, this.last.q, this.last.s);
    this.object3d.position.copy(this.last.p);
    this.object3d.quaternion.copy(this.last.q);
    this.object3d.scale.copy(this.last.s);
  }

  write(): void {
    const o = this.object3d;
    const moved = !o.position.equals(this.last.p) || !o.quaternion.equals(this.last.q);
    const scaled = !o.scale.equals(this.last.s);
    if (!moved && !scaled) return;
    const rig = this.tree.rig;
    const node = rig.nodes[this.index]!;
    if (moved) {
      // client → engine: x mirrored back
      tmpP.set(-o.position.x, o.position.y, o.position.z);
      tmpQ.set(o.quaternion.x, -o.quaternion.y, -o.quaternion.z, o.quaternion.w);
      if (this.index === 0 && this.tree.parent && this.tree.followsPosition) {
        // a root that follows its parent's position: the point in the parent's space, its turn its own
        const inv = this.tree.parent.tree.rig.worldMatrix(this.tree.parent.node, new THREE.Matrix4()).invert();
        this.tree.rootPosition.copy(tmpP).applyMatrix4(inv);
        this.tree.rootRotation.copy(tmpQ);
      } else if (this.index === 0 && this.tree.parent) {
        // a tree's root: its placement under its parent object
        const inv = this.tree.parent.tree.rig.worldMatrix(this.tree.parent.node, new THREE.Matrix4()).invert();
        const local = new THREE.Matrix4().compose(tmpP, tmpQ, this.tree.rootScale).premultiply(inv);
        local.decompose(this.tree.rootPosition, this.tree.rootRotation, tmpS);
      } else rig.setWorld(this.index, tmpP, tmpQ);
    }
    if (scaled) {
      const parentScale = new THREE.Vector3(1, 1, 1);
      if (node.parent >= 0) worldScaleOf(rig, node.parent, parentScale);
      node.scale.copy(o.scale).divide(parentScale);
      if (this.index === 0) this.tree.rootScale.copy(node.scale);
    }
    this.last.p.copy(o.position);
    this.last.q.copy(o.quaternion);
    this.last.s.copy(o.scale);
  }
}

/** Of cameras on objects, the one whose picture shows: on an active object, drawn last (the highest depth, the later of equals). */
export function filmingCamera<C extends { node: number; depth: number }>(cams: readonly C[], active: (node: number) => boolean): C | undefined {
  let film: C | undefined;
  for (const c of cams) if (active(c.node) && (!film || c.depth >= film.depth)) film = c;
  return film;
}

/**
 * What a stage clears to before it draws: its filming camera's solid colour (opaque, the camera's alpha ignored: the
 * screen shows the colour itself) when the stage is all the screen shows behind its view (`clearsScreen`), else nothing,
 * so the screens below show through; a camera clearing depth only (or nothing) clears nothing either way.
 */
export function screenClear(film: { clearColor?: [number, number, number, number] | null } | undefined, clearsScreen: boolean): [number, number, number] | null {
  const c = clearsScreen ? film?.clearColor : null;
  return c ? [c[0], c[1], c[2]] : null;
}

/**
 * What is wrong with a stage's `clearsScreen` for its view's cameras (null: nothing). A camera filming the screen (no
 * render texture) that clears to a solid colour wipes whatever was drawn before it: in the game nothing below the
 * view shows, so its stage must be mounted with clearsScreen (an opaque stage clearing to that colour); a stage
 * mounted so whose cameras clear nothing would hide the screens below that the game shows.
 */
export function clearsScreenProblem(cameras: readonly { name: string; clearColor?: [number, number, number, number] | null; target?: number }[], clearsScreen: boolean): string | null {
  const solid = cameras.filter((c) => c.clearColor && c.target === undefined);
  if (solid.length && !clearsScreen) return `its camera ${solid[0]!.name} clears the screen to a solid colour (nothing below the view shows in the game): mount the stage with clearsScreen`;
  if (!solid.length && clearsScreen) return "none of its cameras clears the screen to a solid colour (the screens below show in the game): mount the stage without clearsScreen";
  return null;
}

/** a node's world scale (as of the last placement) */
function worldScaleOf(rig: CameraRig, node: number, out: THREE.Vector3): THREE.Vector3 {
  rig.worldMatrix(node, tmpM).decompose(tmpP, tmpQ, out);
  return out;
}

/** a screen space camera canvas of a stage tree, stood on its camera's view plane (StageTree.cameraCanvases) */
export interface CameraCanvas {
  /** the canvas's node */
  node: number;
  /** its camera's node */
  camera: number;
  /** how far in front of the camera its plane stands (world units) */
  planeDistance: number;
  /** world units per canvas unit for the camera's view as now drawn (0: not drawn yet) */
  unitsPerCanvasUnit: () => number;
}

export interface ViewStageOptions {
  /** the view's camera object, below its root */
  camera?: string;
  /**
   * the view's screen space camera canvases, by path below the root: their camera's path, plane distance and
   * CanvasScaler; those the view's camera films have their children with a 3D renderer stand on its view plane
   * (StageTree.cameraCanvases); one another camera films is not seen by this stage
   */
  cameraCanvases?: { path: string; camera: string; planeDistance: number; scaler?: UiOf<"Scaler"> }[];
  /**
   * nothing else shows behind the view while it stands (the scene's camera stopped, no other screen's view shown): its
   * camera's solid clear colour fills the screen (screenClear)
   */
  clearsScreen?: boolean;
  /**
   * what the view's camera films behind its scene (a canvas of the view, ViewCanvas.drawBehindStage): drawn as the
   * scene's background, the camera's clear colour handed to it to draw under it
   */
  backdrop?: StageBackdrop;
}

export class ViewStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 5000);
  /** what the original's programs read on this stage: the view's lights and rim, its scene's ambient, time */
  readonly env = new UnityEnv();
  readonly trees: StageTree[] = [];
  private readonly pipeline: UnityCamera;
  private post: UnityPost | null = null;
  private sceneCube: THREE.CubeTexture | null = null;
  private view: StageTree | null = null;
  /** the object filmed from when the view names no cameras of its own (-1: none) */
  private cameraNode = -1;
  /** the view tree's node of the camera that films the stage (-1: none) */
  get viewCamera(): number {
    return this.cameraNode;
  }
  /** the view's cameras on its objects (the one drawn last films) */
  private cams: { node: number; depth: number; fov: number; near: number; far: number; clearColor: [number, number, number, number] | null }[] = [];
  /** the colour the stage clears to now (screenClear), as set on the scene */
  private clearColor: [number, number, number] | null = null;
  private fov = 60;
  private near = 0.3;
  private far = 1000;
  private aspect = 1;
  private size = { width: 0, height: 0 };
  private last: number | null = null;
  private part: PrefabPart | null = null;
  private sceneData: ArenaData | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly options: ViewStageOptions = {},
  ) {
    // transparent: what the view draws behind its world space (if anything) shows through; a stage that clears the
    // screen has no alpha at all, as a screen has none (what its transparent draws leave in alpha does not let the
    // screens below show through); a view's stage draws with the scenes' pipeline asset (only the unit screens switch to
    // their own)
    const antialias = pipelines.scene().msaa > 1;
    // (three.js asks for an alpha channel whatever its own alpha option says: the context is made here without one)
    const opaque = options.clearsScreen;
    const context = opaque ? (canvas.getContext("webgl2", { alpha: false, antialias, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false }) ?? undefined) : undefined;
    this.renderer = new THREE.WebGLRenderer({ canvas, context, antialias, alpha: !opaque, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.pipeline = new UnityCamera(this.renderer, pipelines.scene);
    this.backdrop = options.backdrop ? new BackdropTexture(options.backdrop) : null;
  }

  /** The view's own tree (Assets.cinematic of the view's prefab); replaces nothing once set. */
  setView(data: CinematicData): StageTree {
    if (this.view) return this.view;
    const tree = new StageTree(data, this.env, null);
    this.view = tree;
    this.trees.push(tree);
    this.scene.add(tree.visuals.arena.object3d);
    this.cameraNode = tree.find(this.options.camera ?? "World Space/Camera");
    for (const c of this.options.cameraCanvases ?? []) {
      const node = tree.find(c.path);
      if (node <= 0 || this.cameraNode < 0 || tree.find(c.camera) !== this.cameraNode) continue;
      tree.cameraCanvases.push({
        node,
        camera: this.cameraNode,
        planeDistance: c.planeDistance,
        unitsPerCanvasUnit: () => {
          if (!this.size.height) return 0;
          const canvasHeight = this.size.height / canvasScaleFactor(c.scaler, { w: this.size.width, h: this.size.height });
          return (2 * c.planeDistance * Math.tan((this.fov * Math.PI) / 360)) / canvasHeight;
        },
      });
    }
    return tree;
  }

  /**
   * The view's lights, global rim, camera lens and post-processing, read from the whole prefab as a part
   * (Assets.prefabPart of the view with the path ""), and the post programs.
   */
  setViewPart(part: PrefabPart, postShaders: PostShaders | null): void {
    this.part = part;
    if (part.rim) setGlobalRim(this.env, part.rim);
    const name = this.view && this.cameraNode >= 0 ? this.view.rig.nodes[this.cameraNode]!.name : "Camera";
    const cam = part.cameras.find((c) => c.name === name) ?? part.cameras[0];
    if (cam) {
      this.fov = cam.fov;
      this.near = cam.near;
      this.far = cam.far;
    }
    const byKey = new Map<string, number>();
    this.view?.data.rig.nodes.forEach((n, i) => n.key && byKey.set(n.key, i));
    const problem = clearsScreenProblem(part.cameras, this.options.clearsScreen ?? false);
    if (problem) console.error(`view stage ${name}: ${problem}`);
    this.cams = part.cameras.flatMap((c) => {
      const node = byKey.get(c.node);
      return node === undefined ? [] : [{ node, depth: c.depth, fov: c.fov, near: c.near, far: c.far, clearColor: c.clearColor ?? null }];
    });
    this.post?.dispose();
    this.post = part.post && postShaders ? new UnityPost(this.renderer, part.post, postShaders, pipelines.scene()) : null;
    if (this.size.width) this.post?.setSize(this.size.width, this.size.height);
    this.applyEnv();
  }

  /** The scene the view loads under it: its RenderSettings (ambient, reflection, fog) light the stage. */
  setScene(data: ArenaData): void {
    this.sceneData = data;
    this.applyEnv();
  }

  private applyEnv(): void {
    const lights = this.part?.lights ?? [];
    const e = this.sceneData?.environment ?? this.part?.environment;
    if (!e) return this.env.setLights(lights);
    const t = this.sceneData && e.reflection.texture >= 0 ? this.sceneData.textures[e.reflection.texture] : undefined;
    this.sceneCube?.dispose();
    this.sceneCube = t?.cube ? cubeTexture(t) : null;
    applyEnvironment(this.env, lights, e, this.sceneCube);
  }

  /** A prefab the view's code puts under the object `node` of `parent` (e.g. a card under the cards' root). */
  addTree(data: CinematicData, parent: StageTree, node: number): StageTree {
    const tree = new StageTree(data, this.env, { tree: parent, node });
    this.trees.push(tree);
    this.scene.add(tree.visuals.arena.object3d);
    return tree;
  }

  /** Takes a tree off the stage (its meshes, effects and models disposed). */
  removeTree(tree: StageTree): void {
    const i = this.trees.indexOf(tree);
    if (i < 0 || tree === this.view) return;
    this.trees.splice(i, 1);
    tree.dispose();
  }

  /** The Animator object at `path` of `tree` is drawn and played by `unit` (StageTree.addModel). */
  addModel(tree: StageTree, path: string, unit: Unit, fallbackIdle?: string): void {
    this.scene.add(tree.addModel(path, unit, fallbackIdle));
  }

  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    if (width !== this.size.width || height !== this.size.height) this.post?.setSize(width, height);
    this.size = { width, height };
    this.aspect = width / height;
  }

  /** where a point of the stage (client space) shows on the canvas, in pixels (y down), as of the last frame */
  toScreen(p: THREE.Vector3, out: THREE.Vector2): THREE.Vector2 {
    const v = p.clone().project(this.camera);
    return out.set((v.x * 0.5 + 0.5) * this.size.width, (0.5 - v.y * 0.5) * this.size.height);
  }

  /** the handed objects take the trees' placements (before a view's sequences step) */
  readHanded(): void {
    for (const t of this.trees) t.readHanded();
  }

  /** what the view's sequences moved goes back onto the trees */
  writeHanded(): void {
    for (const t of this.trees) t.writeHanded();
  }

  /** Advances to `now` (seconds): the models play, the trees are placed, the camera follows its object; draws. */
  update(now: number): void {
    const dt = this.last === null ? 0 : frameStep(now - this.last);
    this.last = now;
    for (const tree of this.trees) {
      tree.step(dt, now);
      tree.visuals.update(now);
    }
    this.applyCamera(dt, now);
    this.env.deltaTime = Math.max(1e-4, now - this.env.time);
    this.env.time = now;
    this.backdrop?.apply(this.scene);
    this.pipeline.render(this.scene, this.camera, this.env, this.post);
  }

  /** the backdrop drawn as the scene's background (ViewStageOptions.backdrop) */
  private readonly backdrop: BackdropTexture | null;

  /**
   * The camera that films: of the view's cameras on active objects, the one drawn last (the highest depth; Unity draws
   * every active camera in depth order, each over the ones before). A camera with the view's brain takes the live
   * virtual camera's state (the brain runs while its object is active); one whose brain has no live camera, or a
   * plain one, films from its object with its own lens. A view naming no cameras is filmed from its camera object.
   */
  private applyCamera(dt: number, now: number): void {
    const v = this.view;
    if (!v) return;
    const poses = v.rig.poses;
    const brain = v.data.rig.brain;
    const state = brain && poses[brain.node]?.active ? v.rig.update(dt, now, this.aspect) : null;
    const film = filmingCamera(this.cams, (n) => poses[n]?.active ?? false);
    this.setClear(screenClear(film, this.options.clearsScreen ?? false));
    const node = film?.node ?? this.cameraNode;
    if (node < 0) return;
    const fov = v.fovOf(node) ?? film?.fov ?? this.fov;
    if (state && brain?.node === node && v.rig.brain.activeCamera) {
      applyCameraState(state, this.camera, { fov, physical: null }, this.aspect);
      this.camera.updateMatrixWorld();
      return;
    }
    v.clientWorld(node, tmpM).decompose(tmpP, tmpQ, tmpS);
    this.camera.position.copy(tmpP);
    this.camera.quaternion.copy(tmpQ).multiply(HALF_TURN);
    this.camera.near = film?.near ?? this.near;
    this.camera.far = film?.far ?? this.far;
    applyLens(this.camera, { fov, physical: null }, this.aspect, fov);
    this.camera.updateMatrixWorld();
  }

  /** the scene's background as the stage clears (a gamma colour, like everything the scene draws; none: transparent) */
  private setClear(c: [number, number, number] | null): void {
    if (c?.[0] === this.clearColor?.[0] && c?.[1] === this.clearColor?.[1] && c?.[2] === this.clearColor?.[2]) return;
    this.clearColor = c;
    if (this.options.backdrop) return this.options.backdrop.clear(c);
    this.scene.background = c ? new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace) : null;
  }

  dispose(): void {
    for (const t of [...this.trees].reverse()) {
      if (t === this.view) continue;
      this.removeTree(t);
    }
    this.view?.dispose();
    this.trees.length = 0;
    this.post?.dispose();
    this.post = null;
    this.sceneCube?.dispose();
    this.pipeline.dispose();
    this.backdrop?.dispose();
    this.renderer.dispose();
    // the browser keeps only a few WebGL contexts: give this one back now
    this.renderer.forceContextLoss();
  }
}
