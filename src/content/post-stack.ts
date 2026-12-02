// A camera's post-processing from the volumes it is in (pure: the main thread blends them as their weights change):
// each volume's profile as the settings it overrides (its active effects only), stacked in priority order, each
// override moving the value from what the volumes below left (or the effect's default) towards its own by the volume's
// weight (numbers and colours in between; switches and modes once the weight is above 0), as the pipeline's volume
// stack does. The result is what three/unity-post.ts runs: bloom, vignette, the colour grading's effects, depth of field,
// lens distortion, colour curves.

type Rgb = [number, number, number];
type V4 = [number, number, number, number];

/**
 * The volume's effects as the pipeline's post-processing reads them (three/unity-post.ts), each parameter the
 * profile's override or the effect's default. Colours as stored.
 */
export interface PostVolume {
  /** null: bloom off (no component, or intensity 0) */
  bloom: { threshold: number; intensity: number; scatter: number; tint: Rgb; clamp: number; highQuality: boolean; skipIterations: number } | null;
  vignette: { color: Rgb; center: [number, number]; intensity: number; smoothness: number; rounded: boolean };
  colorAdjustments: { postExposure: number; contrast: number; colorFilter: Rgb; hueShift: number; saturation: number };
  whiteBalance: { temperature: number; tint: number };
  /** rows: red out, green out, blue out; columns: red, green, blue in (percent) */
  channelMixer: [Rgb, Rgb, Rgb];
  liftGammaGain: { lift: V4; gamma: V4; gain: V4 };
  /** shadows / midtones / highlights (rgb + weight in w) and their limits (shadows start, end, highlights start, end) */
  smh: { shadows: V4; midtones: V4; highlights: V4; limits: V4 };
  splitToning: { shadows: V4; highlights: V4; balance: number };
  /** 0 none, 1 neutral, 2 ACES */
  tonemapping: 0 | 1 | 2;
  /** null: off */
  depthOfField: DepthOfField | null;
  /** null: off (no intensity) */
  lensDistortion: { intensity: number; xMultiplier: number; yMultiplier: number; center: [number, number]; scale: number } | null;
  /** the colour curves (each the profile's or the effect's default) */
  curves: Record<CurveName, TextureCurve>;
}

/** depth of field: gaussian (mode 1: a blur beyond a far range) or bokeh (mode 2: a lens focused at a distance) */
export interface DepthOfField {
  mode: 1 | 2;
  gaussianStart: number;
  gaussianEnd: number;
  gaussianMaxRadius: number;
  highQuality: boolean;
  focusDistance: number;
  aperture: number;
  focalLength: number;
  bladeCount: number;
  bladeCurvature: number;
  bladeRotation: number;
}

export type CurveName = "master" | "red" | "green" | "blue" | "hueVsHue" | "hueVsSat" | "satVsSat" | "lumVsSat";

/** a colour curve: its keys (time, value, in slope, out slope, flattened), the value without keys, looping (hue) */
export interface TextureCurve {
  keys: number[];
  zero: number;
  loop: boolean;
  range: number;
}

/** the colour curves' defaults: identity for the master and channels, flat 0.5 for the secondary ones */
const IDENTITY_CURVE: TextureCurve = { keys: [0, 0, 1, 1, 1, 1, 1, 1], zero: 0, loop: false, range: 1 };
const CURVE_DEFAULTS: Record<CurveName, TextureCurve> = {
  master: IDENTITY_CURVE,
  red: IDENTITY_CURVE,
  green: IDENTITY_CURVE,
  blue: IDENTITY_CURVE,
  hueVsHue: { keys: [], zero: 0.5, loop: true, range: 1 },
  hueVsSat: { keys: [], zero: 0.5, loop: true, range: 1 },
  satVsSat: { keys: [], zero: 0.5, loop: false, range: 1 },
  lumVsSat: { keys: [], zero: 0.5, loop: false, range: 1 },
};

