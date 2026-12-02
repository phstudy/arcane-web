// A raid's showcase scene behind its summary (content/raid-showcase.ts): the scene filmed by its camera (its lens, its
// clear colour, moved by its objects' idle motions), its animated models playing, and the objects of the raid's phase
// shown (`setPhase`). Time comes from the caller (seconds since the scene showed), so poses are testable without WebGL.
//
// A scene without a camera filming the screen (a non-sequential raid's: its cameras film only into render textures
// the summary's cards show) draws nothing on the screen: its canvas holds each render texture in a slot of its own
// (`filmSlots`), filmed by the scene's own cameras when a card's RawImage asks for it (`filmSources`), each through its
// camera's volumes. Its enemies are staged by their states (`enemyState`): the model's animation, the idle, selection and
// death effects, the defeat volume faded in (a first defeat plays its death, then fades the volume in after a delay,
// one queued defeat after another).
import * as THREE from "three";
import type { PostShaders } from "../content/post-shaders";
import type { RaidShowcaseData, RaidShowcasePart, ShowcaseEnemy } from "../content/raid-showcase";
import { buildArena, type Arena } from "./arena";
import { applyLens } from "./lens";
import { chainMatrix } from "./object-motions";
import { pipelines } from "./pipeline-assets";
import { UnityCamera } from "./unity-camera";
import { SCENE_CANVAS, UnityPost } from "./unity-post";
import { filmsIn } from "./scene-films";
import type { LiveImage } from "../ui/gl/renderer";
import type { RenderTextureSource } from "../ui/render-texture";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/**
 * Which of the phase-switched objects show for the raid's phase, as the phase groups switch them in order (each
 * group's objects show iff its phase is the raid's); `phase` null (no raid status) switches every group's objects off.
 */
export function switchedShown(data: Pick<RaidShowcaseData, "switched" | "phases">, phase: number | null): boolean[] {
  const shown = data.switched.map(() => true);
  for (const g of data.phases) for (const o of g.objects) shown[o] = phase !== null && g.phase === phase;
  return shown;
}

/** a render texture's place in the canvas holding them: pixels, rows from the top */
export interface FilmSlot {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** an enemy's state as the summary stages it (flags) */
export const ENEMY = { dead: 1, alive: 2, select: 4, deselect: 8, firstDeath: 16, idle: 32 } as const;

/** the model's animation state for an enemy state (the scene's states by name) */
export function enemyAnimState(flags: number): string {
  if (flags === ENEMY.dead) return "lobby_defeated";
  if (flags === (ENEMY.alive | ENEMY.select)) return "lobby_select";
  if (flags === (ENEMY.alive | ENEMY.deselect)) return "lobby_deselect";
  if (flags === ENEMY.firstDeath) return "lobby_death";
  if (flags === (ENEMY.alive | ENEMY.select | ENEMY.idle)) return "lobby_select_idle";
  return "lobby_idle";
}

/** the seconds a first defeat waits before its volume fades in, and the fade's length (the scene's death delay) */
export const DEATH_DELAY_S = 0.35;

/** how far into a span of `length` seconds `elapsed` seconds are (0..1) */
const share = (elapsed: number, length: number): number => (elapsed <= 0 ? 0 : elapsed >= length ? 1 : elapsed / length);

/** the widest canvas the slots are laid out in */
const MAX_WIDTH = 4096;

/** The render textures' slots: left to right at their own sizes, a new row when the next would pass 4096 pixels. */
export function filmSlots(targets: readonly { name: string; width: number; height: number }[]): { slots: FilmSlot[]; width: number; height: number } {
  const slots: FilmSlot[] = [];
  let x = 0;
  let y = 0;
  let row = 0;
  let width = 0;
  for (const t of targets) {
    if (x > 0 && x + t.width > MAX_WIDTH) {
      y += row;
      x = 0;
      row = 0;
    }
    slots.push({ name: t.name, x, y, w: t.width, h: t.height });
    x += t.width;
    row = Math.max(row, t.height);
    width = Math.max(width, x);
  }
  return { slots, width: Math.max(1, width), height: Math.max(1, y + row) };
}

/** a drawn object of a part, the part, and where the object is placed when nothing moves it */
interface Placed {
  object: THREE.Object3D;
  part: RaidShowcasePart;
  base: THREE.Matrix4;
}

export class RaidShowcaseWorld {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 1000);
  private renderer: THREE.WebGLRenderer | null = null;
  private pipeline: UnityCamera | null = null;
  private post: UnityPost | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: RaidShowcaseData | null = null;
  private placed: Placed[] = [];
  private shown: boolean[] = [];
  private size = { w: 1, h: 1 };
  /** a scene filming only into render textures: their slots in the canvas, the canvas as an image, the copy quad */
  private films: { slots: FilmSlot[]; image: LiveImage | null; at: number } | null = null;
  /** per-frame scratch */
  private readonly chain = new THREE.Matrix4();
  private readonly step = new THREE.Matrix4();
  private readonly rest = new THREE.Matrix4();
  /** the enemies' effects switched by their states (indices into the data's switched objects → shown) */
  private readonly effects = new Map<number, boolean>();
  /** queued first defeats (one after another), the one playing and when it began (scene seconds) */
  private readonly queue: ShowcaseEnemy[] = [];
  private playing: { enemy: ShowcaseEnemy; at: number } | null = null;
  /** defeat volumes fading in: the enemy and when its fade began (scene seconds) */
  private readonly fades: { enemy: ShowcaseEnemy; at: number }[] = [];
  /** the defeat volumes' weights as staged, by enemy */
  private readonly volumes = new Map<string, number>();
  /** the scene time last drawn (a queued defeat begins at it) */
  private now = 0;

