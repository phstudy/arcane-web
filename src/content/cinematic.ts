// A prefab's cameras and timelines as data (worker side): its object tree (names, parents, rest placement, active),
// its virtual cameras with their pipelines (body, aim, noise, the shake extension), blend lists, target groups, dolly
// paths and carts, and its playable directors' timelines: tracks (activation, animation, camera shots, audio, control,
// signals and the game's own tracks) with their clips' windows, blends and extrapolation, bound to the tree's objects,
// and the animation clips the animation tracks play, resampled on the tree. Built by src/cine (camera runtime) and
// src/cine/timeline.ts (playback). Positions and rotations are in the engine's space; animation clips come in the
// client's mirrored space (unity/anim.ts) and are mirrored back by the player.
import { findPrefab } from "./prefab-id";
import type { PPtr, Resolved, World } from "./world";
import type { SerializedFile } from "../unity/serialized";
import { resampleClip, type ClipData } from "../unity/anim";
import { extractObjectArena, rectLocalPosition, type ArenaData } from "./arena";
import { textOf } from "./prefab";
import type { UiOf } from "../ui/tree";
import { pathHash } from "../unity/skeleton";
import { CART_POSITION, LENS_FOV } from "../cine/bindings";
import { noiseProfile } from "../cine/noise";

type Obj = Record<string, unknown>;
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];
type Curve = number[];

export interface RigNode {
  name: string;
  /** its Transform's key ("file:path id"): a drawn mesh's ArenaMesh.node (absent in a rig made in code) */
  key?: string;
  parent: number;
  position: V3;
  rotation: Q4;
  scale: V3;
  active: boolean;
}

export interface ComposerData {
  trackedObjectOffset: V3;
  lookaheadTime: number;
  horizontalDamping: number;
  verticalDamping: number;
  screenX: number;
  screenY: number;
  deadZoneWidth: number;
  deadZoneHeight: number;
  softZoneWidth: number;
  softZoneHeight: number;
  biasX: number;
  biasY: number;
}

export type AimData =
  | ({ kind: "composer" } & ComposerData)
  | ({
      kind: "group";
      groupFramingSize: number;
      framingMode: number;
      frameDamping: number;
      adjustmentMode: number;
      maxDollyIn: number;
      maxDollyOut: number;
      minimumDistance: number;
      maximumDistance: number;
      minimumFov: number;
      maximumFov: number;
    } & ComposerData)
  | ({ kind: "battle"; groupFramingSize: number; frameDamping: number; minimumFov: number; maximumFov: number; focusWeight: number; unitHeight: number; unitRadius: number } & ComposerData)
  | { kind: "hardLookAt" };

export interface BodyData {
  kind: "transposer";
  bindingMode: number;
  followOffset: V3;
  damping: V3;
  angularDamping: V3;
}

export interface NoiseData {
  position: { frequency: number; amplitude: number; constant: boolean }[][];
  orientation: { frequency: number; amplitude: number; constant: boolean }[][];
  amplitudeGain: number;
  frequencyGain: number;
}

export interface BlendData {
  style: number;
  time: number;
  curve: Curve | null;
}

interface CameraBase {
  node: number;
  name: string;
  priority: number;
  /** node indices, -1: none */
  lookAt: number;
  follow: number;
  /** the battle shake extension is on it */
  shake: boolean;
  enabled: boolean;
}
export type RigCamera =
  | (CameraBase & { kind: "vcam"; lens: { fov: number; near: number; far: number; dutch: number }; body: BodyData | null; aim: AimData | null; noise: NoiseData | null })
  | (CameraBase & { kind: "blendList"; instructions: { camera: number; hold: number; blend: BlendData }[] })
  | (CameraBase & { kind: "clearShot"; defaultBlend: BlendData });

export interface RigGroup {
  node: number;
  positionMode: number;
  members: { node: number; weight: number; radius: number }[];
}
export interface RigPath {
  node: number;
  looped: boolean;
  resolution: number;
  waypoints: { position: V3; tangent: V3; roll: number }[];
}
export interface RigCart {
  node: number;
  /** index into paths, -1: none */
  path: number;
  position: number;
  speed: number;
  units: number;
  updateMethod: number;
}

