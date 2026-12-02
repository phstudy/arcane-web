// The home screen's 3D world behind the home view: the scene's floating islands filmed by its camera, bobbing and
// turning slowly, one tower variant shown (the tower being climbed), and the event portal showing the current
// event's image (faded in when it arrives). The view's world tiles stand on the markers projected through the camera
// (`project`).
//
// Time comes from the caller (seconds since the world showed), so poses are testable without WebGL.
import { mainCameraDraws } from "./main-camera";
import * as THREE from "three";
import type { HomeSceneData } from "../content/home-scene";
import { chainMatrix } from "./object-motions";
import type { Vec3 } from "../unity/skeleton";
import { buildArena, type Arena } from "./arena";
import { applyLens } from "./lens";
import { projectPoint } from "./tower-world";
import { SCENE_CANVAS } from "./unity-post";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** The tower variant for the tower being climbed (unknown: the scene's default). */
export function towerVariant(data: Pick<HomeSceneData, "towers" | "defaultVariant">, tower: { towerId: string; mapId: number } | null): number {
  const hit = tower && data.towers.find((t) => t.towerId === tower.towerId && t.mapId === tower.mapId);
  return hit ? hit.variant : data.defaultVariant;
}

export class HomeWorld {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 3000);
  private renderer: THREE.WebGLRenderer | null = null;
  /** draws the scene as the pipeline draws its camera (shadows, depth texture) */
  private pipeline: UnityCamera | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: HomeSceneData | null = null;
  private parts: { object: THREE.Object3D; base: THREE.Matrix4; motions: number[]; variant: number }[] = [];
  private variant = -1;
  /** the event portal's quad: its draws (one per pass of its material), the image shown and since when */
  private portal: { draws: THREE.Mesh[]; image: THREE.Texture | null; bitmap: ImageBitmap | null; shownAt: number | null } | null = null;
  private time = 0;
  /** per-frame scratch: one motion's matrix, the chain of a part's motions */
  private readonly step = new THREE.Matrix4();
  private readonly chain = new THREE.Matrix4();
  private size = { w: 1, h: 1 };

  constructor(private readonly canvas: HTMLCanvasElement) {}

  show(data: HomeSceneData): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1); // the canvas is sized in device pixels by the screen
      this.pipeline ??= new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
      this.arena = buildArena(data.arena);
      this.scene.add(this.arena.object3d);
      // the camera's clear colour is a gamma colour, like everything the scene draws
      this.scene.background = new THREE.Color().setRGB(...data.camera.background, THREE.SRGBColorSpace);
      this.parts = [];
      this.arena.object3d.traverse((o) => {
        const i = o.userData.mesh as number | undefined;
        if (i === undefined) return;
        const motions = data.meshMotions[i] ?? [];
        const variant = data.meshVariant[i] ?? -1;
        if (motions.length || variant >= 0) this.parts.push({ object: o, base: o.matrix.clone(), motions, variant });
      });
      this.setTower(null);
      if (data.portal) {
        const at = data.portal.mesh;
        const draws: THREE.Mesh[] = [];
        this.arena.object3d.traverse((o) => {
          if (o.userData.mesh === at && o instanceof THREE.Mesh) draws.push(o);
        });
        this.portal = { draws, image: null, bitmap: null, shownAt: null };
        this.showPortal();
      }
      this.camera.near = data.camera.near;
      this.camera.far = data.camera.far;
      this.place();
      // the programs compile while the screen loads, not on its first frame
      void this.pipeline?.precompile(this.scene, this.camera);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  /** Shows the variant of the tower being climbed (null: the default). */
  setTower(tower: { towerId: string; mapId: number } | null): void {
    if (!this.data) return;
    this.variant = towerVariant(this.data, tower);
    for (const p of this.parts) p.object.visible = p.variant < 0 || p.variant === this.variant;
    this.showPortal();
  }

  /** the portal shows while it has an event's image */
  private showPortal(): void {
    const p = this.portal;
    if (p) for (const m of p.draws) m.visible = p.image !== null;
  }

  /** the tower variant shown */
  get towerShown(): number {
    return this.variant;
  }

  /**
   * Shows the current event's image in the portal (fading in), or hides the portal (null). The world owns the bitmap
   * from here: it closes it when another image replaces it, when the portal hides and when the world is disposed.
   */
  setPortalImage(image: ImageBitmap | null): void {
    const p = this.portal;
    if (!p) return void image?.close();
    p.image?.dispose();
    p.bitmap?.close();
    p.image = p.bitmap = null;
    if (!image) {
      p.shownAt = null;
      this.showPortal();
      return;
    }
    const tex = new THREE.Texture(image);
    tex.flipY = false; // top row first, like every decoded texture the programs read
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    p.image = tex;
    p.bitmap = image;
    // the event's image as the quad material's main texture, faded in by its alpha
    for (const m of p.draws) {
      const u = (m.material as THREE.RawShaderMaterial).uniforms;
      if (u._MainTex) u._MainTex.value = tex;
      if (u._Alpha) u._Alpha.value = 0;
    }
    p.shownAt = this.time;
    this.showPortal();
  }

  private place(): void {
    const d = this.data;
    if (!d) return;
    this.camera.position.set(d.camera.position[0], d.camera.position[1], d.camera.position[2]);
    this.camera.quaternion.fromArray(d.camera.quaternion).multiply(LOOK);
    applyLens(this.camera, d.camera.lens, this.size.w / this.size.h);
    this.camera.updateMatrixWorld(true);
  }

  resize(w: number, h: number): void {
    if (!w || !h) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.place();
  }

  /** where a world tile's marker shows on the canvas (pixels), or null (no such marker, behind the camera) */
  project(iconType: number): { x: number; y: number } | null {
    const p: Vec3 | undefined = this.data?.markers[iconType];
    return p ? projectPoint(this.camera, p, this.size.w, this.size.h) : null;
  }

  /** Poses everything for time `t` (seconds since the world showed) and draws. */
  render(t: number): void {
    this.time = t;
    const d = this.data;
    if (!d) return;
    for (const p of this.parts) if (p.motions.length) p.object.matrix.multiplyMatrices(chainMatrix(d.motions, p.motions, t, this.chain, this.step), p.base);
    this.arena?.setTime(t);
    const portal = this.portal;
    if (portal && d.portal && portal.shownAt !== null) {
      const k = d.portal.fadeSeconds > 0 ? (t - portal.shownAt) / d.portal.fadeSeconds : 1;
      for (const m of portal.draws) {
        const alpha = (m.material as THREE.RawShaderMaterial).uniforms._Alpha;
        if (alpha) alpha.value = Math.min(1, Math.max(0, k));
      }
    }
    if (this.renderer && mainCameraDraws()) this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null);
  }

  dispose(): void {
    const p = this.portal;
    if (p) {
      p.image?.dispose();
      p.bitmap?.close();
    }
    this.portal = null;
    this.arena?.dispose();
    this.arena = null;
    this.parts = [];
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}