/** a profile's texture curve value */
function textureCurve(v: unknown, d: TextureCurve): TextureCurve {
  const c = v as { m_Loop?: unknown; m_ZeroValue?: number; m_Range?: number; m_Curve?: { m_Curve?: { time: number; value: number; inSlope: number; outSlope: number }[] } } | undefined;
  if (!c) return d;
  const fin = (x: number) => (Number.isFinite(x) ? x : 0);
  return { keys: (c.m_Curve?.m_Curve ?? []).flatMap((k) => [k.time, k.value, fin(k.inSlope), fin(k.outSlope)]), zero: Number(c.m_ZeroValue ?? d.zero), loop: !!c.m_Loop, range: Number(c.m_Range ?? 1) };
}

const rgb = (c: { r: number; g: number; b: number }): Rgb => [c.r, c.g, c.b];
const v4 = (c: { x: number; y: number; z: number; w: number }): V4 => [c.x, c.y, c.z, c.w];
const WHITE = { r: 1, g: 1, b: 1 };
/** a trackball's neutral value (white, no offset) */
const NEUTRAL = { x: 1, y: 1, z: 1, w: 0 };

/** an effect's overridden settings, by name (the stored values) */
export type EffectOverrides = Record<string, unknown>;
/** a profile as the settings it overrides: its active effects by script name */
export type PostOverrides = Record<string, EffectOverrides>;
/** a volume in a camera's stack: its profile's overrides and how much of them it gives (0..1) */
export interface StackedVolume {
  overrides: PostOverrides;
  weight: number;
}

/** settings that switch rather than blend (modes, counts) */
const SWITCHED = new Set(["mode", "bladeCount", "skipIterations"]);

/** `to` over `from` by weight `t` (Unity's parameter interpolation: numbers and vectors in between, the rest switched) */
function interp(name: string, from: unknown, to: unknown, t: number): unknown {
  if (t <= 0) return from;
  if (typeof to === "number" && typeof from === "number" && !SWITCHED.has(name)) return from + (to - from) * t;
  if (to && from && typeof to === "object" && typeof from === "object" && !("m_Curve" in to)) {
    const a = from as Record<string, unknown>;
    const b = to as Record<string, unknown>;
    if (Object.values(b).every((v) => typeof v === "number")) return Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof a[k] === "number" ? (a[k] as number) + ((v as number) - (a[k] as number)) * t : v]));
  }
  return to;
}

/**
 * The post-processing of a stack of volumes (lowest priority first); null when the stack is empty. A setting no volume
 * overrides keeps its effect's default.
 */
export function postFromStack(stack: readonly StackedVolume[]): PostVolume | null {
  if (!stack.length) return null;
  const param = <T>(effect: string, name: string, d: T): T => {
    let v: unknown = d;
    for (const s of stack) {
      const e = s.overrides[effect];
      if (e && name in e) v = interp(name, v, e[name], Math.min(1, Math.max(0, s.weight)));
    }
    return v as T;
  };
  return postOf(param);
}

