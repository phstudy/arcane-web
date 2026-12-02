// The unit screens' 3D stage: the detail model on the view's marker, lit by the lights its prefab brings, filmed by the
// view's own cameras: its virtual cameras (the store start camera at the model's start pose, the target cameras at its
// target pose and angle) driven by the view's store timeline through its brain (src/cine), turned by dragging and
// turned back after a release. Time comes from the caller (`update(now)`, seconds), so the motion is testable with a
// fake clock.
// Unity values are left-handed; the stage mirrors them on x like the rest of the client (unity/skeleton.ts).
import * as THREE from "three";
import type { CamSetup, StageLight, UnitStage, V3 } from "../content/unit-stage";
import type { CanvasDepth, Matrix } from "../ui/layout";
import type { UiNode } from "../ui/tree";
import { DEFAULT_EASE, evaluate } from "../motion/ease";
import type { PrefabPart } from "../content/prefab-part";
import type { Lens } from "../unity/lens";
import { buildArena, type Arena } from "./arena";
import type { PostShaders } from "../content/post-shaders";
import { UnityPost } from "./unity-post";
import { BackdropTexture, type StageBackdrop } from "./stage-backdrop";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";
import { applyLens } from "./lens";
import { isPosed, onPose, frameStep } from "../motion/clock";
import { restartTier, stepTier, tierColours, tierMaterialColour, TIER_MATERIAL_COLOURS, type TierColours, type TierTween } from "./tier-colours";
import { ModelAnimator } from "./model-animator";
import type { Unit } from "./unit";
import { cubeTexture, UnityEnv, type UnityLight } from "./unity-material";
import type { ArenaData } from "../content/arena";
import type { CinematicData } from "../content/cinematic";
import { CameraRig } from "../cine/rig";
import { TimelinePlayer } from "../cine/timeline";
import { applyCameraState } from "../cine/three";

/** the view prefab's marker the model stands on: 3 in front of the camera, feet below its eye, turned to face it */
const MARKER_POSITION: V3 = [0, -1.08, 3];
const MARKER_EULER: V3 = [0, 180, 0];
const DEG = Math.PI / 180;
/** a Unity rotation (Euler degrees, applied z, x, y) */
const unityQuat = (e: V3) => new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0] * DEG, e[1] * DEG, e[2] * DEG, "YXZ"));
/** Unity → three: mirrored on x */
const mirrorQ = (q: THREE.Quaternion) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w);
const mirrorV = (v: V3) => new THREE.Vector3(-v[0], v[1], v[2]);
/** the light rig's own turn under the marker (the unit details view's) */
const LIGHTS_EULER: V3 = [0, 186.64, 0];
/** the ability upgrade view's light rig under its marker */
export const ABILITY_LIGHTS_EULER: V3 = [0, 180, 0];
/**
 * The views' cameras are physical, 36 × 24 mm, fit to fill the screen: on a screen wider than 3:2 the sensor's width
 * is the screen's, so the screen shows less height than the lens's field of view (the virtual cameras set that).
 */
export const STAGE_LENS: Lens = { fov: 70, physical: { aspect: 1.5, gate: "fill", shift: [0, 0] } };
/** the ability upgrade view's camera: its lens shifted a little sideways, 40° from its virtual camera */
export const ABILITY_LENS: Lens = { fov: 40, physical: { aspect: 1.5, gate: "fill", shift: [0.032, 0] } };

/**
 * The ability upgrade view's camera: its virtual camera stands at the model's place plus the model's store target
 * position, with the store target field of view (unturned), and stays there.
 */
export function stillCamera(stage: UnitStage): CameraPose {
  const base = stage.offset.position;
  const s = stage.camera.targetPos;
  return { position: [base[0] + s[0], base[1] + s[1], base[2] + s[2]], fov: stage.camera.targetFov, euler: [0, 0, 0] };
}
/**
 * A view's own fixed camera (a view without virtual cameras, e.g. the sorcerer stone view): the pose of its object at
 * `path` below the view's root, in the stage's space (the view's root is the stage's origin), unturned in the views
 * read so far; the field of view is the lens's. `local`: the camera's own place, turn and field of view in its parent
 * instead of its prefab's (the gear and sorcerer stone views set them from the model's stage component).
 */
export function viewCamera(data: CinematicData, lens: Lens, path = "World Space/Camera", local?: CamSetup): CameraPose | null {
  const nodes = data.rig.nodes;
  let at = 0;
  for (const name of path.split("/")) {
    const next = nodes.findIndex((n, i) => i > at && n.parent === at && n.name === name);
    if (next < 0) return null;
    at = next;
  }
  // compose up to (not including) the view's root
  const m = new THREE.Matrix4();
  const node = new THREE.Matrix4();
  for (let i = at; i > 0; i = nodes[i]!.parent) {
    const n = nodes[i]!;
    if (i === at && local) node.compose(new THREE.Vector3(...local.position), unityQuat(local.euler), new THREE.Vector3(1, 1, 1));
    else node.compose(new THREE.Vector3(...n.position), new THREE.Quaternion(...n.rotation), new THREE.Vector3(...n.scale));
    m.premultiply(node);
  }
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  m.decompose(p, q, new THREE.Vector3());
  const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
  return { position: [p.x, p.y, p.z], fov: local?.fov ?? lens.fov, euler: [e.x / DEG, e.y / DEG, e.z / DEG] };
}

