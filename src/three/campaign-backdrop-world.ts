// A campaign map's 3D backdrop behind the map view (content/campaign-backdrop.ts): its scene filmed by its camera,
// moved sideways along the dolly as the map scrolls (`setScroll`, 0 at the map's start, 1 at its end).
import * as THREE from "three";
import type { CampaignBackdropData } from "../content/campaign-backdrop";
import { buildArena, type Arena } from "./arena";
import { CampaignMapOverlay, type MapFrame, type NodeModelData } from "./campaign-map-overlay";
import type { ArenaData } from "../content/arena";
import type { PostShaders } from "../content/post-shaders";
import { UnityPost, SCENE_CANVAS } from "./unity-post";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** The camera's x for the map's scroll `p` (0..1, clamped). */
export function backdropCameraX(range: readonly [number, number], p: number): number {
  const k = Math.min(1, Math.max(0, p));
  return range[0] + (range[1] - range[0]) * k;
}

export class CampaignBackdropWorld {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 3000);
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: CampaignBackdropData | null = null;
  /** the scene's post-processing (its camera runs it) */
  private post: UnityPost | null = null;
  /** draws the backdrop as the pipeline draws its camera (shadows, depth texture) */
  private pipeline: UnityCamera | null = null;
  private size = { w: 1, h: 1 };
  /** the map's paths and tile platforms, drawn over the backdrop */
  private overlay: CampaignMapOverlay | null = null;
  private frame: MapFrame | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  private ensureRenderer(): THREE.WebGLRenderer {
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1); // the canvas is sized in device pixels by the screen
      this.pipeline = new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
    }
    return this.renderer;
  }

  /** The map's 3D parts drawn over the backdrop: its line renderers' part and its tiles' node models. */
  showMap(lines: ArenaData | null, models: readonly NodeModelData[], vfx?: { normal: ArenaData | null; hard: ArenaData | null }): void {
    this.overlay ??= new CampaignMapOverlay(this.ensureRenderer());
    this.overlay.show(lines, models, vfx);
  }

  /** Where the map's paths and tiles are on screen (after each layout of the map). */
  setFrame(frame: MapFrame | null): void {
    this.frame = frame;
  }

  /** `post`: the pipeline's post-processing programs (null: the picture without post-processing) */
  show(data: CampaignBackdropData, post: PostShaders | null): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.ensureRenderer();
      this.arena?.dispose();
      this.arena = buildArena(data.arena);
      this.scene.add(this.arena.object3d);
      this.post?.dispose();
      this.post = data.arena.post && post ? new UnityPost(this.ensureRenderer(), data.arena.post, post, pipelines.scene()) : null;
      this.post?.setSize(this.size.w, this.size.h);
      this.scene.background = new THREE.Color(0, 0, 0);
      const c = data.camera;
      this.camera.position.fromArray(c.position);
      this.camera.quaternion.fromArray(c.quaternion).multiply(LOOK);
      this.camera.fov = c.fov;
      this.camera.near = c.near;
      this.camera.far = c.far;
      this.camera.updateProjectionMatrix();
      // the programs compile while the screen loads, not on its first frame
      void this.pipeline?.precompile(this.scene, this.camera, this.post);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  resize(w: number, h: number): void {
    if (!w || !h || (w === this.size.w && h === this.size.h)) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Moves the camera for the map's scroll `p` (0: start, 1: end). */
  setScroll(p: number): void {
    if (!this.data) return;
    this.camera.position.x = backdropCameraX(this.data.camera.xRange, p);
    this.camera.updateMatrixWorld(true);
  }

  /** Draws at scene time `t` (seconds: the effect shaders' clock). */
  render(t: number): void {
    this.arena?.setTime(t);
    if (!this.renderer) return;
    if (!this.data) this.renderer.clear();
    else this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null, this.post);
    if (this.overlay && this.frame) this.overlay.render(this.frame, t);
  }

  dispose(): void {
    this.overlay?.dispose();
    this.overlay = null;
    this.arena?.dispose();
    this.arena = null;
    this.post?.dispose();
    this.post = null;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}
