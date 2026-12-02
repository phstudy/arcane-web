// The render pipeline's post-processing over a camera's picture, run as the pipeline runs it: the content's own LUT
// builder, depth of field, bloom and uber post programs (content/post-shaders.ts) fed what the pipeline's CPU side
// computes from the volume (content/post-volume.ts). The scene is drawn into the camera target the pipeline asset
// makes (half floats with HDR, else 8 bits; multisampled as it says; its render scale share of the canvas); depth of field (gaussian: a blur beyond a far range; bokeh: a lens focused at a distance) blurs
// it at half size by the circle of confusion from the camera's depth; bloom thresholds it at half size and blurs it
// down a mip chain (from half size, one level less per skipped iteration) and back up; the colour grading (with the
// colour curves) is baked into a lookup strip of the asset's size once per volume (low dynamic range grading, the
// pipeline assets' mode); the uber pass applies lens distortion, bloom, vignette and grading to the screen. Dithering is a camera
// switch the game's cameras leave off. The programs do the gamma ↔ linear conversions of this gamma-space project
// themselves.
import * as THREE from "three";
import type { PostShaders } from "../content/post-shaders";
import type { PostVolume, TextureCurve } from "../content/post-volume";
import { evalCurve } from "./particles";
import { passMaterial, srgbToLinear } from "./unity-material";
import { SCENE_PIPELINE, type PipelineAsset } from "./pipeline-assets";

/**
 * How the scenes' canvases are made: the scenes' pipeline assets draw without multisampling at every level (the unit
 * screens' own asset multisamples 2× at the high level: their stage's post-processing target does).
 */
export const SCENE_CANVAS = { antialias: false } as const;

/** the camera target: half floats with high dynamic range, else 8 bits; its depth kept as a texture (the camera copies it for the depth texture) */
const cameraTarget = (a: PipelineAsset) =>
  new THREE.WebGLRenderTarget(1, 1, { type: a.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: true, samples: a.msaa > 1 ? a.msaa : 0, depthTexture: new THREE.DepthTexture(1, 1) });

/** the colour grading lookup: `size` slices side by side (32: a 1024 × 32 strip) */
const lutTarget = (size: number) => new THREE.WebGLRenderTarget(size * size, size, { type: THREE.UnsignedByteType, depthBuffer: false });
/** the most bloom mips the pipeline uses */
const MAX_PYRAMID = 16;
/** a texture curve's resolution (the pipeline bakes curves into 128-texel strips) */
const CURVE_TEXELS = 128;

type V4 = readonly [number, number, number, number];
const lum = (r: number, g: number, b: number) => r * 0.2126729 + g * 0.7151522 + b * 0.072175;

/** white balance (temperature, tint) as LMS coefficients, as the pipeline computes it */
export function colorBalanceToLms(temperature: number, tint: number): [number, number, number] {
  const t1 = temperature / 65;
  const t2 = tint / 65;
  const x = 0.31271 - t1 * (t1 < 0 ? 0.1 : 0.05);
  const y = 2.87 * x - 3 * x * x - 0.27509507 + t2 * 0.05;
  const X = x / y;
  const Z = (1 - x - y) / y;
  const L = 0.7328 * X + 0.4296 - 0.1624 * Z;
  const M = -0.7036 * X + 1.6975 + 0.0061 * Z;
  const S = 0.003 * X + 0.0136 + 0.9834 * Z;
  return [0.949237 / L, 1.03542 / M, 1.08728 / S];
}

/** a trackball (colour + weight) as the shadows / midtones / highlights pass reads it */
export function trackball(v: V4): [number, number, number, number] {
  const w = v[3] * (v[3] < 0 ? 1 : 4);
  return [Math.max(srgbToLinear(v[0]) + w, 0), Math.max(srgbToLinear(v[1]) + w, 0), Math.max(srgbToLinear(v[2]) + w, 0), 0];
}

