// A scene's own cameras filming into its render textures, as the engine draws them each frame before the screen's
// camera: each films the layers its culling mask names into its target, cleared to its background, and the scene's
// materials sample those targets (e.g. a board's fog of war is cut where a mask camera films the open rooms' discs).
// The screen's camera then draws only the layers the scene's main camera films (a scene that keeps layers for its
// mask cameras hides them from the screen). An object's layer is its renderer's (userData.layer); one without a layer
// (a model built apart, a particle system) counts as the default layer.
import * as THREE from "three";
import type { ArenaData, ArenaRenderTarget, ArenaViewCamera, CameraVolume } from "../content/arena";
import { postFromStack } from "../content/post-stack";
import type { PostShaders } from "../content/post-shaders";
import type { PipelineAsset } from "./pipeline-assets";
import { UnityPost } from "./unity-post";
import type { TransparentSort } from "./transparent-sort";
import { applyLens } from "./lens";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const HALF_TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** whether `mask` (a bit per layer) films an object of layer `layer` (none: the default layer) */
export const films = (mask: number, layer: number | undefined): boolean => ((mask >>> (layer ?? 0)) & 1) === 1;

/** A render target as the scene's materials sample it (clamped or repeated as its asset says). */
export function renderTarget(t: ArenaRenderTarget): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(t.width, t.height, { depthBuffer: true });
  rt.texture.name = t.name;
  rt.texture.colorSpace = THREE.NoColorSpace;
  rt.texture.wrapS = t.wrapU === "repeat" ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  rt.texture.wrapT = t.wrapV === "repeat" ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  return rt;
}

interface Film {
  camera: THREE.Camera;
  target: THREE.WebGLRenderTarget;
  mask: number;
  clear: readonly [number, number, number, number];
  /** the volumes whose post-processing it runs (empty: none) */
  volumes: readonly CameraVolume[];
  /** its post-processing as its volumes' weights are now (null: none yet, or rebuilt at its next film) */
  post: UnityPost | null;
}

const cameraOf = (c: ArenaViewCamera, aspect: number): THREE.Camera => {
  const s = c.orthographicSize;
  const cam = s != null ? new THREE.OrthographicCamera(-s * aspect, s * aspect, s, -s, c.near, c.far) : new THREE.PerspectiveCamera(c.fov, aspect, c.near, c.far);
  // a physical camera films what its sensor and gate fit show on the target's shape
  if (c.lens && cam instanceof THREE.PerspectiveCamera) applyLens(cam, c.lens, aspect);
  cam.position.set(...c.position);
  cam.quaternion.set(...c.quaternion).multiply(HALF_TURN);
  cam.updateMatrixWorld();
  return cam;
};

/** A scene's filming cameras and the layers its main camera films. */
export class SceneFilms {
  private readonly films: Film[];
  /** the layers the screen's camera draws (the scene's main camera's) */
  readonly viewMask: number;
  private readonly hidden: THREE.Object3D[] = [];
  private readonly clearColor = new THREE.Color();

  /** null when the scene has no camera filming into a render target */
  static of(data: Pick<ArenaData, "cameras" | "renderTargets">, targets: readonly THREE.WebGLRenderTarget[]): SceneFilms | null {
    const filming = data.cameras.filter((c) => c.target !== undefined && targets[c.target]);
    if (!filming.length) return null;
    // the screen's camera stands in for the scene's cameras that film the screen: their layers
    const screen = data.cameras.filter((c) => c.target === undefined);
    const viewMask = screen.length ? screen.reduce((m, c) => (m | (c.cullingMask ?? 0xffffffff)) >>> 0, 0) : 0xffffffff;
    // the engine films the cameras in their depth order
    const films = [...filming]
      .sort((a, b) => a.depth - b.depth)
      .map((c): Film => {
        const target = targets[c.target!]!;
        return { camera: cameraOf(c, target.width / target.height), target, mask: c.cullingMask ?? 0xffffffff, clear: c.clearColor ?? [0, 0, 0, 0], volumes: c.volumes ?? [], post: null };
      });
    return new SceneFilms(films, viewMask, targets);
  }

  private constructor(
    films: Film[],
    viewMask: number,
    /** the scene's render targets, in its order (a film is found by its target) */
    private readonly targetsOf: readonly THREE.WebGLRenderTarget[],
  ) {
    this.films = films;
    this.viewMask = viewMask;
  }

  /** the post-processing programs and pipeline asset the films with volumes run (null: films without post-processing) */
  private postPrograms: { shaders: PostShaders; asset: PipelineAsset } | null = null;
  /** the volumes' weights as set at run time (a volume's object → its weight; others keep theirs as placed) */
  private readonly weights = new Map<string, number>();

  /** Films into the canvas run their cameras' volumes with these programs (filmToCanvas). */
  usePost(shaders: PostShaders, asset: PipelineAsset): void {
    this.postPrograms = { shaders, asset };
    this.dropPosts(() => true);
  }

  /** A volume's weight now (as a script sets it): the films whose stack holds it run their post-processing again. */
  setVolumeWeight(node: string, weight: number): void {
    if (this.weights.get(node) === weight) return;
    this.weights.set(node, weight);
    this.dropPosts((f) => f.volumes.some((v) => v.node === node));
  }