export interface CineRig {
  nodes: RigNode[];
  cameras: RigCamera[];
  groups: RigGroup[];
  paths: RigPath[];
  carts: RigCart[];
  /** a brain in the prefab (its default blend) */
  brain: { node: number; defaultBlend: BlendData } | null;
}

export type TrackKind = "activation" | "animation" | "cinemachine" | "audio" | "control" | "markers" | "custom";

export interface TimelineClipData {
  name: string;
  start: number;
  duration: number;
  clipIn: number;
  timeScale: number;
  /** the blend or ease in (seconds) and its curve */
  mixIn: number;
  mixInCurve: Curve;
  mixOut: number;
  mixOutCurve: Curve;
  /** extrapolation: 0 none, 1 hold, 2 loop, 3 ping-pong, 4 continue; and how long */
  pre: number;
  preTime: number;
  post: number;
  postTime: number;
  /** what the clip plays: an animation clip (index into `clips`), a camera (index into the rig's cameras), a node
   *  (control), an audio clip's name, or the clip asset's own fields (the game's clips) */
  clip?: number;
  camera?: number;
  node?: number;
  audio?: string;
  fields?: Obj;
  script?: string;
}

export interface TimelineMarkerData {
  time: number;
  script: string;
  /** a signal's asset name */
  signal?: string;
  retroactive?: boolean;
  emitOnce?: boolean;
  fields?: Obj;
}

export interface TimelineTrackData {
  kind: TrackKind;
  script: string;
  name: string;
  muted: boolean;
  /** the bound object's node (-1: none) */
  node: number;
  clips: TimelineClipData[];
  markers: TimelineMarkerData[];
  /** an activation track's state after playback: 0 active, 1 inactive, 2 revert, 3 leave as is */
  postPlaybackState?: number;
  /** an animation track's own recorded clip (index into `clips`) */
  infinite?: number;
  /** the track's own fields (the game's tracks) */
  fields?: Obj;
}

export interface TimelineData {
  name: string;
  duration: number;
  tracks: TimelineTrackData[];
}

export interface DirectorData {
  node: number;
  /** 0 hold, 1 loop, 2 none */
  wrap: number;
  playOnAwake: boolean;
  timeline: TimelineData | null;
}

export interface CinematicData {
  rig: CineRig;
  directors: DirectorData[];
  /** animation clips the tracks play (client space, see unity/anim.ts) */
  clips: ClipData[];
  /** the game's components on the tree: script name → nodes and their fields (cinematic settings, title keys…); a
   *  reference to an object of the tree reads `{ node }`, to an asset elsewhere `{ key: "<bundle>:<path id>" }` */
  components: { node: number; script: string; fields: Obj }[];
  /** what the prefab draws (every object built, active or not, each mesh with its node: CinematicData.rig keys), when
   *  asked for (Assets.cinematic of a cinematic: its cards and props move and show as its timeline says) */
  scene?: ArenaData;
  /** its TMP labels in 3D (three/world-text.ts): on which object, the label as a UI tree reads it, its rect */
  texts?: CinematicText[];
}

export interface CinematicText {
  node: number;
  /** the component (its fields resolve like the components', e.g. the cinematic's _text names it) */
  component: number;
  label: UiOf<"Text">;
  /** its RectTransform's size and pivot (object units) */
  size: [number, number];
  pivot: [number, number];
}

const MONO_BEHAVIOUR = 114;
const PLAYABLE_DIRECTOR = 320;
const ANIMATOR = 95;

const num = (v: unknown, d = 0): number => (typeof v === "number" ? v : d);
const v3 = (v: unknown, d: V3 = [0, 0, 0]): V3 => {
  const o = v as { x?: number; y?: number; z?: number } | undefined;
  return o ? [num(o.x), num(o.y), num(o.z)] : d;
};
const q4 = (v: unknown): Q4 => {
  const o = v as { x?: number; y?: number; z?: number; w?: number } | undefined;
  return o ? [num(o.x), num(o.y), num(o.z), num(o.w, 1)] : [0, 0, 0, 1];
};
const curve = (c: unknown): Curve => (((c as { m_Curve?: Obj[] } | undefined)?.m_Curve ?? []) as Obj[]).flatMap((k) => [num(k.time), num(k.value), num(k.inSlope), num(k.outSlope)]);
const blend = (b: unknown): BlendData => {
  const o = (b ?? {}) as Obj;
  const c = curve(o.m_CustomCurve);
  return { style: num(o.m_Style), time: num(o.m_Time), curve: c.length ? c : null };
};
/** JSON-safe copy of a component's fields (bigint path ids as strings, the engine's bookkeeping left out) */
function plain(v: unknown): unknown {
  if (typeof v === "bigint") return String(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v instanceof Uint8Array || v instanceof Float32Array) return Array.from(v);
  if (v && typeof v === "object") {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) if (k !== "m_GameObject" && k !== "m_Script" && k !== "m_Enabled") out[k] = plain(x);
    return out;
  }
  return v;
}