/**
 * The gear view's model under its marker: the view resets the model's place under the marker and turns it by the
 * model's gear offset (UnitGearModelTransformOffset's rotation; its position and scale are not read), no turn without one.
 */
export function gearModelStage(stage: UnitStage): UnitStage {
  return { ...stage, offset: { position: [0, 0, 0], euler: stage.gearOffset?.euler ?? [0, 0, 0], scale: [1, 1, 1] } };
}

/** the stage's model marker in the view's space (Unity's): where it stands and its turn (x, y, z, w) */
export interface MarkerPose {
  position: V3;
  quaternion: [number, number, number, number];
}

/** the marker as the views' prefabs place it */
export const PREFAB_MARKER: MarkerPose = { position: MARKER_POSITION, quaternion: unityQuat(MARKER_EULER).toArray() as [number, number, number, number] };

/**
 * Transform.LookAt(target, up): the turn that points `from`'s forward (+z) at `target` with its up as close to the
 * world's up as it can be (Unity space).
 */
export function lookAtTurn(from: V3, target: V3): [number, number, number, number] {
  // in the mirrored (three) space three's lookAt builds the same frame (forward, up × forward, forward × right)
  const m = new THREE.Matrix4().lookAt(mirrorV(target), mirrorV(from), new THREE.Vector3(0, 1, 0));
  const q = mirrorQ(new THREE.Quaternion().setFromRotationMatrix(m));
  return [q.x, q.y, q.z, q.w];
}

/**
 * A camera pose `t` seconds into a tween of `seconds` from `from` to `to` (the sorcerer stone view's camera move:
 * DOLocalMove, DOLocalRotate and its field of view, the engine's default ease): each angle the short way round.
 */
export function tweenPose(from: CameraPose, to: CameraPose, t: number, seconds: number): CameraPose {
  const k = seconds > 0 ? evaluate(DEFAULT_EASE, Math.min(t, seconds), seconds) : 1;
  const lerp = (a: number, b: number) => a + (b - a) * k;
  const angle = (a: number, b: number) => {
    const d = ((((b - a) % 360) + 540) % 360) - 180;
    return a + d * k;
  };
  return {
    position: [lerp(from.position[0], to.position[0]), lerp(from.position[1], to.position[1]), lerp(from.position[2], to.position[2])],
    euler: [angle(from.euler[0], to.euler[0]), angle(from.euler[1], to.euler[1]), angle(from.euler[2], to.euler[2])],
    fov: lerp(from.fov, to.fov),
  };
}

/** the sorcerer stone and gear views' camera: its lens shifted sideways (the model stands left of the screen's centre) */
export const SIDE_STAGE_LENS: Lens = { fov: 70, physical: { aspect: 1.5, gate: "fill", shift: [0.28, 0] } };
/** the view scene's ambient light: flat, black (its RenderSettings) — the model's own three lights light it */
const AMBIENT: V3 = [0, 0, 0];

/** the card behind the unit and the platform, in the view's part under the marker: the tier colours light them */
const CARD_MESH = "Card";
const PLATFORM_MESH = "character_platform";

/** How a view lets the player turn its model: a drag turns it 1 / max(lag, 1) degrees per pixel; after a release it
 *  waits `wait` seconds, then turns back over `duration` seconds (the view's world space fields). */
export interface TurnFields {
  lag: number;
  wait: number;
  duration: number;
}

const TURN_FIELDS = "_serializedFields.WorldSpaceFields";

/** the model turn fields of the view at `root` (its world space fields), or null when it has none */
export function turnFields(root: UiNode): TurnFields | null {
  for (const c of root.components) {
    const n = c.numberRefs;
    const lag = n?.[`${TURN_FIELDS}.platformRotationLag`];
    if (lag === undefined) continue;
    return { lag, wait: n?.[`${TURN_FIELDS}.waitBeforeReset`] ?? 0, duration: n?.[`${TURN_FIELDS}.roationResetDuration`] ?? 0 };
  }
  return null;
}

/** the view's store cameras (its fields name them) and the director that blends them */
export const STORE_CAMERAS = { start: "VCamStore", target: "VCamTargetRot", targetNoTurn: "VCamTargetNoRot" } as const;
export const STORE_DIRECTOR = "DirectorStore";

const smoothstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/**
 * The model's turn about its up axis, in degrees (Unity's sense): dragging adds to it, a release turns it back to 0
 * after a short wait, eased (smoothstep), reaching 0 exactly at the end; a new drag stops a turn back where it is.
 */