function postOf(param: <T>(effect: string, name: string, d: T) => T): PostVolume {
  const num = (c: string, name: string, d: number) => Number(param(c, name, d));
  const dofMode = num("DepthOfField", "mode", 0);
  const ldIntensity = num("LensDistortion", "intensity", 0);
  const ldx = num("LensDistortion", "xMultiplier", 1);
  const ldy = num("LensDistortion", "yMultiplier", 1);
  const intensity = num("Bloom", "intensity", 0);
  const grey = { r: 0.5, g: 0.5, b: 0.5, a: 1 };
  const rgba = (c: { r: number; g: number; b: number; a?: number }): V4 => [c.r, c.g, c.b, c.a ?? 1];
  return {
    bloom:
      intensity > 0
        ? {
            threshold: num("Bloom", "threshold", 0.9),
            intensity,
            scatter: num("Bloom", "scatter", 0.7),
            tint: rgb(param("Bloom", "tint", WHITE)),
            clamp: num("Bloom", "clamp", 65472),
            highQuality: !!param("Bloom", "highQualityFiltering", false),
            skipIterations: num("Bloom", "skipIterations", 1),
          }
        : null,
    vignette: {
      color: rgb(param("Vignette", "color", { r: 0, g: 0, b: 0 })),
      center: ((c) => [c.x, c.y] as [number, number])(param("Vignette", "center", { x: 0.5, y: 0.5 })),
      intensity: num("Vignette", "intensity", 0),
      smoothness: num("Vignette", "smoothness", 0.2),
      rounded: !!param("Vignette", "rounded", false),
    },
    colorAdjustments: {
      postExposure: num("ColorAdjustments", "postExposure", 0),
      contrast: num("ColorAdjustments", "contrast", 0),
      colorFilter: rgb(param("ColorAdjustments", "colorFilter", WHITE)),
      hueShift: num("ColorAdjustments", "hueShift", 0),
      saturation: num("ColorAdjustments", "saturation", 0),
    },
    whiteBalance: { temperature: num("WhiteBalance", "temperature", 0), tint: num("WhiteBalance", "tint", 0) },
    channelMixer: [
      [num("ChannelMixer", "redOutRedIn", 100), num("ChannelMixer", "redOutGreenIn", 0), num("ChannelMixer", "redOutBlueIn", 0)],
      [num("ChannelMixer", "greenOutRedIn", 0), num("ChannelMixer", "greenOutGreenIn", 100), num("ChannelMixer", "greenOutBlueIn", 0)],
      [num("ChannelMixer", "blueOutRedIn", 0), num("ChannelMixer", "blueOutGreenIn", 0), num("ChannelMixer", "blueOutBlueIn", 100)],
    ],
    liftGammaGain: { lift: v4(param("LiftGammaGain", "lift", NEUTRAL)), gamma: v4(param("LiftGammaGain", "gamma", NEUTRAL)), gain: v4(param("LiftGammaGain", "gain", NEUTRAL)) },
    smh: {
      shadows: v4(param("ShadowsMidtonesHighlights", "shadows", NEUTRAL)),
      midtones: v4(param("ShadowsMidtonesHighlights", "midtones", NEUTRAL)),
      highlights: v4(param("ShadowsMidtonesHighlights", "highlights", NEUTRAL)),
      limits: [num("ShadowsMidtonesHighlights", "shadowsStart", 0), num("ShadowsMidtonesHighlights", "shadowsEnd", 0.3), num("ShadowsMidtonesHighlights", "highlightsStart", 0.55), num("ShadowsMidtonesHighlights", "highlightsEnd", 1)],
    },
    splitToning: { shadows: rgba(param("SplitToning", "shadows", grey)), highlights: rgba(param("SplitToning", "highlights", grey)), balance: num("SplitToning", "balance", 0) },
    tonemapping: Math.min(2, Math.max(0, num("Tonemapping", "mode", 0))) as 0 | 1 | 2,
    depthOfField:
      dofMode === 1 || dofMode === 2
        ? {
            mode: dofMode,
            gaussianStart: num("DepthOfField", "gaussianStart", 10),
            gaussianEnd: num("DepthOfField", "gaussianEnd", 30),
            gaussianMaxRadius: num("DepthOfField", "gaussianMaxRadius", 1),
            highQuality: !!param("DepthOfField", "highQualitySampling", false),
            focusDistance: num("DepthOfField", "focusDistance", 10),
            aperture: num("DepthOfField", "aperture", 5.6),
            focalLength: num("DepthOfField", "focalLength", 50),
            bladeCount: num("DepthOfField", "bladeCount", 5),
            bladeCurvature: num("DepthOfField", "bladeCurvature", 1),
            bladeRotation: num("DepthOfField", "bladeRotation", 0),
          }
        : null,
    lensDistortion:
      Math.abs(ldIntensity) > 0 && (ldx > 0 || ldy > 0)
        ? { intensity: ldIntensity, xMultiplier: ldx, yMultiplier: ldy, center: ((c) => [c.x, c.y] as [number, number])(param("LensDistortion", "center", { x: 0.5, y: 0.5 })), scale: num("LensDistortion", "scale", 1) }
        : null,
    curves: Object.fromEntries((Object.keys(CURVE_DEFAULTS) as CurveName[]).map((k) => [k, textureCurve(param("ColorCurves", k, undefined), CURVE_DEFAULTS[k])])) as Record<CurveName, TextureCurve>,
  };
}