const key = (r: Resolved) => `${r.sf.name}:${r.pathId}`;

/** Builds the cinematic data of prefab `prefab` of a loaded bundle. */
export function extractCinematic(world: World, bundle: string, prefab: string): CinematicData {
  const root = findPrefab(world, bundle, prefab);
  if (!root) throw new Error(`${bundle}: no prefab "${prefab}"`);
  return cinematicOf(world, root, { scene: true });
}

/** The cinematic data of the prefab whose root game object is `root` (loaded). */
export function cinematicOf(world: World, root: Resolved, options: { scene?: boolean } = {}): CinematicData {
  const b = new Builder(world);
  b.walk(root, -1);
  b.readComponents();
  const out: CinematicData = { rig: b.rig, directors: b.directors, clips: b.clips, components: b.components, texts: b.texts };
  if (options.scene) {
    // every object built as if active: the timeline switches them on and off
    const tr = (world.read(root.sf, root.pathId).m_Component as { component: PPtr }[])[0]!.component;
    const t = world.resolve(root.sf, tr)!;
    out.scene = extractObjectArena(world, t.sf, t.pathId, b.rig.nodes[0]!.name, { particles: true, nodes: true, activate: new Set(b.rig.nodes.flatMap((n) => (n.key ? [n.key] : []))) });
  }
  return out;
}

class Builder {
  readonly rig: CineRig = { nodes: [], cameras: [], groups: [], paths: [], carts: [], brain: null };
  readonly directors: DirectorData[] = [];
  readonly clips: ClipData[] = [];
  readonly components: { node: number; script: string; fields: Obj }[] = [];
  readonly texts: CinematicText[] = [];
  /** game object key → node */
  private readonly nodeOfGo = new Map<string, number>();
  /** transform key → node */
  private readonly nodeOfTr = new Map<string, number>();
  /** component key → node */
  private readonly nodeOfComp = new Map<string, number>();
  private readonly gos: Resolved[] = [];
  /** each node's transform component (a RectTransform's position comes from its anchoring) */
  private readonly transforms: { classId: number; obj: Obj }[] = [];
  private readonly cameraOfComp = new Map<string, number>();
  private readonly pathOfComp = new Map<string, number>();
  private readonly clipIndex = new Map<string, number>();
  /** a TMP label component → its index in texts */
  private readonly textOfComp = new Map<string, number>();

  constructor(private readonly world: World) {}

  private comps(go: Resolved): { r: Resolved; classId: number; obj: Obj }[] {
    const out: { r: Resolved; classId: number; obj: Obj }[] = [];
    for (const { component } of this.world.read(go.sf, go.pathId).m_Component as { component: PPtr }[]) {
      const r = this.world.resolve(go.sf, component);
      if (!r) continue;
      out.push({ r, classId: r.sf.objects.get(r.pathId)?.classId ?? -1, obj: this.world.read(r.sf, r.pathId) });
    }
    return out;
  }

  walk(go: Resolved, parent: number): void {
    const g = this.world.read(go.sf, go.pathId);
    const comps = this.comps(go);
    const tr = comps[0]!;
    const t = tr.obj;
    const node = this.rig.nodes.length;
    // a RectTransform's stored local position is not kept up to date: its anchoring places it
    const rect = rectLocalPosition(tr, parent >= 0 ? this.transforms[parent] : undefined);
    const position: V3 = rect ? [rect.x, rect.y, Number((t.m_LocalPosition as { z?: number } | undefined)?.z ?? 0)] : v3(t.m_LocalPosition);
    this.transforms.push(tr);
    this.rig.nodes.push({ name: String(g.m_Name), key: key(tr.r), parent, position, rotation: q4(t.m_LocalRotation), scale: v3(t.m_LocalScale, [1, 1, 1]), active: Boolean(g.m_IsActive) });
    this.gos.push(go);
    this.nodeOfGo.set(key(go), node);
    this.nodeOfTr.set(key(tr.r), node);
    for (const c of comps) this.nodeOfComp.set(key(c.r), node);
    for (const child of (t.m_Children ?? []) as PPtr[]) {
      const ct = this.world.resolve(tr.r.sf, child);
      if (!ct) continue;
      const cgo = this.world.resolve(ct.sf, this.world.read(ct.sf, ct.pathId).m_GameObject as PPtr);
      if (cgo) this.walk(cgo, node);
    }
  }