export class ModelTurn {
  private angle = 0;
  private reset: { at: number; from: number; duration: number } | null = null;

  /** the pointer moved `dx` pixels right while dragging the stage of a view with these fields */
  drag(dx: number, now: number, f: TurnFields): void {
    this.angle = this.at(now);
    this.reset = null;
    this.angle += -dx / Math.max(f.lag, 1);
  }

  release(now: number, f: TurnFields): void {
    this.angle = this.at(now);
    this.reset = { at: now + f.wait, from: this.angle, duration: f.duration };
  }

  /** the turn at time `now` */
  at(now: number): number {
    const r = this.reset;
    if (!r) return this.angle;
    if (now <= r.at) return r.from;
    const t = r.duration > 0 ? (now - r.at) / r.duration : 1;
    if (t >= 1) {
      this.reset = null;
      this.angle = 0;
      return 0;
    }
    return r.from * (1 - smoothstep(t));
  }
}

export interface CameraPose {
  /** in the view's (Unity) space */
  position: V3;
  fov: number;
  /** Euler degrees */
  euler: V3;
}

/** The view's camera rig with its store timeline; the view's root is the stage's origin. */
export function storeRig(data: CinematicData): StoreRig {
  const rig = new CameraRig(data.rig);
  rig.nodes[0]!.position.set(0, 0, 0);
  rig.nodes[0]!.rotation.identity();
  const director = data.directors.find((d) => data.rig.nodes[d.node]?.name === STORE_DIRECTOR);
  return { rig, data, store: director ? new TimelinePlayer(director, rig, data.clips) : null };
}
export interface StoreRig {
  rig: CameraRig;
  data: CinematicData;
  store: TimelinePlayer | null;
}

/**
 * The view sets its store cameras from the model's values: the start camera at the model's own offset plus its start
 * position, with its start field of view; both target cameras at the offset plus the target position, with the target
 * field of view, the turning one turned by the target angle.
 */
export function placeStoreCameras(r: StoreRig, stage: UnitStage): void {
  const base = stage.offset.position;
  const place = (name: string, at: V3, fov: number, euler: V3 | null) => {
    const cam = r.data.rig.cameras.find((c) => c.name === name);
    if (!cam) return;
    const node = r.rig.nodes[cam.node]!;
    node.position.set(base[0] + at[0], base[1] + at[1], base[2] + at[2]);
    if (euler) node.rotation.setFromEuler(new THREE.Euler(euler[0] * DEG, euler[1] * DEG, euler[2] * DEG, "YXZ"));
    const lens = r.rig.lensOf(cam.node);
    if (lens) lens.fov = fov;
  };
  place(STORE_CAMERAS.start, stage.camera.startPos, stage.camera.startFov, null);
  place(STORE_CAMERAS.target, stage.camera.targetPos, stage.camera.targetFov, stage.camera.targetEuler);
  place(STORE_CAMERAS.targetNoTurn, stage.camera.targetPos, stage.camera.targetFov, null);
}


/**
 * The model's lights as its prefab rigs them under the marker, in the original's space: the directional light (the
 * main light), the point and the spot light. `rigEuler`: the light rig's turn under the marker (the view's).
 */
export function stageLights(stage: UnitStage, rigEuler: V3 = LIGHTS_EULER, marker: MarkerPose = PREFAB_MARKER): UnityLight[] {
  const ls = stage.lights;
  if (!ls) return [];
  // a light's place in the view's space: the marker, then the rig, then its own
  const rig = new THREE.Quaternion(...marker.quaternion).multiply(unityQuat(rigEuler));
  const forward = (l: StageLight): [number, number, number] => new THREE.Vector3(0, 0, 1).applyQuaternion(rig.clone().multiply(unityQuat(l.euler))).toArray(); // a light shines along its +z
  const position = (l: StageLight): [number, number, number] => new THREE.Vector3(...l.position).applyQuaternion(rig).add(new THREE.Vector3(...marker.position)).toArray();
  const light = (l: StageLight, type: number): UnityLight => ({
    type,
    color: [l.color[0] * l.intensity, l.color[1] * l.intensity, l.color[2] * l.intensity],
    position: position(l),
    forward: forward(l),
    range: l.range ?? 10,
    spotAngle: l.angle ?? 30,
    innerSpotAngle: l.innerAngle ?? null,
    cullingMask: -1,
  });
  return [light(ls.directional, 1), light(ls.point, 2), light(ls.spot, 0)];
}

/** the step a replay plays in */
const FRAME = 1 / 30;

/** The idle a detail model plays on the stage: its store idle, else any idle, else its first clip. */
export function stageIdleClip(names: readonly string[]): string | undefined {
  return names.find((n) => /(^|_)store_idle$/i.test(n)) ?? names.find((n) => /store_idle/i.test(n)) ?? names.find((n) => /idle/i.test(n)) ?? names[0];
}