/** lift, gamma and gain as the grading reads them */
export function liftGammaGain(lift: V4, gamma: V4, gain: V4): [V4, V4, V4] {
  const l = [srgbToLinear(lift[0]) * 0.15, srgbToLinear(lift[1]) * 0.15, srgbToLinear(lift[2]) * 0.15];
  const ll = lum(l[0]!, l[1]!, l[2]!);
  const g = [srgbToLinear(gamma[0]) * 0.8, srgbToLinear(gamma[1]) * 0.8, srgbToLinear(gamma[2]) * 0.8];
  const lg = lum(g[0]!, g[1]!, g[2]!);
  const gw = gamma[3] + 1;
  const n = [srgbToLinear(gain[0]) * 0.8, srgbToLinear(gain[1]) * 0.8, srgbToLinear(gain[2]) * 0.8];
  const ln = lum(n[0]!, n[1]!, n[2]!);
  const nw = gain[3] + 1;
  return [
    [l[0]! - ll + lift[3], l[1]! - ll + lift[3], l[2]! - ll + lift[3], 0],
    [1 / Math.max(g[0]! - lg + gw, 1e-3), 1 / Math.max(g[1]! - lg + gw, 1e-3), 1 / Math.max(g[2]! - lg + gw, 1e-3), 0],
    [n[0]! - ln + nw, n[1]! - ln + nw, n[2]! - ln + nw, 0],
  ];
}

/** How many bloom mips the pipeline uses for a picture of `width` × `height`. */
export function bloomMips(width: number, height: number, skipIterations: number): number {
  const max = Math.max(width >> 1, height >> 1);
  return Math.min(Math.max(Math.floor(Math.log2(max) - 1) - skipIterations, 1), MAX_PYRAMID);
}

const set = (m: THREE.RawShaderMaterial, name: string, ...v: number[]) => {
  const u = m.uniforms[name];
  if (!u) return;
  if (typeof u.value === "number") u.value = v[0];
  else (u.value as THREE.Vector4).set(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0);
};
const tex = (m: THREE.RawShaderMaterial, name: string, t: THREE.Texture | null, size?: { width: number; height: number }) => {
  const u = m.uniforms[name];
  if (u) u.value = t;
  if (size) set(m, `${name}_TexelSize`, 1 / size.width, 1 / size.height, size.width, size.height);
};

/** A colour curve at `t` as the pipeline's texture curve evaluates it (no keys: its zero value; a hue curve wraps). */
export function evalTextureCurve(c: TextureCurve, t: number): number {
  const n = c.keys.length / 4;
  if (n === 0) return c.zero;
  if (!c.loop || n === 1) return evalCurve(new Float32Array(c.keys), t);
  const k = c.keys;
  const looped = new Float32Array([k[(n - 1) * 4]! - c.range, ...k.slice((n - 1) * 4 + 1, n * 4), ...k, k[0]! + c.range, ...k.slice(1, 4)]);
  return evalCurve(looped, t);
}

/** the bokeh's sample points: three rings of 7, 14 and 21 points turned into the aperture's rotated polygon */
export function bokehKernel(bladeCount: number, bladeCurvature: number, bladeRotation: number): THREE.Vector4[] {
  const out: THREE.Vector4[] = [];
  const rings = 4;
  const perRing = 7;
  const curvature = 1 - bladeCurvature;
  const rotation = (bladeRotation * Math.PI) / 180;
  for (let ring = 1; ring < rings; ring++) {
    const bias = 1 / perRing;
    const radius = (ring + bias) / (rings - 1 + bias);
    const points = ring * perRing;
    for (let point = 0; point < points; point++) {
      const phi = (2 * Math.PI * point) / points;
      const nt = Math.cos(Math.PI / bladeCount);
      const dt = Math.cos(phi - ((2 * Math.PI) / bladeCount) * Math.floor((bladeCount * phi + Math.PI) / (2 * Math.PI)));
      const r = radius * Math.pow(nt / dt, curvature);
      out.push(new THREE.Vector4(r * Math.cos(phi - rotation), r * Math.sin(phi - rotation), 0, 0));
    }
  }
  return out;
}