  /** the node of a transform / game object / component reference (-1: none or outside the tree) */
  private nodeOf(sf: SerializedFile, p: unknown): number {
    const r = p ? this.world.resolve(sf, p as PPtr) : null;
    if (!r) return -1;
    return this.nodeOfTr.get(key(r)) ?? this.nodeOfGo.get(key(r)) ?? this.nodeOfComp.get(key(r)) ?? -1;
  }

  readComponents(): void {
    // first the cameras and paths (others refer to them), then the rest
    const later: (() => void)[] = [];
    this.gos.forEach((go, node) => {
      for (const c of this.comps(go)) {
        if (c.classId === PLAYABLE_DIRECTOR) {
          later.push(() => this.director(node, c.r, c.obj));
          continue;
        }
        if (c.classId !== MONO_BEHAVIOUR) continue;
        const script = this.world.scriptName(c.r.sf, c.obj) ?? "";
        const sf = c.r.sf;
        switch (script) {
          case "CinemachineVirtualCamera":
            this.vcam(node, c.r, c.obj);
            break;
          case "CinemachineBlendListCamera":
            later.unshift(() => this.blendList(node, c.r, c.obj));
            this.cameraOfComp.set(key(c.r), this.rig.cameras.length);
            this.rig.cameras.push({ kind: "blendList", node, name: this.rig.nodes[node]!.name, priority: num(c.obj.m_Priority), lookAt: -1, follow: -1, shake: false, enabled: Boolean(c.obj.m_Enabled), instructions: [] });
            break;
          case "CinemachineClearShot":
            this.cameraOfComp.set(key(c.r), this.rig.cameras.length);
            this.rig.cameras.push({
              kind: "clearShot",
              node,
              name: this.rig.nodes[node]!.name,
              priority: num(c.obj.m_Priority),
              lookAt: -1,
              follow: -1,
              shake: false,
              enabled: Boolean(c.obj.m_Enabled),
              defaultBlend: blend(c.obj.m_DefaultBlend),
            });
            later.unshift(() => {
              const cam = this.rig.cameras[this.cameraOfComp.get(key(c.r))!]!;
              cam.lookAt = this.nodeOf(sf, c.obj.m_LookAt);
              cam.follow = this.nodeOf(sf, c.obj.m_Follow);
              cam.shake = this.hasScript(this.gos[node]!, "CameraShake");
            });
            break;
          case "CinemachineTargetGroup":
            later.push(() =>
              this.rig.groups.push({
                node,
                positionMode: num(c.obj.m_PositionMode),
                members: ((c.obj.m_Targets ?? []) as Obj[]).map((m) => ({ node: this.nodeOf(sf, m.target), weight: num(m.weight), radius: num(m.radius) })),
              }),
            );
            break;
          case "CinemachinePath":
            this.pathOfComp.set(key(c.r), this.rig.paths.length);
            this.rig.paths.push({
              node,
              looped: Boolean(c.obj.m_Looped),
              resolution: num(c.obj.m_Resolution, 20),
              waypoints: ((c.obj.m_Waypoints ?? []) as Obj[]).map((w) => ({ position: v3(w.position), tangent: v3(w.tangent), roll: num(w.roll) })),
            });
            break;
          case "CinemachineDollyCart":
            later.push(() => {
              const p = c.obj.m_Path ? this.world.resolve(sf, c.obj.m_Path as PPtr) : null;
              this.rig.carts.push({ node, path: p ? (this.pathOfComp.get(key(p)) ?? -1) : -1, position: num(c.obj.m_Position), speed: num(c.obj.m_Speed), units: num(c.obj.m_PositionUnits), updateMethod: num(c.obj.m_UpdateMethod) });
            });
            break;
          case "CinemachineBrain":
            this.rig.brain = { node, defaultBlend: blend(c.obj.m_DefaultBlend) };
            break;
          case "TextMeshPro": {
            // a 3D label: as the UI reads it, with its rect
            const label = textOf(this.world, c.r);
            const rt = this.comps(this.gos[node]!)[0]!.obj;
            const size = rt.m_SizeDelta as { x: number; y: number } | undefined;
            const pivot = rt.m_Pivot as { x: number; y: number } | undefined;
            if (label) this.texts.push({ node, component: this.texts.length, label, size: [num(size?.x), num(size?.y)], pivot: [num(pivot?.x, 0.5), num(pivot?.y, 0.5)] });
            this.textOfComp.set(key(c.r), this.texts.length - 1);
            break;
          }
          default:
            if (script && !script.startsWith("Cinemachine") && script !== "CameraShake") {
              // its fields once every object and label is known (they may name a later one)
              const entry = { node, script, fields: {} as Obj };
              this.components.push(entry);
              later.push(() => (entry.fields = this.fields(sf, c.obj)));
            }
        }
      }
    });
    // camera references (look-at / follow) once every node is known
    for (const f of later) f();
  }

