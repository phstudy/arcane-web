// A camera drawn as the render pipeline draws it (URP 10's forward renderer): the main light's shadow map from the
// shader's shadow caster passes, the camera's depth texture when a program reads it, then the scene, and the camera's
// post-processing (three/unity-post.ts). The pipeline asset (the game's quality setting) decides shadow resolution,
// distance and bias, multisampling and whether the depth texture is copied after the opaque objects (no
// multisampling) or drawn by a depth prepass of the shaders' depth passes (multisampled target), and the camera target's
// render scale (a camera without post-processing then draws its canvas at that share of its pixels, stretched to its
// size). The asset is read each frame: a change of the graphics level shows at once.
//
// Each frame walks the visible scene once into reused arrays and swaps materials in place: nothing is allocated per
// frame. Shadow and depth passes come from the meshes' `cameraPasses` (unity-material.ts setCameraPasses).
import * as THREE from "three";
import { filmsIn } from "./scene-films";
import { TransparentSort } from "./transparent-sort";
import type { UnityPost } from "./unity-post";
import type { CameraPasses, UnityEnv } from "./unity-material";
import type { PipelineAsset } from "./pipeline-assets";

export type { PipelineAsset } from "./pipeline-assets";

const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
/** maps clip space to the shadow map's texture space (x, y and depth from [-1, 1] to [0, 1]) */
const TEXTURE_SCALE_BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const isDrawn = (o: THREE.Object3D): boolean => (o as THREE.Mesh).isMesh === true || (o as THREE.Line).isLine === true || (o as THREE.Points).isPoints === true;

/**
 * The bounding sphere of the camera's view between its near plane and `distance` (three.js world space): the sphere
 * a directional light's single shadow cascade covers.
 */