/**
 * Where `camera` (its world matrix current) sees a world space canvas facing it unturned, on a picture of `size`
 * pixels: its rect space (canvas units, y up, origin at its pivot) mapped to pixels (y down) by its plane's projection
 * at its pivot, and its plane's depth for its parts standing off it (layout.ts CanvasDepth). `canvas`: its pivot's
 * place in Unity's space and the world units one canvas unit spans.
 */
export function filmCanvas(camera: THREE.Camera, size: { width: number; height: number }, canvas: { position: V3; scale: number }): { toScreen: Matrix; depth: CanvasDepth } {
  const pixel = (p: THREE.Vector3) => {
    const v = p.project(camera);
    return { x: (v.x * 0.5 + 0.5) * size.width, y: (0.5 - v.y * 0.5) * size.height };
  };
  const [x, y, z] = canvas.position;
  const o = pixel(new THREE.Vector3(-x, y, z));
  // a canvas unit along its x (Unity's +x is three's −x) and along its y
  const ux = pixel(new THREE.Vector3(-(x + canvas.scale), y, z));
  const uy = pixel(new THREE.Vector3(-x, y + canvas.scale, z));
  const depth = new THREE.Vector3(-x, y, z).applyMatrix4(camera.matrixWorldInverse).z * -1;
  // the view's axis: a point straight ahead of the camera
  const ahead = new THREE.Vector3(0, 0, -depth).applyMatrix4(camera.matrixWorld);
  return { toScreen: [ux.x - o.x, ux.y - o.y, uy.x - o.x, uy.y - o.y, o.x, o.y], depth: { centre: pixel(ahead), depth, unit: canvas.scale } };
}

/**
 * How `camera` (its projection current) sees a screen space camera canvas whose plane stands `planeDistance` in front
 * of it, on a picture of `size` pixels: the screen point its view's axis goes through (the lens shift moves it off the
 * middle), the plane's depth, and the world units one screen pixel spans there (layout.ts CanvasDepth). The canvas
 * covers the picture on its plane; its parts standing off the plane show nearer or farther.
 */
export function screenCanvasDepth(camera: THREE.Camera, size: { width: number; height: number }, planeDistance: number): CanvasDepth {
  const pixel = (x: number, y: number) => {
    const v = new THREE.Vector3(x, y, -planeDistance).applyMatrix4(camera.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * size.width, y: (0.5 - v.y * 0.5) * size.height };
  };
  const centre = pixel(0, 0);
  // one world unit up the plane, in pixels
  const up = pixel(0, 1);
  return { centre, depth: planeDistance, unit: 1 / Math.abs(centre.y - up.y) };
}

/** a point following a view's scroll: its screen point when the scroll started (share of the screen's width and
 *  height, y up) and its depth in front of the camera */
interface ParallaxStart {
  x: number;
  y: number;
  depth: number;
}

/** where a view's prefab root stands as the view is made (engine space): the place and turn its instance keeps */
export interface ViewRoot {
  position: V3;
  rotation: [number, number, number, number];
}

/** the view's root as its prefab has it (the first node of its cinematic data) */
export function viewRoot(data: CinematicData): ViewRoot {
  const n = data.rig.nodes[0];
  return n ? { position: n.position, rotation: n.rotation } : { position: [0, 0, 0], rotation: [0, 0, 0, 1] };
}

/** the root's place and turn as a matrix (engine space); null when it stands at the origin unturned */
function rootMatrix(r: ViewRoot): THREE.Matrix4 | null {
  const [x, y, z, w] = r.rotation;
  if (r.position.every((v) => v === 0) && x === 0 && y === 0 && z === 0) return null;
  return new THREE.Matrix4().compose(new THREE.Vector3(...r.position), new THREE.Quaternion(x, y, z, w).normalize(), new THREE.Vector3(1, 1, 1));
}