  /** a component's fields, its references to objects of the tree as `{ node }` */
  private fields(sf: SerializedFile, obj: Obj): Obj {
    const walk = (v: unknown): unknown => {
      if (v && typeof v === "object" && typeof (v as PPtr).pathId === "bigint" && typeof (v as PPtr).fileId === "number") {
        if (!(v as PPtr).pathId) return null;
        const r = this.world.resolve(sf, v as PPtr);
        // a reference to a 3D label: `{ node, text }` (text: its index in texts)
        const text = r ? this.textOfComp.get(key(r)) : undefined;
        const n = this.nodeOf(sf, v);
        if (n >= 0) return text !== undefined ? { node: n, text } : { node: n };
        return r ? { key: `${this.world.bundleOf(r.sf)}:${r.pathId}` } : null;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object" && !(v instanceof Uint8Array) && !(v instanceof Float32Array)) {
        const out: Obj = {};
        for (const [k, x] of Object.entries(v)) if (k !== "m_GameObject" && k !== "m_Script" && k !== "m_Enabled") out[k] = walk(x);
        return out;
      }
      return typeof v === "bigint" ? String(v) : v;
    };
    return walk(obj) as Obj;
  }

  private vcam(node: number, r: Resolved, mb: Obj): void {
    const sf = r.sf;
    const lens = (mb.m_Lens ?? {}) as Obj;
    // the pipeline's components live on the hidden child the camera owns
    const owner = mb.m_ComponentOwner ? this.world.resolve(sf, mb.m_ComponentOwner as PPtr) : null;
    const ownerNode = owner ? (this.nodeOfTr.get(key(owner)) ?? -1) : -1;
    let body: BodyData | null = null;
    let aim: AimData | null = null;
    let noise: NoiseData | null = null;
    const shake = this.hasScript(this.gos[node]!, "CameraShake");
    if (ownerNode >= 0) {
      for (const c of this.comps(this.gos[ownerNode]!)) {
        if (c.classId !== MONO_BEHAVIOUR || !c.obj.m_Enabled) continue;
        const s = this.world.scriptName(c.r.sf, c.obj);
        const o = c.obj;
        const composer = (): ComposerData => ({
          trackedObjectOffset: v3(o.m_TrackedObjectOffset),
          lookaheadTime: num(o.m_LookaheadTime),
          horizontalDamping: num(o.m_HorizontalDamping, 0.5),
          verticalDamping: num(o.m_VerticalDamping, 0.5),
          screenX: num(o.m_ScreenX, 0.5),
          screenY: num(o.m_ScreenY, 0.5),
          deadZoneWidth: num(o.m_DeadZoneWidth),
          deadZoneHeight: num(o.m_DeadZoneHeight),
          softZoneWidth: num(o.m_SoftZoneWidth, 0.8),
          softZoneHeight: num(o.m_SoftZoneHeight, 0.8),
          biasX: num(o.m_BiasX),
          biasY: num(o.m_BiasY),
        });
        if (s === "CinemachineComposer") aim = { kind: "composer", ...composer() };
        else if (s === "CinemachineGroupComposer")
          aim = {
            kind: "group",
            ...composer(),
            groupFramingSize: num(o.m_GroupFramingSize, 0.8),
            framingMode: num(o.m_FramingMode, 2),
            frameDamping: num(o.m_FrameDamping, 2),
            adjustmentMode: num(o.m_AdjustmentMode),
            maxDollyIn: num(o.m_MaxDollyIn, 5000),
            maxDollyOut: num(o.m_MaxDollyOut, 5000),
            minimumDistance: num(o.m_MinimumDistance, 1),
            maximumDistance: num(o.m_MaximumDistance, 5000),
            minimumFov: num(o.m_MinimumFOV, 3),
            maximumFov: num(o.m_MaximumFOV, 60),
          };
        else if (s === "GluniesBattleComposer")
          aim = {
            kind: "battle",
            ...composer(),
            groupFramingSize: num(o._groupFramingSize, 0.75),
            frameDamping: num(o._frameDamping, 4),
            minimumFov: num(o._minimumFOV, 3),
            maximumFov: num(o._maximumFOV, 90),
            focusWeight: num(o._focusWeight, 0.08),
            unitHeight: num(o._unitHeight, 3.2),
            unitRadius: num(o._unitRadius, 1),
          };
        else if (s === "CinemachineHardLookAt") aim = { kind: "hardLookAt" };
        else if (s === "CinemachineTransposer")
          body = {
            kind: "transposer",
            bindingMode: num(o.m_BindingMode),
            followOffset: v3(o.m_FollowOffset),
            damping: [num(o.m_XDamping, 1), num(o.m_YDamping, 1), num(o.m_ZDamping, 1)],
            angularDamping: [num(o.m_PitchDamping), num(o.m_YawDamping), num(o.m_RollDamping)],
          };
        else if (s === "CinemachineBasicMultiChannelPerlin") {
          const p = o.m_NoiseProfile ? this.world.resolve(c.r.sf, o.m_NoiseProfile as PPtr) : null;
          const prof = p ? this.world.read(p.sf, p.pathId) : null;
          noise = prof ? { ...noiseProfile(prof), amplitudeGain: num(o.m_AmplitudeGain, 1), frequencyGain: num(o.m_FrequencyGain, 1) } : null;
        }
      }
    }
    this.cameraOfComp.set(key(r), this.rig.cameras.length);
    this.rig.cameras.push({
      kind: "vcam",
      node,
      name: this.rig.nodes[node]!.name,
      priority: num(mb.m_Priority, 10),
      lookAt: this.nodeOf(sf, mb.m_LookAt),
      follow: this.nodeOf(sf, mb.m_Follow),
      shake,
      enabled: Boolean(mb.m_Enabled),
      lens: { fov: num(lens.FieldOfView, 60), near: num(lens.NearClipPlane, 0.1), far: num(lens.FarClipPlane, 5000), dutch: num(lens.Dutch) },
      body,
      aim,
      noise,
    });
  }