export function frustumSphere(camera: THREE.Camera, distance: number, out: THREE.Sphere): THREE.Sphere {
  const p = camera.projectionMatrix.elements;
  const persp = (camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
  const near = (camera as THREE.PerspectiveCamera).near;
  // half extents of the view at depth 1 (perspective) or fixed (orthographic)
  const hx = 1 / p[0]!;
  const hy = 1 / p[5]!;
  const k2 = hx * hx + hy * hy;
  let z: number;
  let r2: number;
  if (persp) {
    // the centre on the view axis equally far from a near corner and a far corner
    const n = near;
    const f = distance;
    z = Math.min(f, Math.max(n, ((f * f - n * n) * (1 + k2)) / (2 * (f - n))));
    if (f - n < 1e-6) z = n;
    const dn = (z - n) * (z - n) + n * n * k2;
    const df = (f - z) * (f - z) + f * f * k2;
    r2 = Math.max(dn, df);
  } else {
    z = (near + distance) / 2;
    r2 = ((distance - near) / 2) ** 2 + k2;
  }
  out.center.set(0, 0, -z).applyMatrix4(camera.matrixWorld);
  out.radius = Math.sqrt(r2);
  return out;
}

/** Draws scenes the way the pipeline draws a camera (one per canvas / renderer). */
export class UnityCamera {
  private readonly drawn: THREE.Object3D[] = [];
  private readonly saved: (THREE.Material | THREE.Material[])[] = [];
  private readonly savedVisible: boolean[] = [];
  private readonly collect = (o: THREE.Object3D): void => void (isDrawn(o) && this.drawn.push(o));
  private shadowTarget: THREE.WebGLRenderTarget | null = null;
  private depthTarget: THREE.WebGLRenderTarget | null = null;
  private readonly shadowCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  private readonly sphere = new THREE.Sphere();
  private readonly v = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly size = new THREE.Vector2();
  /** the pipeline's order of transparent objects (by queue, then back to front by bounds distance and sorting fudge) */
  private readonly sort = new TransparentSort();

  /** the shadow map's size it was made at */
  private shadowRes = 0;

  /** `pipeline`: the pipeline asset to draw with, read each frame (pipeline-assets.ts) */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly pipeline: () => PipelineAsset,
  ) {}

  /** the pipeline asset drawn with now */
  get asset(): PipelineAsset {
    return this.pipeline();
  }

  /**
   * Draws `scene` from `camera` into the canvas: shadows, depth, the scene, then `post` (its camera target and
   * post-processing) when given. `env`: what the scene's programs read (null: a scene without the original's programs).
   */
  render(scene: THREE.Scene, camera: THREE.Camera, env: UnityEnv | null, post: UnityPost | null = null): void {
    const r = this.renderer;
    this.drawn.length = 0;
    scene.updateMatrixWorld();
    if (camera.parent === null) camera.updateMatrixWorld();
    // the scene's own cameras film their render textures first; the screen then draws the layers its main camera films
    r.setTransparentSort(this.sort.compare);
    const films = filmsIn(scene);
    for (const f of films) f.film(r, scene, this.sort);
    for (const f of films) f.cull(scene, f.viewMask);
    try {
      this.sort.from(camera);
      this.draw(scene, camera, env, post);
    } finally {
      for (const f of films) f.uncull();
    }
  }

  private draw(scene: THREE.Scene, camera: THREE.Camera, env: UnityEnv | null, post: UnityPost | null): void {
    const r = this.renderer;
    scene.traverseVisible(this.collect);
    if (env) {
      env.shadowMap = null;
      env.depthTexture = null;
      if (env.mainShadows && this.asset.shadows) this.drawShadows(scene, camera, env);
    }
    // renderers drawing shadows only are not drawn by the camera
    for (const o of this.drawn) if (o.userData.shadowsOnly === true) o.visible = false;
    const asset = this.asset;
    // without post-processing the canvas itself draws at the render scale (stretched to its size, as the pipeline's
    // final blit stretches the camera target); post-processing scales its own camera target
    const ratio = post ? 1 : asset.renderScale;
    if (r.getPixelRatio() !== ratio) r.setPixelRatio(ratio);
    const target = post ? post.begin(asset) : null;
    // the depth texture: the asset's, or the post-processing's depth of field asks for it; drawn when something reads it
    const depth = (asset.depthTexture || post?.needsDepth === true) && (env?.readsDepth === true || post?.needsDepth === true);
    let depthTexture: THREE.Texture | null = null;
    if (depth && target && asset.msaa <= 1) {
      // copied after the opaque objects (no multisampling): the transparent ones read the opaque depth
      this.only(false);
      r.setRenderTarget(target);
      r.render(scene, camera);
      this.restoreVisible();
      depthTexture = this.copyDepth(target);
      if (env) env.depthTexture = depthTexture;
      this.only(true);
      r.setRenderTarget(target);
      this.drawOver(scene, camera);
      this.restoreVisible();
    } else {
      if (depth) depthTexture = this.depthPrepass(scene, camera, target);
      if (env) env.depthTexture = depthTexture;
      r.setRenderTarget(target);
      r.render(scene, camera);
    }
    this.restoreVisible();
    if (post) post.finish(depthTexture, camera);
    else r.setRenderTarget(null);
  }

  /**
   * Compiles every program the camera will run for `scene` before its first frame (the forward passes, the shadow
   * caster and depth passes, the post-processing), in parallel where the browser can: a screen calls it while it
   * loads, so its first frame does not stall on compiling.
   */
  precompile(scene: THREE.Scene, camera: THREE.Camera, post: UnityPost | null = null): Promise<unknown> {
    const r = this.renderer;
    const jobs: Promise<unknown>[] = [];
    this.drawn.length = 0;
    scene.traverse(this.collect);
    jobs.push(r.compileAsync(scene, camera));
    // the camera passes: compiled while swapped in (the compile is set off synchronously)
    if (this.asset.shadows) {
      if (this.swap((p) => p.shadow)) jobs.push(r.compileAsync(scene, camera));
      this.restore();
    }
    if (this.asset.depthTexture) {
      if (this.swap((p) => p.depth)) jobs.push(r.compileAsync(scene, camera));
      this.restore();
    }
    if (post) jobs.push(post.precompile());
    this.drawn.length = 0;
    // a program that fails to compile shows (and is reported) when it is drawn
    return Promise.all(jobs).catch(() => undefined);
  }

  /**
   * Draws `scene` over what the target holds, clearing nothing: without autoClear and without the scene's background
   * (a colour background makes three.js clear the target even with autoClear off, which wiped the opaque objects
   * drawn before the transparent ones).
   */
  private drawOver(scene: THREE.Scene, camera: THREE.Camera): void {
    const r = this.renderer;
    const autoClear = r.autoClear;
    const background = scene.background;
    r.autoClear = false;
    scene.background = null;
    try {
      r.render(scene, camera);
    } finally {
      r.autoClear = autoClear;
      scene.background = background;
    }
  }

  /** shows only the transparent (or only the opaque) draws; restoreVisible undoes it */
  private only(transparent: boolean): void {
    for (const o of this.drawn) {
      const m = (o as THREE.Mesh).material;
      const t = !Array.isArray(m) && m.transparent;
      o.visible = t === transparent && o.userData.shadowsOnly !== true;
    }
  }

  private restoreVisible(): void {
    for (const o of this.drawn) o.visible = true;
  }

  /** draws each drawn object with its camera pass (`pick`), hiding those without one; restore() undoes it */
  private swap(pick: (p: CameraPasses, o: THREE.Object3D) => THREE.Material | null): boolean {
    let any = false;
    this.saved.length = 0;
    this.savedVisible.length = 0;
    for (const o of this.drawn) {
      const mesh = o as THREE.Mesh;
      this.saved.push(mesh.material);
      this.savedVisible.push(o.visible);
      const p = o.userData.cameraPasses as CameraPasses | undefined;
      const m = p ? pick(p, o) : null;
      if (m) {
        mesh.material = m;
        any = true;
      } else o.visible = false;
    }
    return any;
  }

  private restore(): void {
    this.drawn.forEach((o, i) => {
      (o as THREE.Mesh).material = this.saved[i]!;
      o.visible = this.savedVisible[i]!;
    });
  }

  /**
   * The main light's shadow map as the pipeline draws it: one cascade around the view up to the shadow distance,
   * the light's ortho projection snapped to shadow map texels, the casters' shadow caster passes with the depth and
   * normal bias scaled to a texel; and the receivers' constants.
   */
  private drawShadows(scene: THREE.Scene, camera: THREE.Camera, env: UnityEnv): void {
    const s = this.asset.shadows!;
    const light = env.mainShadows!;
    const far = (camera as THREE.PerspectiveCamera).far ?? 1000;
    const near = (camera as THREE.PerspectiveCamera).near ?? 0.3;
    const maxDistance = Math.min(s.distance, far);
    if (maxDistance < near) return;
    const res = s.resolution;
    if (this.shadowTarget && this.shadowRes !== res) {
      this.shadowTarget.depthTexture?.dispose();
      this.shadowTarget.dispose();
      this.shadowTarget = null;
    }
    this.shadowRes = res;
    if (!this.shadowTarget) {
      const depth = new THREE.DepthTexture(res, res, THREE.UnsignedShortType);
      depth.compareFunction = THREE.LessEqualCompare;
      depth.minFilter = depth.magFilter = THREE.LinearFilter;
      this.shadowTarget = new THREE.WebGLRenderTarget(res, res, { depthBuffer: true, depthTexture: depth, type: THREE.UnsignedByteType });
    }
    // the cascade's sphere, its centre snapped to texels in the light's space
    const sphere = frustumSphere(camera, maxDistance, this.sphere);
    const radius = sphere.radius;
    // the light's direction in three.js space (the programs' direction is the original's, x mirrored)
    const dir = this.v.set(env.lightDirection.x * -1, env.lightDirection.y, env.lightDirection.z).normalize().negate();
    const sc = this.shadowCamera;
    // the light's space anchored at the world origin, so the snapped texels stay put while the view moves
    sc.position.set(0, 0, 0);
    sc.lookAt(dir);
    sc.updateMatrixWorld();
    const texel = (2 * radius) / res;
    const c = this.c.copy(sphere.center).applyMatrix4(sc.matrixWorldInverse);
    c.x = Math.round(c.x / texel) * texel;
    c.y = Math.round(c.y / texel) * texel;
    // casters between the light and the sphere still cast: the camera backs off to the farthest one along the light
    let back = radius;
    for (const o of this.drawn) {
      if (!(o.userData.cameraPasses as CameraPasses | undefined)?.shadow) continue;
      const g = (o as THREE.Mesh).geometry;
      if (!g) continue;
      if (!g.boundingSphere) g.computeBoundingSphere();
      const b = g.boundingSphere!;
      const p = this.p.copy(b.center).applyMatrix4(o.matrixWorld).applyMatrix4(sc.matrixWorldInverse);
      back = Math.max(back, p.z - c.z + b.radius * o.matrixWorld.getMaxScaleOnAxis());
    }
    c.z += back;
    sc.position.copy(c).applyMatrix4(sc.matrixWorld);
    sc.left = -radius;
    sc.right = radius;
    sc.top = radius;
    sc.bottom = -radius;
    sc.near = 0;
    sc.far = back + radius;
    sc.updateProjectionMatrix();
    sc.updateMatrixWorld();

    // the casters' bias (URP: in shadow map texels in world units; negative: towards the light / inwards)
    const depthBias = light.pipelineBias ? s.depthBias : light.bias;
    const normalBias = light.pipelineBias ? s.normalBias : light.normalBias;
    const kernel = s.soft ? 2.5 : 1;
    env.shadowBias.set(-depthBias * texel * kernel, -normalBias * texel * kernel, 0, 0);

    const r = this.renderer;
    const any = this.swap((p) => p.shadow);
    r.setRenderTarget(this.shadowTarget);
    const background = scene.background;
    scene.background = null;
    r.clear(true, true, false);
    if (any) r.render(scene, sc);
    scene.background = background;
    this.restore();

    // the receivers' constants: world (the original's) → shadow map texture space
    this.m.multiplyMatrices(sc.projectionMatrix, sc.matrixWorldInverse).multiply(MIRROR).premultiply(TEXTURE_SCALE_BIAS);
    const e = this.m.elements;
    for (let col = 0; col < 4; col++) env.worldToShadow[col]!.set(e[col * 4]!, e[col * 4 + 1]!, e[col * 4 + 2]!, e[col * 4 + 3]!);
    // the no-op matrices of the cascades not drawn
    for (let i = 4; i < 20; i++) env.worldToShadow[i]!.set(0, 0, 0, 0);
    const maxSq = maxDistance * maxDistance;
    const startFade = maxSq * 0.9;
    const oneOverFade = 1 / (maxSq - startFade);
    env.shadowParams.set(light.strength, s.soft && light.type === 2 ? 1 : 0, oneOverFade, -startFade * oneOverFade);
    const inv = 1 / res;
    env.shadowmapSize.set(inv, inv, res, res);
    env.shadowOffsets[0]!.set(-inv / 2, -inv / 2, 0, 0);
    env.shadowOffsets[1]!.set(inv / 2, -inv / 2, 0, 0);
    env.shadowOffsets[2]!.set(-inv / 2, inv / 2, 0, 0);
    env.shadowOffsets[3]!.set(inv / 2, inv / 2, 0, 0);
    env.shadowMap = this.shadowTarget.depthTexture;
  }

  /** a depth target of the camera target's size (none: the drawing buffer's) */
  private depthTargetSized(target: THREE.WebGLRenderTarget | null = null): THREE.WebGLRenderTarget {
    const size = target ? this.size.set(target.width, target.height) : this.renderer.getDrawingBufferSize(this.size);
    if (!this.depthTarget) {
      this.depthTarget = new THREE.WebGLRenderTarget(size.x, size.y, { depthBuffer: true, depthTexture: new THREE.DepthTexture(size.x, size.y), type: THREE.UnsignedByteType });
      this.renderer.initRenderTarget(this.depthTarget);
    } else if (this.depthTarget.width !== size.x || this.depthTarget.height !== size.y) {
      this.depthTarget.setSize(size.x, size.y);
      this.renderer.initRenderTarget(this.depthTarget);
    }
    return this.depthTarget;
  }

  /** the opaque objects' depth copied out of the camera target */
  private copyDepth(target: THREE.WebGLRenderTarget): THREE.Texture | null {
    if (!target.depthTexture) return null;
    const d = this.depthTargetSized();
    if (d.width !== target.width || d.height !== target.height) d.setSize(target.width, target.height);
    this.renderer.copyTextureToTexture(target.depthTexture, d.depthTexture!);
    return d.depthTexture;
  }

  /** the depth prepass: the opaque objects' depth passes into the depth texture */
  private depthPrepass(scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null): THREE.Texture | null {
    const d = this.depthTargetSized(target);
    const r = this.renderer;
    const any = this.swap((p, o) => {
      const m = (o as THREE.Mesh).material;
      return !Array.isArray(m) && !m.transparent ? p.depth : null;
    });
    r.setRenderTarget(d);
    const background = scene.background;
    scene.background = null;
    r.clear(true, true, false);
    if (any) r.render(scene, camera);
    scene.background = background;
    this.restore();
    return d.depthTexture;
  }

  dispose(): void {
    this.shadowTarget?.depthTexture?.dispose();
    this.shadowTarget?.dispose();
    this.depthTarget?.depthTexture?.dispose();
    this.depthTarget?.dispose();
    this.shadowTarget = this.depthTarget = null;
  }
}