export class UnitDetailsStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 5000);
  private readonly marker = new THREE.Group();
  /** the marker's place now (it follows a view's scroll in the gear view) */
  private markerPose: MarkerPose = PREFAB_MARKER;
  /** the view's part under the marker, moved as the marker moved from its prefab place */
  private readonly markerPart = new THREE.Group();
  /** the marker following a view's scroll: its screen point when the scroll started (share of the screen's width and
   *  height, y up, and its depth in front of the camera) and whether it turns to the camera */
  private parallaxStart: (ParallaxStart & { lookAt: boolean }) | null = null;
  /** the fixed camera's move to a new pose (seconds into it) */
  private cameraMove: { from: CameraPose; to: CameraPose; seconds: number; t: number } | null = null;
  private model: { unit: Unit; stage: UnitStage; base: THREE.Quaternion; since: number | null; anim: ModelAnimator } | null = null;
  readonly turn = new ModelTurn();
  private last: number | null = null;
  /** the stage's own 3D parts: what stands under the marker (placed in the view's space), the tier effect (on the marker) */
  private parts: { marker: Arena | null; effect: Arena | null } = { marker: null, effect: null };
  /** the view's celebration effect (its level up particles in the view's space) and when it last started playing */
  private celebration: { arena: Arena; since: number | null } | null = null;
  /** what the original's programs read on this stage: the model's lights, the view's (black) ambient, time */
  readonly env = new UnityEnv();
  /** the view's post-processing (its global volume, which the stage's camera runs) */
  private post: UnityPost | null = null;
  /** draws the stage as the unit screens' pipeline draws its camera */
  private readonly pipeline: UnityCamera;
  private size = { width: 0, height: 0 };
  /** the tier colours the stage's handler holds (tier-colours.ts), and the shown effect's tween */
  private tier = tierColours();
  private tierTween: TierTween | null = null;
  /** the tier colours as the shown effect started (a posed replay plays the pulse again from there) */
  private tierStart: TierColours = tierColours();
  /** the lens's field of view the projection was last set for (null: set it again) */
  private lensFov: number | null = null;

  private aspect = 1;
  /** the view's cameras and store timeline (null: the camera holds the model's target pose) */
  private rig: StoreRig | null = null;
  /** the store timeline waits for the model's idle */
  private storePending = false;
  /** a view's own fixed camera (viewCamera), in place of the store cameras */
  private fixed: CameraPose | null = null;
  private readonly halfTurn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

  /**
   * `lens`: the view camera's lens (the camera's poses set its field of view); `still`: the camera holds the model's
   * still pose (stillCamera: the ability upgrade view) instead of the store camera's move.
   */
  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly lens: Lens = STAGE_LENS,
    private readonly still = false,
  ) {
    // transparent: the view's 2D background shows through
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: pipelines.ui().msaa > 1, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.pipeline = new UnityCamera(this.renderer, pipelines.ui);
    this.markerPart.matrixAutoUpdate = false;
    this.scene.add(this.marker, this.markerPart);
    this.placeMarker(PREFAB_MARKER);
    this.env.setFlatAmbient(AMBIENT, 1);
    this.unpose = onPose((seconds) => this.replay(seconds));
  }

  private readonly unpose: () => void;
  /** the seconds the clock is posed at (while it is) */
  private posedAt = 0;
  private sceneCube: THREE.CubeTexture | null = null;

  /**
   * The view's scene under the stage (its RenderSettings): its flat ambient and its reflection (the scene's default
   * reflection cube at its intensity, decoded as the mobile "double LDR"), which the models' reflections decode with;
   * and its light probes, which light the renderers blending them where they stand in the world: the view stands where
   * its prefab's root puts it (`root`, viewRoot; null: at the origin, unturned), the stage's space being the root's.
   */
  setScene(data: ArenaData, root: ViewRoot | null): void {
    const e = data.environment;
    const t = e.reflection.texture >= 0 ? data.textures[e.reflection.texture] : undefined;
    this.sceneCube?.dispose();
    this.sceneCube = t?.cube ? cubeTexture(t) : null;
    this.env.setFlatAmbient(e.ambientColor, e.reflection.intensity);
    this.env.probes = data.lightProbes ? { set: data.lightProbes, frame: root && rootMatrix(root) } : null;
    this.env.reflection = this.sceneCube;
    this.env.reflectionHDR.set(2 * e.reflection.intensity, 1, 0, 0);
  }

  /** Lights the stage for `stage`'s model (its rig turned by `rigEuler`); the model is built with the stage's env. */
  light(stage: UnitStage, rigEuler: V3 = LIGHTS_EULER): UnityEnv {
    this.lit = { stage, rigEuler };
    this.env.setLights(stageLights(stage, rigEuler, this.markerPose));
    return this.env;
  }

  /** the model's lights the stage was lit with (lit again when the marker moves: their rig stands under it) */
  private lit: { stage: UnitStage; rigEuler: V3 } | null = null;

  /** Puts the model marker (and what stands under it) at `pose` in the view's space. */
  placeMarker(pose: MarkerPose): void {
    this.markerPose = pose;
    this.marker.position.copy(mirrorV(pose.position));
    this.marker.quaternion.copy(mirrorQ(new THREE.Quaternion(...pose.quaternion)));
    this.marker.updateMatrix();
    const prefab = new THREE.Matrix4().compose(mirrorV(PREFAB_MARKER.position), mirrorQ(new THREE.Quaternion(...PREFAB_MARKER.quaternion)), new THREE.Vector3(1, 1, 1));
    this.markerPart.matrix.copy(this.marker.matrix).multiply(prefab.invert());
    this.markerPart.matrixWorldNeedsUpdate = true;
    if (this.lit) this.env.setLights(stageLights(this.lit.stage, this.lit.rigEuler, pose));
  }

  /** What the view's camera films behind the model (a canvas of the view, drawn as the scene's background); null: none. */
  setBackdrop(backdrop: StageBackdrop | null): void {
    this.backdrop?.dispose();
    this.backdrop = backdrop ? new BackdropTexture(backdrop) : null;
    if (!backdrop) this.scene.background = null;
  }

  private backdrop: BackdropTexture | null = null;

  /**
   * The view's world space canvas (the gear view's background): its pivot's place in the view's space (Unity's) and its
   * scale (world units per canvas unit); it faces the camera unturned. null: none.
   */
  setWorldCanvas(canvas: { position: V3; scale: number } | null): void {
    this.worldCanvas = canvas;
    this.canvasStart = null;
  }

  private worldCanvas: { position: V3; scale: number } | null = null;
  /** the world canvas following the view's scroll: its screen point when the scroll started */
  private canvasStart: ParallaxStart | null = null;

  /** where `world` (three's space) shows with the camera as it is now: share of the screen, y up, and its depth */
  private screenStart(world: THREE.Vector3): ParallaxStart {
    const ndc = world.clone().project(this.camera);
    const depth = world.clone().applyMatrix4(this.camera.matrixWorldInverse).z * -1;
    return { x: (ndc.x + 1) / 2, y: (ndc.y + 1) / 2, depth };
  }

  /** Camera.ScreenToWorldPoint: the point at `p`'s screen point moved `dx`, `dy` pixels (y up), at its depth (three's space) */
  private screenToWorld(p: ParallaxStart, dx: number, dy: number): THREE.Vector3 {
    const ndc = new THREE.Vector3(((p.x * this.size.width + dx) / this.size.width) * 2 - 1, ((p.y * this.size.height + dy) / this.size.height) * 2 - 1, 0.5);
    const dir = ndc.unproject(this.camera).sub(this.camera.position).normalize();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    return this.camera.position.clone().addScaledVector(dir, p.depth / dir.dot(forward));
  }

  /**
   * The marker (and the world canvas) follow the view's scroll content from here (the gear view's scroll parallax):
   * their screen points with the camera as it is now are where they start; `lookAt`: the marker turns to face the
   * camera wherever the scroll puts it (the world canvas does not turn).
   */
  startParallax(lookAt: boolean): void {
    this.applyCamera(0);
    this.camera.updateMatrixWorld();
    this.parallaxStart = { ...this.screenStart(mirrorV(this.markerPose.position)), lookAt };
    this.canvasStart = this.worldCanvas ? this.screenStart(mirrorV(this.worldCanvas.position)) : null;
  }

  /**
   * The view's scroll content moved `dx`, `dy` screen pixels (y up) from where it started: the marker and the world
   * canvas go to their start screen points moved as much, at their depths, with the camera as it is now
   * (Camera.ScreenToWorldPoint), and the marker turns to the camera when it looks at it: Transform.LookAt a point at
   * the camera's x and z and its own height (the view's scroll handler builds the target so), a turn about the up axis
   * only.
   */
  parallax(dx: number, dy: number): void {
    const p = this.parallaxStart;
    if (!p || !this.size.width) return;
    this.applyCamera(0);
    this.camera.updateMatrixWorld();
    const world = this.screenToWorld(p, dx, dy);
    const position: V3 = [-world.x, world.y, world.z];
    const camera = this.camera.position;
    const quaternion = p.lookAt ? lookAtTurn(position, [-camera.x, position[1], camera.z]) : this.markerPose.quaternion;
    this.placeMarker({ position, quaternion });
    if (this.canvasStart && this.worldCanvas) {
      const c = this.screenToWorld(this.canvasStart, dx, dy);
      this.worldCanvas = { ...this.worldCanvas, position: [-c.x, c.y, c.z] };
    }
  }

  /**
   * Where the camera sees the world canvas now (null: none, or no size yet): its rect space (canvas units, y up, origin
   * at its pivot) mapped to the stage's pixels (y down) by its plane's projection at its pivot, and its plane's depth
   * for its parts standing off it (layout.ts CanvasDepth).
   */
  filmedCanvas(): { toScreen: Matrix; depth: CanvasDepth } | null {
    if (!this.worldCanvas || !this.size.width) return null;
    this.applyCamera(0);
    this.camera.updateMatrixWorld();
    return filmCanvas(this.camera, this.size, this.worldCanvas);
  }

  /** How the camera sees a screen space camera canvas at `planeDistance` (null: no size yet): screenCanvasDepth. */
  canvasDepth(planeDistance: number): CanvasDepth | null {
    if (!this.size.width) return null;
    this.applyCamera(0);
    return screenCanvasDepth(this.camera, this.size, planeDistance);
  }

  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    if (width !== this.size.width || height !== this.size.height) this.post?.setSize(width, height);
    this.size = { width, height };
    this.aspect = width / height;
    this.lensFov = null;
    this.applyCamera(0);
  }

  /**
   * The stage around the model: `marker` the view's part under its model marker (its own placement kept), `effect`
   * the unit's tier effect prefab, which stands on the marker. Each replaces (and disposes) the one shown before; null
   * leaves it out.
   */
  setPart(which: "marker" | "effect", data: PrefabPart | null, post: PostShaders | null = null): void {
    this.parts[which]?.dispose();
    const a = data ? buildArena(data, this.env) : null;
    this.parts[which] = a;
    if (a) (which === "marker" ? this.markerPart : this.marker).add(a.object3d);
    if (which === "effect") {
      this.tierTween = data?.tierTween ?? null;
      if (this.tierTween) restartTier(this.tier, this.tierTween);
      this.tierStart = { ...this.tier };
      if (this.tierTween) stepTier(this.tier, this.tierTween, 0);
    }
    if (which === "marker") {
      this.post?.dispose();
      // drawn as the unit screens' pipeline asset says (multisampling, dynamic range, render scale)
      this.post = data?.post && post ? new UnityPost(this.renderer, data.post, post, pipelines.ui()) : null;
      if (this.size.width) this.post?.setSize(this.size.width, this.size.height);
    }
    this.applyTier();
  }

  /** The view's celebration effect (a part in the view's space, still until played); null: none. */
  setCelebrationEffect(data: PrefabPart | null): void {
    this.celebration?.arena.dispose();
    this.celebration = data ? { arena: buildArena(data, this.env), since: null } : null;
    if (this.celebration) this.scene.add(this.celebration.arena.object3d);
  }

  /** Plays the celebration effect from its start (as a particle system's Play starts it again). */
  playCelebrationEffect(): void {
    if (this.celebration) this.celebration.since = this.env.time;
  }

  /** the tier colours on the card's glow and the platform's emission (their programs' material properties) */
  /** the tier colours the stage's handler holds now and the shown effect's tween (null: no tier effect shown) */
  tierState(): { colours: TierColours; tween: TierTween } | null {
    return this.tierTween ? { colours: this.tier, tween: this.tierTween } : null;
  }

  private applyTier(): void {
    if (!this.tierTween) return;
    const [r, g, b, a] = this.tier.card;
    for (const m of this.parts.marker?.materialsOf(CARD_MESH) ?? []) {
      m.uniforms.uEmissionColor?.value.set(r, g, b);
      m.uniforms._EmmisiveColor?.value.set(r, g, b, a);
    }
    const p = this.tier.platform;
    for (const m of this.parts.marker?.materialsOf(PLATFORM_MESH) ?? []) m.uniforms._EmissiveColor?.value.set(p[0], p[1], p[2], p[3]);
    // the effect's own meshes take their colours as it fades in
    for (const { mesh, color } of this.tierTween.materials ?? []) {
      const c = tierMaterialColour(this.tier, color);
      for (const o of this.parts.effect?.object3d.children ?? []) {
        if (o.userData.mesh !== mesh || !(o instanceof THREE.Mesh)) continue;
        const uniforms = (o.material as THREE.ShaderMaterial).uniforms;
        const name = TIER_MATERIAL_COLOURS.find((n) => uniforms[n]);
        if (name) (uniforms[name]!.value as THREE.Vector4).set(c[0], c[1], c[2], c[3]);
      }
    }
  }

  /** the arcane circle's colour the tier colours give the view now (null: no tier effect shown) */
  tierArcane(): [number, number, number, number] | null {
    return this.tierTween ? [...this.tier.arcane] : null;
  }

  /**
   * The view's cameras and timelines (Assets.cinematic of the view's prefab): its store cameras are placed for each
   * model, and its store timeline plays once the model idles.
   */
  /** The view films with its own fixed camera (no store cameras): `pose` from viewCamera; `seconds`: it moves there
   *  from where it is over that long (the sorcerer stone view's tween), else it is there at once. */
  setViewCamera(pose: CameraPose, seconds = 0): void {
    this.cameraMove = seconds > 0 && this.fixed ? { from: this.fixed, to: pose, seconds, t: 0 } : null;
    this.fixed = pose;
    this.rig = null;
    this.applyCamera(0);
  }

  setCinematic(data: CinematicData): void {
    this.rig = storeRig(data);
    if (this.model) placeStoreCameras(this.rig, this.model.stage);
  }

  /** Puts a model on the marker (the previous one is disposed); the camera starts its move once `idle()` is called. */
  show(unit: Unit, stage: UnitStage): void {
    this.clear();
    const o = unit.object3d;
    o.position.copy(mirrorV(stage.offset.position));
    const base = mirrorQ(unityQuat(stage.offset.euler));
    o.quaternion.copy(base);
    o.scale.fromArray(stage.offset.scale);
    this.marker.add(o);
    // the model's programs compile now, not on the first frame it shows
    void this.pipeline.precompile(this.scene, this.camera, this.post);
    // the model's own controller: its store intro, then its store idle
    this.model = { unit, stage, base, since: null, anim: new ModelAnimator(unit, stageIdleClip([...unit.clips.keys()])) };
    if (this.rig) placeStoreCameras(this.rig, stage);
    this.applyCamera(0);
  }

  /** The model's idle plays from `now`: the store timeline plays from here. */
  idle(now: number): void {
    if (!this.model) return;
    this.model.since = now;
    this.rig?.store?.play();
  }

  /**
   * After a level up: the store timeline stops (the brain eases back to the start camera) and plays again once the
   * model idles again.
   */
  zoomStoreCamIn(): void {
    if (!this.rig?.store) return;
    this.rig.store.stop();
    this.storePending = true;
  }

  get hasModel(): boolean {
    return this.model !== null;
  }

  /** the pointer dragged the stage `dx` pixels right, on a view with these turn fields */
  drag(dx: number, now: number, f: TurnFields): void {
    this.turn.drag(dx, now, f);
  }

  release(now: number, f: TurnFields): void {
    this.turn.release(now, f);
  }

  private applyCamera(dt: number, now = this.last ?? 0): void {
    if (this.cameraMove) this.cameraMove.t += dt;
    if (!this.model && !this.fixed) return;
    if (this.model && this.rig && !this.still && !this.fixed) {
      const state = this.rig.rig.update(dt, now, this.aspect);
      applyCameraState(state, this.camera, this.lens, this.aspect);
      return;
    }
    const move = this.cameraMove;
    const pose: CameraPose = move ? tweenPose(move.from, move.to, move.t, move.seconds) : (this.fixed ?? stillCamera(this.model!.stage));
    this.camera.position.copy(mirrorV(pose.position));
    // a Unity camera looks along its +z; three's along its -z: turn half round after mirroring
    this.camera.quaternion.copy(mirrorQ(unityQuat(pose.euler)).multiply(this.halfTurn));
    if (this.lensFov !== pose.fov) {
      this.lensFov = pose.fov;
      applyLens(this.camera, this.lens, this.aspect, pose.fov);
    }
  }

  /** Advances to `now` (seconds) and draws. */
  update(now: number): void {
    const dt = this.last === null || isPosed() ? 0 : frameStep(now - this.last);
    this.last = now;
    this.step(dt, now);
    // time-driven drawing (shaders, particles) reads the posed time while the motion clock is posed
    const time = isPosed() ? this.posedAt : now;
    this.env.deltaTime = Math.max(1e-4, time - this.env.time);
    this.env.time = time;
    this.parts.marker?.setTime(time);
    this.parts.effect?.setTime(time);
    const c = this.celebration;
    if (c) c.arena.setTime(time, undefined, () => (c.since === null ? null : time - c.since));
    this.backdrop?.apply(this.scene);
    this.pipeline.render(this.scene, this.camera, this.env, this.post);
  }

  /** the model's animation, its store timeline and the camera `dt` seconds on, at time `now` */
  private step(dt: number, now: number): void {
    if (this.tierTween) {
      stepTier(this.tier, this.tierTween, dt);
      this.applyTier();
    }
    const m = this.model;
    if (!m) return;
    m.anim.update(dt);
    // Unity turns about the model's up axis by the angle; mirrored on x, the angle's sense flips
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -this.turn.at(now) * DEG);
    m.unit.object3d.quaternion.copy(m.base).multiply(turn);
    if (this.storePending && m.since !== null) {
      // the model idles (no celebration sequence is played on it): the store timeline plays again
      this.storePending = false;
      this.rig?.store?.play();
    } else this.rig?.store?.update(dt);
    this.applyCamera(dt, now);
  }

  /** The motion clock is posed (a picture compared run to run): the model, its timeline and the camera played again
   *  from the start for `seconds`, so they are where they are that long after the model began, not where this run's
   *  frames happened to put them. */
  private replay(seconds: number): void {
    const m = this.model;
    if (!m) return;
    m.anim.restart(0);
    if (this.cameraMove) this.cameraMove.t = 0;
    this.tier = { ...this.tierStart };
    if (m.since !== null) this.storePending = true;
    this.posedAt = seconds;
    const now = this.last ?? 0;
    for (let t = 0; t < seconds; t += FRAME) this.step(Math.min(FRAME, seconds - t), now + t);
  }

  private clear(): void {
    if (!this.model) return;
    this.model.unit.dispose();
    this.model = null;
  }

  dispose(): void {
    this.unpose();
    this.clear();
    this.setPart("marker", null);
    this.setPart("effect", null);
    this.setCelebrationEffect(null);
    this.post?.dispose();
    this.post = null;
    this.pipeline.dispose();
    this.sceneCube?.dispose();
    this.backdrop?.dispose();
    this.renderer.dispose();
    // the browser keeps only a few WebGL contexts: give this one back now, not when the canvas is collected
    this.renderer.forceContextLoss();
  }
}