  private hasScript(go: Resolved, name: string): boolean {
    return this.comps(go).some((c) => c.classId === MONO_BEHAVIOUR && c.obj.m_Enabled && this.world.scriptName(c.r.sf, c.obj) === name);
  }

  private blendList(node: number, r: Resolved, mb: Obj): void {
    const i = this.cameraOfComp.get(key(r))!;
    const cam = this.rig.cameras[i]!;
    if (cam.kind !== "blendList") return;
    cam.lookAt = this.nodeOf(r.sf, mb.m_LookAt);
    cam.follow = this.nodeOf(r.sf, mb.m_Follow);
    cam.shake = this.hasScript(this.gos[node]!, "CameraShake");
    cam.instructions = ((mb.m_Instructions ?? []) as Obj[])
      .map((ins) => {
        const c = ins.m_VirtualCamera ? this.world.resolve(r.sf, ins.m_VirtualCamera as PPtr) : null;
        return { camera: c ? (this.cameraOfComp.get(key(c)) ?? -1) : -1, hold: num(ins.m_Hold), blend: blend(ins.m_Blend) };
      })
      .filter((x) => x.camera >= 0);
  }

  /** the animation clip `p` resampled on the subtree of `node` (the animator's object), its index */
  private clip(sf: SerializedFile, p: unknown, node: number): number {
    const r = p ? this.world.resolve(sf, p as PPtr) : null;
    if (!r) return -1;
    const k = `${key(r)}@${node}`;
    const have = this.clipIndex.get(k);
    if (have !== undefined) return have;
    // the nodes under the animated object by their path's hash ("" is the object itself)
    const byHash = new Map<number, number>();
    const pathOf = (n: number): string | null => {
      const parts: string[] = [];
      for (let x = n; x !== node; x = this.rig.nodes[x]!.parent) {
        if (x < 0) return null;
        parts.unshift(this.rig.nodes[x]!.name);
      }
      return parts.join("/");
    };
    for (let n = 0; n < this.rig.nodes.length; n++) {
      const path = pathOf(n);
      if (path !== null) byHash.set(pathHash(path), n);
    }
    const data = resampleClip(this.world.read(r.sf, r.pathId), (h) => byHash.get(h), { gameObjectOf: (h) => byHash.get(h), floats: true });
    const { skipped: _s, ...clip } = data;
    // float tracks kept: the ones the camera runtime reads (a cart's position, a camera's field of view)
    clip.tracks = clip.tracks.filter((t) => t.property !== "float" || t.binding?.attribute === CART_POSITION || t.binding?.attribute === LENS_FOV);
    const i = this.clips.length;
    this.clips.push(clip);
    this.clipIndex.set(k, i);
    return i;
  }