  /** a volume's weight now */
  volumeWeight(v: CameraVolume): number {
    return this.weights.get(v.node) ?? v.weight;
  }

  private dropPosts(which: (f: Film) => boolean): void {
    for (const f of this.films)
      if (which(f)) {
        f.post?.dispose();
        f.post = null;
      }
  }

  /** a film's post-processing for its stack as weighted now (null: none) */
  private postOf(r: THREE.WebGLRenderer, f: Film, w: number, h: number): UnityPost | null {
    if (!this.postPrograms || !f.volumes.length) return null;
    if (!f.post) {
      const volume = postFromStack(f.volumes.map((v) => ({ overrides: v.overrides, weight: this.volumeWeight(v) * v.reach })));
      if (!volume) return null;
      f.post = new UnityPost(r, volume, this.postPrograms.shaders, this.postPrograms.asset);
    }
    f.post.setSize(w, h);
    return f.post;
  }

  /** the filming cameras, in filming order */
  get cameras(): THREE.Camera[] {
    return this.films.map((f) => f.camera);
  }

  /** Films every target (each camera its own layers of `scene`); the renderer's target and clear state are restored. */
  film(r: THREE.WebGLRenderer, scene: THREE.Scene, sort?: TransparentSort): void {
    const before = r.getRenderTarget();
    const autoClear = r.autoClear;
    const background = scene.background;
    const clear = r.getClearColor(new THREE.Color());
    const clearAlpha = r.getClearAlpha();
    r.autoClear = false;
    scene.background = null;
    try {
      for (const f of this.films) {
        this.cull(scene, f.mask);
        r.setRenderTarget(f.target);
        r.setClearColor(this.clearColor.setRGB(f.clear[0], f.clear[1], f.clear[2], THREE.NoColorSpace), f.clear[3]);
        r.clear();
        sort?.from(f.camera);
        r.render(scene, f.camera);
        this.uncull();
      }
    } finally {
      r.setRenderTarget(before);
      r.setClearColor(clear, clearAlpha);
      r.autoClear = autoClear;
      scene.background = background;
    }
  }

  /**
   * Films target `i`'s camera into a rect of the canvas instead of its target (a scene whose render textures another
   * context shows: its canvas holds them side by side): its layers, cleared to its background; `y` counts rows from the
   * bottom. The renderer's target, viewport and clear state are restored.
   */
  filmToCanvas(r: THREE.WebGLRenderer, scene: THREE.Scene, i: number, rect: { x: number; y: number; w: number; h: number }): void {
    const f = this.films.find((x) => x.target === this.targetsOf[i]);
    if (!f) return;
    const before = r.getRenderTarget();
    const autoClear = r.autoClear;
    const background = scene.background;
    const clear = r.getClearColor(new THREE.Color());
    const clearAlpha = r.getClearAlpha();
    r.autoClear = false;
    scene.background = null;
    const viewport = r.getViewport(new THREE.Vector4());
    try {
      const post = this.postOf(r, f, rect.w, rect.h);
      // with post-processing: the camera films into its post's target, which then draws into the slot
      r.setRenderTarget(post ? post.begin() : null);
      if (!post) {
        r.setViewport(rect.x, rect.y, rect.w, rect.h);
        r.setScissor(rect.x, rect.y, rect.w, rect.h);
        r.setScissorTest(true);
      }
      r.setClearColor(this.clearColor.setRGB(f.clear[0], f.clear[1], f.clear[2], THREE.NoColorSpace), f.clear[3]);
      r.clear();
      this.cull(scene, f.mask);
      r.render(scene, f.camera);
      this.uncull();
      if (post) {
        r.setRenderTarget(null);
        r.setViewport(rect.x, rect.y, rect.w, rect.h);
        r.setScissor(rect.x, rect.y, rect.w, rect.h);
        r.setScissorTest(true);
        post.finish();
      }
    } finally {
      r.setViewport(viewport);
      r.setScissorTest(false);
      r.setRenderTarget(before);
      r.setClearColor(clear, clearAlpha);
      r.autoClear = autoClear;
      scene.background = background;
    }
  }

  /** hides what `mask` does not film until uncull() (the screen's camera: viewMask) */
  cull(scene: THREE.Object3D, mask: number): void {
    scene.traverseVisible((o) => {
      const layer = o.userData.layer as number | undefined;
      if (o !== scene && !films(mask, layer) && ((o as THREE.Mesh).isMesh || layer !== undefined)) this.hidden.push(o);
    });
    for (const o of this.hidden) o.visible = false;
  }

  uncull(): void {
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
  }

  dispose(): void {
    this.uncull();
    this.dropPosts(() => true);
  }
}

/** the scene films of the arenas in `scene` (its direct children carrying them) */
export function filmsIn(scene: THREE.Scene): SceneFilms[] {
  const out: SceneFilms[] = [];
  for (const c of scene.children) {
    const f = c.userData.films as SceneFilms | undefined;
    if (f) out.push(f);
  }
  return out;
}
