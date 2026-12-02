// Render textures: 3D cameras filming into textures that UI RawImages show (ui/render-texture.ts). A screen's render
// textures share one WebGL context (the browser keeps only a few): each is a rect of that context's canvas, filled in
// slots of one size. Each texture films its own scene with its own camera, stepped to the frame's time, when the UI
// layer draws its RawImage (at most once a frame): a texture nobody shows is neither stepped nor filmed.
//
// A camera filming a render texture draws as the engine draws into one: at the texture's own size (no render scale),
// without multisampling, cleared to its camera's background (alpha kept: the RawImage blends it over the view).
import * as THREE from "three";
import type { LiveImage } from "../ui/gl/renderer";
import type { RenderTextureSource } from "../ui/render-texture";
import { pipelines, type PipelineAsset } from "./pipeline-assets";
import { UnityCamera } from "./unity-camera";
import type { UnityEnv } from "./unity-material";

/** What a render texture films. */
export interface FilmedView {
  scene: THREE.Scene;
  camera: THREE.Camera;
  /** what the scene's programs read (null: none of the original's programs) */
  env: UnityEnv | null;
  /** the camera's background: rgba 0..1 */
  background: readonly [number, number, number, number];
  /** advances to `now` (the game's time, seconds) before it is filmed */
  step?(now: number): void;
}

/** a rect of the shared canvas */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** slot `i` of `w` × `h` slots in rows of `perRow`, from the top left */
export const slotRect = (i: number, w: number, h: number, perRow: number): Rect => ({ x: (i % perRow) * w, y: Math.floor(i / perRow) * h, w, h });

/**
 * Which slot a texture films into this frame: its own; else a free one; else the one filmed longest ago (a texture not
 * drawn for a while gives its slot up, as the original's list items hand their render texture to the next item shown).
 * `owner[i]`: the texture holding slot i (null: free); `last[i]`: when slot i was last filmed.
 */
export function pickSlot<T>(t: T, owner: readonly (T | null)[], last: readonly number[]): number {
  const own = owner.indexOf(t);
  if (own >= 0) return own;
  const free = owner.indexOf(null);
  if (free >= 0) return free;
  let best = 0;
  for (let i = 1; i < last.length; i++) if (last[i]! < last[best]!) best = i;
  return best;
}

/** One render texture: a slot of its host's canvas filmed from `view` while a RawImage shows it. */
export class RenderTexture implements RenderTextureSource {
  constructor(
    private readonly host: RenderTextures,
    readonly view: FilmedView,
  ) {}

  get image(): LiveImage {
    return this.host.image;
  }

  /** its slot's rect (as of its last film) */
  get rect(): Rect {
    return this.host.rectOf(this);
  }

  refresh(): void {
    this.host.film(this);
  }

  /** stops filming (its slot is given back) */
  remove(): void {
    this.host.remove(this);
  }
}

const CLEAR = new THREE.Color();

/** a pipeline asset as a render texture's camera draws with it: the scenes' look, no render scale, no MSAA */
const textureAsset = (a: PipelineAsset): PipelineAsset => ({ ...a, msaa: 1, renderScale: 1, depthTexture: false });

/**
 * The render textures of a screen: one WebGL context and canvas holding `slots` textures of one size (the screen's
 * count of textures shown at once, as the original keeps a pool of render textures).
 */
export class RenderTextures {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private renderer: THREE.WebGLRenderer | null = null;
  private pipeline: UnityCamera | null = null;
  private readonly live: LiveImage;
  private readonly owner: (RenderTexture | null)[];
  private readonly last: number[];
  private readonly perRow: number;
  private asset: { from: PipelineAsset; to: PipelineAsset } | null = null;

  constructor(
    /** the game's time in seconds (motion/clock.ts motionNow): a texture is filmed once per distinct time */
    private readonly now: () => number,
    readonly size: { w: number; h: number },
    slots: number,
    canvas?: HTMLCanvasElement | OffscreenCanvas,
  ) {
    this.canvas = canvas ?? (typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas"));
    this.perRow = Math.max(1, Math.min(slots, Math.floor(4096 / size.w)));
    this.canvas.width = this.perRow * size.w;
    this.canvas.height = Math.ceil(slots / this.perRow) * size.h;
    this.live = { canvas: this.canvas, width: this.canvas.width, height: this.canvas.height, version: 0 };
    this.owner = new Array<RenderTexture | null>(slots).fill(null);
    this.last = new Array<number>(slots).fill(Number.NEGATIVE_INFINITY);
  }

  get image(): LiveImage {
    return this.live;
  }

  /** A texture filming `view` (it takes a slot when first shown). */
  add(view: FilmedView): RenderTexture {
    return new RenderTexture(this, view);
  }

  remove(t: RenderTexture): void {
    const i = this.owner.indexOf(t);
    if (i >= 0) this.owner[i] = null;
  }

  rectOf(t: RenderTexture): Rect {
    const i = this.owner.indexOf(t);
    return slotRect(Math.max(0, i), this.size.w, this.size.h, this.perRow);
  }

  private ensureRenderer(): { renderer: THREE.WebGLRenderer; pipeline: UnityCamera } {
    if (!this.renderer) {
      // what the camera writes is what the texture holds (alpha not premultiplied); kept for the UI context to read
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(this.live.width, this.live.height, false);
      this.pipeline = new UnityCamera(this.renderer, () => this.textureAsset());
    }
    return { renderer: this.renderer, pipeline: this.pipeline! };
  }

  private textureAsset(): PipelineAsset {
    const from = pipelines.scene();
    if (this.asset?.from !== from) this.asset = { from, to: textureAsset(from) };
    return this.asset.to;
  }

  /** Films `t` at the game's time now into its slot, once per distinct time (its RawImage asks as it is drawn). */
  film(t: RenderTexture): void {
    const now = this.now();
    const slot = pickSlot(t, this.owner, this.last);
    if (this.owner[slot] === t && this.last[slot] === now) return;
    this.owner[slot] = t;
    this.last[slot] = now;
    const { renderer, pipeline } = this.ensureRenderer();
    const v = t.view;
    v.step?.(now);
    const { x, y, w, h } = slotRect(slot, this.size.w, this.size.h, this.perRow);
    // three's viewport counts rows from the bottom
    const by = this.live.height - y - h;
    renderer.setViewport(x, by, w, h);
    renderer.setScissor(x, by, w, h);
    renderer.setScissorTest(true);
    const [r, g, b, a] = v.background;
    renderer.setClearColor(CLEAR.setRGB(r, g, b, THREE.SRGBColorSpace), a);
    if (v.camera instanceof THREE.PerspectiveCamera && v.camera.aspect !== w / h) {
      v.camera.aspect = w / h;
      v.camera.updateProjectionMatrix();
    }
    pipeline.render(v.scene, v.camera, v.env);
    renderer.setScissorTest(false);
    this.live.version++;
  }

  dispose(): void {
    this.owner.fill(null);
    this.pipeline?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
    this.pipeline = null;
  }
}