  private director(node: number, r: Resolved, d: Obj): void {
    const sf = r.sf;
    const asset = d.m_PlayableAsset ? this.world.resolve(sf, d.m_PlayableAsset as PPtr) : null;
    const bindings = new Map<string, number>();
    for (const b of (d.m_SceneBindings ?? []) as { key: PPtr; value: PPtr }[]) {
      const k = this.world.resolve(sf, b.key);
      if (k) bindings.set(key(k), this.nodeOf(sf, b.value));
    }
    const exposed = new Map<string, Resolved>();
    const refs = ((d.m_ExposedReferences as Obj | undefined)?.m_References ?? []) as [unknown, PPtr][];
    for (const [name, value] of refs) {
      const v = this.world.resolve(sf, value);
      if (v) exposed.set(String(name), v);
    }
    const exposedRef = (ref: unknown): Resolved | null => {
      const o = (ref ?? {}) as { exposedName?: unknown; defaultValue?: PPtr };
      return exposed.get(String(o.exposedName)) ?? (o.defaultValue ? this.world.resolve(sf, o.defaultValue) : null);
    };
    let timeline: TimelineData | null = null;
    if (asset) {
      const ta = this.world.read(asset.sf, asset.pathId);
      const tracks: TimelineTrackData[] = [];
      const visit = (p: PPtr, parentMuted: boolean) => {
        const tr = this.world.resolve(asset.sf, p);
        if (!tr) return;
        const t = this.world.read(tr.sf, tr.pathId);
        const script = this.world.scriptName(tr.sf, t) ?? "";
        const muted = parentMuted || Boolean(t.m_Muted);
        if (script === "GroupTrack") {
          for (const c of (t.m_Children ?? []) as PPtr[]) visit(c, muted);
          return;
        }
        const bound = bindings.get(key(tr)) ?? -1;
        const kind: TrackKind =
          script === "ActivationTrack"
            ? "activation"
            : script === "AnimationTrack"
              ? "animation"
              : script === "CinemachineTrack"
                ? "cinemachine"
                : script === "AudioTrack"
                  ? "audio"
                  : script === "ControlTrack"
                    ? "control"
                    : script === "MarkerTrack"
                      ? "markers"
                      : "custom";
        const track: TimelineTrackData = { kind, script, name: String(t.m_Name), muted, node: bound, clips: [], markers: [] };
        if (kind === "activation") track.postPlaybackState = num(t.m_PostPlaybackState, 3);
        if (kind === "animation" && bound >= 0 && t.m_InfiniteClip) {
          const ic = this.clip(tr.sf, t.m_InfiniteClip, this.animatorNode(bound));
          if (ic >= 0) track.infinite = ic;
        }
        if (kind === "custom") track.fields = plain(t) as Obj;
        for (const c of (t.m_Clips ?? []) as Obj[]) {
          const a = c.m_Asset ? this.world.resolve(tr.sf, c.m_Asset as PPtr) : null;
          const ao = a ? this.world.read(a.sf, a.pathId) : null;
          const clip: TimelineClipData = {
            name: String(c.m_DisplayName ?? ""),
            start: num(c.m_Start),
            duration: num(c.m_Duration),
            clipIn: num(c.m_ClipIn),
            timeScale: num(c.m_TimeScale, 1),
            mixIn: num(c.m_BlendInDuration) > 0 ? num(c.m_BlendInDuration) : num(c.m_EaseInDuration),
            mixInCurve: curve(c.m_MixInCurve),
            mixOut: num(c.m_BlendOutDuration) > 0 ? num(c.m_BlendOutDuration) : num(c.m_EaseOutDuration),
            mixOutCurve: curve(c.m_MixOutCurve),
            pre: num(c.m_PreExtrapolationMode),
            preTime: num(c.m_PreExtrapolationTime),
            post: num(c.m_PostExtrapolationMode),
            postTime: num(c.m_PostExtrapolationTime),
          };
          if (ao && a) {
            const aScript = this.world.scriptName(a.sf, ao) ?? "";
            if (kind === "animation" && bound >= 0) clip.clip = this.clip(a.sf, ao.m_Clip, this.animatorNode(bound));
            else if (kind === "cinemachine") {
              const v = exposedRef(ao.VirtualCamera);
              clip.camera = v ? (this.cameraOfComp.get(key(v)) ?? -1) : -1;
            } else if (kind === "control") {
              const v = exposedRef(ao.sourceGameObject);
              clip.node = v ? (this.nodeOfGo.get(key(v)) ?? -1) : -1;
              clip.fields = { active: Boolean(ao.active ?? true), postPlayback: num(ao.postPlayback) };
            } else if (kind === "audio") {
              const ac = ao.m_Clip ? this.world.resolve(a.sf, ao.m_Clip as PPtr) : null;
              clip.audio = ac ? String(this.world.read(ac.sf, ac.pathId).m_Name) : undefined;
            } else if (kind === "custom") {
              clip.script = aScript;
              clip.fields = plain(ao) as Obj;
            }
          }
          track.clips.push(clip);
        }
        const markers = ((t.m_Markers as Obj | undefined)?.m_Objects ?? []) as PPtr[];
        for (const mp of markers) {
          const m = this.world.resolve(tr.sf, mp);
          if (!m) continue;
          const mo = this.world.read(m.sf, m.pathId);
          const ms = this.world.scriptName(m.sf, mo) ?? "";
          const sig = mo.m_Asset ? this.world.resolve(m.sf, mo.m_Asset as PPtr) : null;
          track.markers.push({
            time: num(mo.m_Time),
            script: ms,
            ...(sig ? { signal: String(this.world.read(sig.sf, sig.pathId).m_Name) } : {}),
            retroactive: Boolean(mo.m_Retroactive),
            emitOnce: Boolean(mo.m_EmitOnce),
            fields: plain(mo) as Obj,
          });
        }
        tracks.push(track);
      };
      for (const p of (ta.m_Tracks ?? []) as PPtr[]) visit(p, false);
      const markerTrack = ta.m_MarkerTrack ? (ta.m_MarkerTrack as PPtr) : null;
      if (markerTrack && markerTrack.pathId) visit(markerTrack, false);
      const fixed = num(ta.m_DurationMode) === 1;
      let end = 0;
      for (const t of tracks) {
        for (const c of t.clips) end = Math.max(end, c.start + c.duration);
        for (const m of t.markers) end = Math.max(end, m.time);
      }
      timeline = { name: String(ta.m_Name), duration: fixed ? num(ta.m_FixedDuration) : end, tracks };
    }
    this.directors.push({ node, wrap: num(d.m_WrapMode), playOnAwake: Boolean(d.m_PlayOnAwake ?? true), timeline });
  }

  /** the object whose animator plays a track bound to `node` (the bound object is the animator's) */
  private animatorNode(node: number): number {
    return this.comps(this.gos[node]!).some((c) => c.classId === ANIMATOR) ? node : node;
  }
}


/** the typed arrays to transfer */
export function cinematicTransferables(d: CinematicData): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  for (const c of d.clips) {
    out.add(c.times.buffer as ArrayBuffer);
    for (const t of c.tracks) out.add(t.values.buffer as ArrayBuffer);
  }
  return [...out];
}