  constructor(private readonly canvas: HTMLCanvasElement | null) {}

  private ensureRenderer(filming: boolean): THREE.WebGLRenderer | null {
    if (!this.canvas) return null;
    if (!this.renderer) {
      // filming render textures: the canvas is the textures the UI layer reads (its alpha kept as written, kept
      // after it is drawn: three/render-textures.ts)
      const options = filming ? { antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true } : SCENE_CANVAS;
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, ...options });
      this.renderer.setPixelRatio(1); // the canvas is sized in device pixels by the screen
      this.pipeline = new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
    }
    return this.renderer;
  }

  /** `post`: the pipeline's post-processing programs (null: the picture without post-processing) */
  show(data: RaidShowcaseData, post: PostShaders | null): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      const targets = data.camera ? [] : (data.arena.renderTargets ?? []);
      const renderer = this.ensureRenderer(targets.length > 0);
      this.arena?.dispose();
      this.arena = buildArena(data.arena);
      this.scene.add(this.arena.object3d);
      this.post?.dispose();
      this.post = renderer && data.arena.post && post ? new UnityPost(renderer, data.arena.post, post, pipelines.scene()) : null;
      this.post?.setSize(this.size.w, this.size.h);
      const clear = data.camera?.clearColor;
      // the camera's clear colour is a gamma colour, like everything the scene draws
      this.scene.background = new THREE.Color().setRGB(clear?.[0] ?? 0, clear?.[1] ?? 0, clear?.[2] ?? 0, THREE.SRGBColorSpace);
      this.placed = [];
      const byKind = { mesh: new Map<number, RaidShowcasePart>(), particles: new Map<number, RaidShowcasePart>(), model: new Map<number, RaidShowcasePart>() };
      for (const p of data.parts) byKind[p.kind].set(p.index, p);
      // the arena's own draws (its meshes' passes, its particle systems, its models' holders), not what is inside a model
      for (const o of this.arena.object3d.children) {
        const u = o.userData as { mesh?: number; particles?: number; model?: number };
        const part = u.mesh !== undefined ? byKind.mesh.get(u.mesh) : u.particles !== undefined ? byKind.particles.get(u.particles) : u.model !== undefined ? byKind.model.get(u.model) : undefined;
        if (!part) continue;
        if (o.matrixAutoUpdate) o.updateMatrix();
        o.matrixAutoUpdate = false;
        this.placed.push({ object: o, part, base: o.matrix.clone() });
      }
      this.effects.clear();
      this.queue.length = 0;
      this.playing = null;
      this.fades.length = 0;
      this.volumes.clear();
      this.setPhase(null);
      this.placeCamera(0);
      this.disposeFilms();
      if (targets.length) {
        const { slots, width, height } = filmSlots(targets);
        if (this.canvas) {
          this.canvas.width = width;
          this.canvas.height = height;
        }
        renderer?.setSize(width, height, false);
        this.films = { slots, image: this.canvas ? { canvas: this.canvas, width, height, version: 0 } : null, at: Number.NaN };
        // each camera runs its own volumes
        if (post) for (const f of filmsIn(this.scene)) f.usePost(post, pipelines.scene());
      }
      // the programs compile while the screen loads, not on its first frame
      if (renderer) void this.pipeline?.precompile(this.scene, this.camera, this.post);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  /** Shows the objects of the raid's phase (null: no raid status, every phase group's objects off). */
  setPhase(phase: number | null): void {
    if (!this.data) return;
    this.shown = switchedShown(this.data, phase);
    this.applyShown();
  }

  private applyShown(): void {
    for (const p of this.placed) p.object.visible = p.part.switched.every((i) => this.effects.get(i) ?? this.shown[i]);
  }

  /**
   * Stages enemy `definitionId` in state `flags` (ENEMY): its model's animation and its effects at once (the idle effect
   * while alive, the selection effect while selected, the death effect on a first defeat), a defeated one's volume
   * full at once; `queued` (a first defeat): after the defeats queued before it (each DEATH_DELAY_S after the one
   * before), its volume fading in over DEATH_DELAY_S from DEATH_DELAY_S after its death began.
   */
  enemyState(definitionId: string, flags: number, queued = false): void {
    const e = this.data?.enemies.find((x) => x.definitionId === definitionId);
    if (!e) return;
    if (queued) {
      this.queue.push(e);
      this.nextQueued();
      return;
    }
    this.stage(e, flags);
    if (flags & ENEMY.dead) this.setVolume(e, 1);
  }

  private stage(e: ShowcaseEnemy, flags: number): void {
    if (e.model >= 0) this.arena?.models[e.model]?.play(enemyAnimState(flags));
    const set = (i: number, on: boolean) => i >= 0 && this.effects.set(i, on);
    set(e.select, (flags & ENEMY.select) !== 0);
    set(e.idle, (flags & ENEMY.alive) !== 0);
    set(e.death, (flags & ENEMY.firstDeath) !== 0);
    this.applyShown();
  }

  private setVolume(e: ShowcaseEnemy, weight: number): void {
    if (!e.volume) return;
    this.volumes.set(e.definitionId, weight);
    for (const f of filmsIn(this.scene)) f.setVolumeWeight(e.volume, weight);
  }

  /** enemy `definitionId`'s defeat volume weight as staged (0 until staged) */
  defeatWeight(definitionId: string): number {
    return this.volumes.get(definitionId) ?? 0;
  }

  private nextQueued(at = this.now): void {
    if (this.playing) return;
    const e = this.queue.shift();
    if (!e) return;
    this.playing = { enemy: e, at };
    this.stage(e, ENEMY.firstDeath);
  }

  /** at time `t`: the playing defeat's volume starts fading in after its delay (and the next queued one plays), the
   *  fading volumes at their weight */
  private stepQueue(t: number): void {
    const p = this.playing;
    if (p && t - p.at >= DEATH_DELAY_S) {
      this.fades.push({ enemy: p.enemy, at: p.at + DEATH_DELAY_S });
      this.playing = null;
      this.nextQueued(p.at + DEATH_DELAY_S);
    }
    for (let i = this.fades.length - 1; i >= 0; i--) {
      const f = this.fades[i]!;
      const k = share(t - f.at, DEATH_DELAY_S);
      this.setVolume(f.enemy, k);
      if (k >= 1) this.fades.splice(i, 1);
    }
  }

  /** whether the scene's model `name` shows (tests) */
  modelShown(name: string): boolean {
    const m = this.arena?.models.find((x) => x.name === name);
    return m !== undefined && m.holder.visible;
  }

  /**
   * What each render texture of a scene filming only into them shows, by its name: its slot of the canvas, filmed by
   * the scene's cameras at `clock` (seconds since the scene showed) when a RawImage draws it, once per time. Empty for
   * a scene that films the screen.
   */
  filmSources(clock: () => number): Map<string, RenderTextureSource> {
    const f = this.films;
    const image = f?.image;
    if (!f || !image) return new Map();
    const refresh = () => {
      const t = clock();
      if (t === f.at) return;
      f.at = t;
      this.render(t);
    };
    return new Map(f.slots.map((s) => [s.name, { image, rect: { x: s.x, y: s.y, w: s.w, h: s.h }, refresh }]));
  }

  /** the render textures' slots (empty for a scene that films the screen) */
  get slots(): readonly FilmSlot[] {
    return this.films?.slots ?? [];
  }

  /** films each render texture with the scene's camera for it, straight into its slot of the canvas */
  private filmTargets(r: THREE.WebGLRenderer): void {
    const f = this.films!;
    const image = f.image!;
    this.scene.updateMatrixWorld();
    for (const films of filmsIn(this.scene))
      // three's viewport counts rows from the bottom
      f.slots.forEach((s, i) => films.filmToCanvas(r, this.scene, i, { x: s.x, y: image.height - s.y - s.h, w: s.w, h: s.h }));
    image.version++;
  }

  private disposeFilms(): void {
    this.films = null;
  }

  resize(w: number, h: number): void {
    if (this.films) return; // its canvas is its render textures' slots
    if (!w || !h || (w === this.size.w && h === this.size.h)) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.post?.setSize(w, h);
    applyLensOf(this.camera, this.data, w / h);
  }

  /** the camera where its motions have it at time `t` */
  private placeCamera(t: number): void {
    const c = this.data?.camera;
    if (!c) return;
    this.rest.compose(new THREE.Vector3(...c.position), new THREE.Quaternion().fromArray(c.quaternion).multiply(LOOK), new THREE.Vector3(1, 1, 1));
    this.camera.matrix.multiplyMatrices(chainMatrix(this.data!.motions, c.motions, t, this.chain, this.step), this.rest);
    this.camera.matrix.decompose(this.camera.position, this.camera.quaternion, this.camera.scale);
    this.camera.near = c.near;
    this.camera.far = c.far;
    applyLensOf(this.camera, this.data, this.size.w / this.size.h);
    this.camera.updateMatrixWorld(true);
  }

  /** Poses everything for time `t` (seconds since the scene showed) and draws. */
  render(t: number): void {
    const d = this.data;
    if (!d) return;
    this.now = t;
    this.stepQueue(t);
    for (const p of this.placed) if (p.part.motions.length) p.object.matrix.multiplyMatrices(chainMatrix(d.motions, p.part.motions, t, this.chain, this.step), p.base);
    this.placeCamera(t);
    this.arena?.setTime(t);
    if (this.renderer && d.camera) this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null, this.post);
    else if (this.renderer && this.films?.image) this.filmTargets(this.renderer);
  }

  dispose(): void {
    this.disposeFilms();
    this.arena?.dispose();
    this.arena = null;
    this.placed = [];
    this.post?.dispose();
    this.post = null;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}

function applyLensOf(camera: THREE.PerspectiveCamera, data: RaidShowcaseData | null, aspect: number): void {
  if (data?.camera) applyLens(camera, data.camera.lens, aspect);
}