/** a curve strip (128 texels of `f`) in half floats, as the pipeline's texture curves are */
function curve(f: (t: number) => number): THREE.DataTexture {
  const data = new Uint16Array(CURVE_TEXELS * 4);
  for (let i = 0; i < CURVE_TEXELS; i++) data.fill(THREE.DataUtils.toHalfFloat(f(i / CURVE_TEXELS)), i * 4, i * 4 + 4);
  const t = new THREE.DataTexture(data, CURVE_TEXELS, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * The pipeline's post-processing programs from the assets (null when they cannot be read: the scene then shows without
 * post-processing, and says why once).
 */
export function postPrograms(assets: { postShaders(): Promise<PostShaders> }): Promise<PostShaders | null> {
  return assets.postShaders().catch((e: unknown) => {
    console.warn("post-processing programs:", e instanceof Error ? e.message : e);
    return null;
  });
}

export class UnityPost {
  private scene: THREE.WebGLRenderTarget;
  private lut: THREE.WebGLRenderTarget;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private readonly quad: THREE.Mesh;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.Camera();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly bloom: THREE.RawShaderMaterial[];
  private readonly uber: THREE.RawShaderMaterial;
  private readonly lutBuilder: THREE.RawShaderMaterial;
  /** copies the scene's alpha to a transparent canvas before the uber pass writes the colour */
  private readonly alphaCopy: THREE.RawShaderMaterial | null;
  private readonly curves: THREE.DataTexture[] = [];
  private readonly black: THREE.DataTexture;
  /** depth of field: its passes, full size circle of confusion, half size ping / pong (and the gaussian's half size
   *  circle of confusion beside its prefiltered colour), the full size result */
  private readonly dof: THREE.RawShaderMaterial[] = [];
  private dofTargets: { coc: THREE.WebGLRenderTarget; half: THREE.WebGLRenderTarget | null; ping: THREE.WebGLRenderTarget; pong: THREE.WebGLRenderTarget; out: THREE.WebGLRenderTarget } | null = null;
  private lutBaked = false;
  private width = 1;
  private height = 1;

  /** the pipeline asset the targets are made for (its multisampling, dynamic range, lookup size, render scale) */
  private applied: PipelineAsset;
  /** the size asked for (the canvas's): the targets are its render scale share of it */
  private requested = { width: 1, height: 1 };

  /**
   * `asset`: the pipeline asset the camera draws with (its MSAA, HDR, colour grading lookup size and render scale;
   * the camera passes its asset each frame to `begin`). A renderer with a transparent canvas keeps the scene's alpha
   * (the view behind shows where nothing was drawn).
   */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly volume: PostVolume,
    shaders: PostShaders,
    asset: PipelineAsset = SCENE_PIPELINE,
  ) {
    this.applied = asset;
    this.scene = cameraTarget(asset);
    this.lut = lutTarget(asset.lutSize);
    this.geometry.setAttribute("in_POSITION0", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.quad = new THREE.Mesh(this.geometry);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    const b = volume.bloom;
    const bloomKeys = new Set(b?.highQuality ? ["_BLOOM_HQ"] : []);
    this.bloom = [0, 1, 2, 3].map((p) => passMaterial(shaders.bloom, p, bloomKeys));
    const uberKeys = new Set<string>();
    if (b) uberKeys.add(b.highQuality ? "_BLOOM_HQ" : "_BLOOM_LQ");
    if (volume.tonemapping === 1) uberKeys.add("_TONEMAP_NEUTRAL");
    if (volume.tonemapping === 2) uberKeys.add("_TONEMAP_ACES");
    if (volume.lensDistortion) uberKeys.add("_DISTORTION");
    this.uber = passMaterial(shaders.uber, 0, uberKeys);
    this.lutBuilder = passMaterial(shaders.lutBuilder, 0, new Set());
    const dof = volume.depthOfField;
    if (dof) {
      const keys = new Set(dof.mode === 1 && dof.highQuality ? ["_HIGH_QUALITY_SAMPLING"] : []);
      const shader = dof.mode === 1 ? shaders.gaussianDof : shaders.bokehDof;
      for (let p = 0; p < 5; p++) this.dof.push(passMaterial(shader, p, keys));
    }
    this.alphaCopy = renderer.getContextAttributes()?.alpha ? passMaterial(shaders.blit, 0, new Set()) : null;
    if (this.alphaCopy) {
      // the uber pass then writes the colour and keeps the copied alpha
      this.uber.blending = THREE.CustomBlending;
      this.uber.blendSrc = THREE.OneFactor;
      this.uber.blendDst = THREE.ZeroFactor;
      this.uber.blendSrcAlpha = THREE.ZeroFactor;
      this.uber.blendDstAlpha = THREE.OneFactor;
    }
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    this.black.needsUpdate = true;
    this.setUniforms();
  }

  /** the constants the pipeline sets from the volume (once: the volume does not change) */
  private setUniforms(): void {
    const v = this.volume;
    const b = v.bloom;
    if (b) {
      const threshold = srgbToLinear(b.threshold);
      const scatter = 0.05 + (0.95 - 0.05) * b.scatter;
      for (const m of this.bloom) set(m, "_Params", scatter, b.clamp, threshold, threshold * 0.5);
      // the tint, linear, normalised by its luminance
      const t = b.tint.map(srgbToLinear) as [number, number, number];
      const l = lum(t[0], t[1], t[2]);
      const k = l > 0 ? 1 / l : 0;
      set(this.uber, "_Bloom_Params", b.intensity, l > 0 ? t[0] * k : 1, l > 0 ? t[1] * k : 1, l > 0 ? t[2] * k : 1);
      set(this.uber, "_Bloom_RGBM", 0);
      set(this.uber, "_LensDirt_Params", 1, 1, 0, 0);
      set(this.uber, "_LensDirt_Intensity", 0);
      tex(this.uber, "_LensDirt_Texture", this.black);
    }
    const vg = v.vignette;
    set(this.uber, "_Vignette_Params2", vg.center[0], vg.center[1], vg.intensity * 3, vg.smoothness * 5);
    set(this.uber, "_UserLut_Params", 0, 0, 0, 0);
    tex(this.uber, "_UserLut", this.black);
    this.setLutUniforms();

    // the LUT builder's constants (the colour grading pass's CPU side)
    const m = this.lutBuilder;
    const ca = v.colorAdjustments;
    set(m, "_ColorBalance", ...colorBalanceToLms(v.whiteBalance.temperature, v.whiteBalance.tint), 0);
    set(m, "_ColorFilter", ...ca.colorFilter.map(srgbToLinear), 1);
    v.channelMixer.forEach((row, i) => set(m, ["_ChannelMixerRed", "_ChannelMixerGreen", "_ChannelMixerBlue"][i]!, row[0] / 100, row[1] / 100, row[2] / 100, 0));
    set(m, "_HueSatCon", ca.hueShift / 360, ca.saturation / 100 + 1, ca.contrast / 100 + 1, 0);
    const [lift, gamma, gain] = liftGammaGain(v.liftGammaGain.lift, v.liftGammaGain.gamma, v.liftGammaGain.gain);
    set(m, "_Lift", ...lift);
    set(m, "_Gamma", ...gamma);
    set(m, "_Gain", ...gain);
    set(m, "_Shadows", ...trackball(v.smh.shadows));
    set(m, "_Midtones", ...trackball(v.smh.midtones));
    set(m, "_Highlights", ...trackball(v.smh.highlights));
    set(m, "_ShaHiLimits", ...v.smh.limits);
    set(m, "_SplitShadows", v.splitToning.shadows[0], v.splitToning.shadows[1], v.splitToning.shadows[2], v.splitToning.balance / 100);
    set(m, "_SplitHighlights", v.splitToning.highlights[0], v.splitToning.highlights[1], v.splitToning.highlights[2], 0);
    // the colour curves, each baked into its strip
    const curves = [
      ["_CurveMaster", v.curves.master],
      ["_CurveRed", v.curves.red],
      ["_CurveGreen", v.curves.green],
      ["_CurveBlue", v.curves.blue],
      ["_CurveHueVsHue", v.curves.hueVsHue],
      ["_CurveHueVsSat", v.curves.hueVsSat],
      ["_CurveSatVsSat", v.curves.satVsSat],
      ["_CurveLumVsSat", v.curves.lumVsSat],
    ] as const;
    for (const [n, c] of curves) {
      const t = curve((x) => evalTextureCurve(c, x));
      this.curves.push(t);
      tex(m, n, t);
    }

    // lens distortion's constants
    const ld = v.lensDistortion;
    if (ld) {
      const amount = 1.6 * Math.max(Math.abs(ld.intensity * 100), 1);
      const theta = (Math.PI / 180) * Math.min(160, amount);
      const sigma = 2 * Math.tan(theta * 0.5);
      set(this.uber, "_Distortion_Params1", ld.center[0] * 2 - 1, ld.center[1] * 2 - 1, Math.max(ld.xMultiplier, 1e-4), Math.max(ld.yMultiplier, 1e-4));
      set(this.uber, "_Distortion_Params2", ld.intensity >= 0 ? theta : 1 / theta, sigma, 1 / ld.scale, ld.intensity * 100);
    }

    // the bokeh's kernel
    const dof = v.depthOfField;
    if (dof?.mode === 2) {
      const kernel = bokehKernel(dof.bladeCount, dof.bladeCurvature, dof.bladeRotation);
      const u = this.dof[2]?.uniforms._BokehKernel;
      if (u) u.value = kernel;
    }
  }

  /** the colour grading lookup's constants for its size */
  private setLutUniforms(): void {
    const size = this.applied.lutSize;
    const w = size * size;
    set(this.uber, "_Lut_Params", 1 / w, 1 / size, size - 1, Math.pow(2, this.volume.colorAdjustments.postExposure));
    tex(this.uber, "_InternalLut", this.lut.texture);
    set(this.lutBuilder, "_Lut_Params", size, 0.5 / w, 0.5 / size, size / (size - 1));
  }

  /** The targets remade for another pipeline asset (a change of the graphics level). */
  private apply(asset: PipelineAsset): void {
    const old = this.applied;
    this.applied = asset;
    if (asset.msaa !== old.msaa || asset.hdr !== old.hdr) {
      this.scene.depthTexture?.dispose();
      this.scene.dispose();
      this.scene = cameraTarget(asset);
      this.width = this.height = 0;
    }
    if (asset.lutSize !== old.lutSize) {
      this.lut.dispose();
      this.lut = lutTarget(asset.lutSize);
      this.lutBaked = false;
      this.setLutUniforms();
    }
    this.setSize(this.requested.width, this.requested.height);
  }

  /** The camera's size in pixels (the canvas's); the targets are its render scale share of it. */
  setSize(canvasWidth: number, canvasHeight: number): void {
    this.requested = { width: canvasWidth, height: canvasHeight };
    const scale = this.applied.renderScale;
    const width = Math.max(1, Math.floor(canvasWidth * scale));
    const height = Math.max(1, Math.floor(canvasHeight * scale));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.scene.setSize(width, height);
    this.disposeDofTargets();
    if (this.dof.length) {
      const hdr = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
      const hw = Math.max(1, width >> 1);
      const hh = Math.max(1, height >> 1);
      this.dofTargets = {
        coc: new THREE.WebGLRenderTarget(width, height, hdr),
        // the gaussian prefilter writes the half size circle of confusion and colour at once
        half: this.volume.depthOfField?.mode === 1 ? new THREE.WebGLRenderTarget(hw, hh, { ...hdr, count: 2 }) : null,
        ping: new THREE.WebGLRenderTarget(hw, hh, hdr),
        pong: new THREE.WebGLRenderTarget(hw, hh, hdr),
        out: new THREE.WebGLRenderTarget(width, height, hdr),
      };
    }
    for (const t of [...this.down, ...this.up]) t.dispose();
    this.down = [];
    this.up = [];
    const b = this.volume.bloom;
    if (!b) return;
    const mips = bloomMips(width, height, b.skipIterations);
    let w = width >> 1;
    let h = height >> 1;
    for (let i = 0; i < mips; i++) {
      if (i > 0) {
        w = Math.max(1, w >> 1);
        h = Math.max(1, h >> 1);
      }
      const opts = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
      this.down.push(new THREE.WebGLRenderTarget(w, h, opts));
      this.up.push(new THREE.WebGLRenderTarget(w, h, opts));
    }
  }

  private blit(material: THREE.RawShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  /** The camera target to draw the scene into for pipeline asset `asset` (the colour grading strip baked first, once). */
  begin(asset: PipelineAsset = this.applied): THREE.WebGLRenderTarget {
    if (asset !== this.applied) this.apply(asset);
    if (!this.lutBaked) {
      this.blit(this.lutBuilder, this.lut);
      this.lutBaked = true;
    }
    return this.scene;
  }

  /** Compiles the post-processing's programs (before the first frame). */
  precompile(): Promise<unknown> {
    const jobs: Promise<unknown>[] = [];
    for (const m of [...this.bloom, this.uber, this.lutBuilder, ...this.dof, ...(this.alphaCopy ? [this.alphaCopy] : [])]) {
      this.quad.material = m;
      jobs.push(this.renderer.compileAsync(this.quadScene, this.quadCamera));
    }
    return Promise.all(jobs).catch(() => undefined);
  }

  /** the post-processing reads the camera's depth texture (depth of field) */
  get needsDepth(): boolean {
    return this.dof.length > 0;
  }

  /**
   * The post-processing of what was drawn into the camera target, to the screen; `depth` the camera's depth texture
   * and `camera` its lens (depth of field).
   */
  finish(depth: THREE.Texture | null = null, camera: THREE.Camera | null = null): void {
    const r = this.renderer;
    let source = this.scene.texture;
    if (this.dofTargets && depth && camera) source = this.depthOfField(depth, camera);
    if (this.volume.bloom && this.down.length) {
      const [prefilter, blurX, blurY, upsample] = this.bloom as [THREE.RawShaderMaterial, THREE.RawShaderMaterial, THREE.RawShaderMaterial, THREE.RawShaderMaterial];
      tex(prefilter, "_SourceTex", source, this.scene);
      this.blit(prefilter, this.down[0]!);
      for (let i = 1; i < this.down.length; i++) {
        tex(blurX, "_SourceTex", this.down[i - 1]!.texture, this.down[i - 1]!);
        this.blit(blurX, this.up[i]!);
        tex(blurY, "_SourceTex", this.up[i]!.texture, this.up[i]!);
        this.blit(blurY, this.down[i]!);
      }
      for (let i = this.down.length - 2; i >= 0; i--) {
        const low = i === this.down.length - 2 ? this.down[i + 1]! : this.up[i + 1]!;
        tex(upsample, "_SourceTex", this.down[i]!.texture, this.down[i]!);
        tex(upsample, "_SourceTexLowMip", low.texture, low);
        this.blit(upsample, this.up[i]!);
      }
      tex(this.uber, "_Bloom_Texture", (this.down.length > 1 ? this.up[0]! : this.down[0]!).texture);
    }
    // the vignette's aspect (a rounded vignette is round on screen)
    const vg = this.volume.vignette;
    set(this.uber, "_Vignette_Params1", vg.color[0], vg.color[1], vg.color[2], vg.rounded ? this.width / this.height : 1);
    tex(this.uber, "_SourceTex", source, this.scene);
    if (this.alphaCopy) {
      // the scene's alpha first; the uber pass then writes the colour only
      tex(this.alphaCopy, "_SourceTex", source, this.scene);
      this.blit(this.alphaCopy, null);
      const autoClear = r.autoClear;
      r.autoClear = false;
      this.blit(this.uber, null);
      r.autoClear = autoClear;
      return;
    }
    this.blit(this.uber, null);
  }

  /** depth of field from the camera target into its result (the pipeline's gaussian or bokeh passes) */
  private depthOfField(depth: THREE.Texture, camera: THREE.Camera): THREE.Texture {
    const t = this.dofTargets!;
    const dof = this.volume.depthOfField!;
    const [coc, prefilter, blur1, blur2, composite] = this.dof as [THREE.RawShaderMaterial, THREE.RawShaderMaterial, THREE.RawShaderMaterial, THREE.RawShaderMaterial, THREE.RawShaderMaterial];
    const w = this.width;
    const h = this.height;
    const cam = camera as THREE.PerspectiveCamera;
    const near = cam.near ?? 0.3;
    const far = cam.far ?? 1000;
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    for (const m of this.dof) {
      set(m, "_SourceSize", w, h, 1 / w, 1 / h);
      set(m, "_DownSampleScaleFactor", 0.5, 0.5, 2, 2);
      set(m, "_ZBufferParams", 1 - far / near, far / near, (1 - far / near) / far, far / near / far);
      if (dof.mode === 1) {
        const farEnd = Math.max(dof.gaussianStart, dof.gaussianEnd);
        // a radius of 1 is 1 at 1080p (of the half size width, as the pipeline computes it), at most 2
        set(m, "_CoCParams", dof.gaussianStart, farEnd, Math.min(2, dof.gaussianMaxRadius * (hw / 1080)));
      } else {
        const F = dof.focalLength / 1000;
        const A = dof.focalLength / dof.aperture;
        const P = dof.focusDistance;
        set(m, "_CoCParams", P, (A * F) / (P - F), Math.min(0.05, 14 / h), 1 / (hw / hh));
      }
    }
    const source = this.scene.texture;
    tex(coc, "_CameraDepthTexture", depth);
    tex(coc, "_SourceTex", source);
    this.blit(coc, t.coc);
    if (dof.mode === 1) {
      const half = t.half!;
      tex(prefilter, "_ColorTexture", source);
      tex(prefilter, "_FullCoCTexture", t.coc.texture);
      this.blit(prefilter, half);
      const [halfCoC, halfColor] = half.textures as [THREE.Texture, THREE.Texture];
      for (const m of [blur1, blur2]) tex(m, "_HalfCoCTexture", halfCoC);
      tex(blur1, "_SourceTex", halfColor);
      this.blit(blur1, t.pong);
      tex(blur2, "_SourceTex", t.pong.texture);
      this.blit(blur2, t.ping);
      tex(composite, "_SourceTex", source);
      tex(composite, "_ColorTexture", t.ping.texture);
      tex(composite, "_FullCoCTexture", t.coc.texture);
    } else {
      tex(prefilter, "_SourceTex", source);
      tex(prefilter, "_FullCoCTexture", t.coc.texture);
      this.blit(prefilter, t.ping);
      tex(blur1, "_SourceTex", t.ping.texture);
      this.blit(blur1, t.pong);
      tex(blur2, "_SourceTex", t.pong.texture);
      this.blit(blur2, t.ping);
      tex(composite, "_SourceTex", source);
      tex(composite, "_DofTexture", t.ping.texture);
      tex(composite, "_FullCoCTexture", t.coc.texture);
    }
    this.blit(composite, t.out);
    return t.out.texture;
  }

  private disposeDofTargets(): void {
    const t = this.dofTargets;
    if (!t) return;
    for (const x of [t.coc, t.half, t.ping, t.pong, t.out]) x?.dispose();
    this.dofTargets = null;
  }

  dispose(): void {
    this.disposeDofTargets();
    for (const m of this.dof) m.dispose();
    this.scene.depthTexture?.dispose();
    for (const t of [this.scene, this.lut, ...this.down, ...this.up]) t.dispose();
    for (const m of [...this.bloom, this.uber, this.lutBuilder, ...(this.alphaCopy ? [this.alphaCopy] : [])]) m.dispose();
    for (const c of this.curves) c.dispose();
    this.black.dispose();
    this.geometry.dispose();
  }
}
