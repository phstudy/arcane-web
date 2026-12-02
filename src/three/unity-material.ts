// The original's own shader programs on three.js: a material's pass compiled from its GLSL ES text (src/unity/shader.ts)
// and fed the uniforms the engine gives it — the material's properties by name (with each texture's _ST, _TexelSize
// and _HDR), the object's and camera's matrices, time, fog, the main light, the ambient as spherical harmonics, the
// lightmap — and drawn with the pass's render state.
//
// Spaces: the scene graph is three.js space (Unity's x mirrored). The shaders get Unity space: object → world is
// S · modelMatrix (S mirrors x), world → view is viewMatrix · S, so world positions, normals and directions are the
// original's while the picture is three's. Mesh texture coordinates are given as the original's (v is flipped back
// here) and every 2D texture lookup flips v again, because textures are uploaded top row first.
import * as THREE from "three";
import type { ArenaEnvironment, LightShadows } from "../content/arena";
import type { UnitTexture } from "../content/unit";
import type { GpuFormat, GpuImage } from "../unity/texture";
import type { ShaderPass, ShaderVariant, StateValue, UnityShader } from "../unity/shader";
import { realNow } from "../motion/clock";
import { probeConstants, shConstants, type ProbeLighting } from "./light-probes";

export type Vec4 = [number, number, number, number];

/** a material as its shader reads it */
export interface UnityMaterialInput {
  shader: UnityShader;
  keywords: readonly string[];
  floats: Readonly<Record<string, number>>;
  colors: Readonly<Record<string, Vec4>>;
  textures: Readonly<Record<string, { texture: THREE.Texture | null; st: Vec4 }>>;
  /** the material's render queue (-1: the shader's) */
  queue: number;
}

/** A realtime light as the scene has it (Unity world space). */
export interface UnityLight {
  /** 0 spot, 1 directional, 2 point */
  type: number;
  /** colour × intensity (gamma: the project's lights do not use linear intensity) */
  color: readonly [number, number, number];
  position: readonly [number, number, number];
  /** the light's +z axis (where it points) */
  forward: readonly [number, number, number];
  range: number;
  /** a spot light's outer and inner cone angles (full angles, degrees; inner null: the engine's default) */
  spotAngle: number;
  innerSpotAngle: number | null;
  /** the layers it lights */
  cullingMask: number;
  /** a mixed light's lighting mode (0 indirect only, 1 shadow mask, 2 subtractive); absent: not mixed */
  mixed?: number;
  /** URP's main light candidate order: RenderSettings' sun first */
  sun?: boolean;
  /** the shadows it casts (absent or null: none) */
  shadows?: LightShadows | null;
}

/** the scrim colour that leaves the scene as it is (the game's default) */
export const SCRIM_CLEAR: Vec4 = [1, 1, 1, 1];
/** the battle's scrim while a target or spawn point is picked: black over 73 % */
export const SCRIM_DIM: Vec4 = [0, 0, 0, 0.73333335];

/** the most additional lights the programs' arrays hold, and how many may light one object (the pipeline asset's) */
export const MAX_VISIBLE_LIGHTS = 32;
export const PER_OBJECT_LIGHTS = 2;

/** What a scene gives every original material it draws; the scene updates it (no new objects per frame). */
export class UnityEnv {
  /** seconds */
  time = 0;
  deltaTime = 1 / 60;
  /** RenderSettings' fog (mode 1 linear, 2 exponential, 3 exponential squared); null: none */
  fog: { mode: number; color: THREE.Vector3; density: number; start: number; end: number } | null = null;
  /** keywords the scene turns on for every material (fog, the pipeline's light keywords; LIGHTMAP_ON is per mesh) */
  readonly keywords = new Set<string>(["_ADDITIONAL_LIGHTS"]);
  /** the drawing buffer size in pixels */
  readonly screen = new THREE.Vector2(1, 1);
  /** the ambient as the programs' spherical harmonics constants: SHAr, SHAg, SHAb, SHBr, SHBg, SHBb, SHC */
  readonly sh = Array.from({ length: 7 }, () => new THREE.Vector4());
  /** the light probes that light the renderers blending them (in place of `sh`); null: every renderer takes `sh` */
  probes: ProbeLighting | null = null;
  /** URP's indirect specular colour for programs without reflections */
  readonly glossyEnvironment = new THREE.Vector4();
  /** the reflection probe (RenderSettings' reflection cube) and how its texels decode */
  reflection: THREE.CubeTexture | null = null;
  readonly reflectionHDR = new THREE.Vector4(1, 1, 0, 0);
  /** values the game's own code sets for every material (Shader.SetGlobal*), by uniform name */
  readonly globals = new Map<string, { value: unknown }>();
  /** URP's light constants (filled by setLights) */
  readonly mainLightPosition = new THREE.Vector4(0, 0, 1, 0);
  readonly mainLightColor = new THREE.Vector4(0, 0, 0, 0);
  mainLightMask = 0;
  readonly additionalCount = new THREE.Vector4();
  readonly additionalPosition = vec4s(MAX_VISIBLE_LIGHTS);
  readonly additionalColor = vec4s(MAX_VISIBLE_LIGHTS);
  readonly additionalAttenuation = vec4s(MAX_VISIBLE_LIGHTS);
  readonly additionalSpotDir = vec4s(MAX_VISIBLE_LIGHTS);
  /** the additional lights (as in the arrays), for the per-object light lists */
  readonly additional: UnityLight[] = [];
  /** the main light's shadows (null: it casts none); the camera draws the shadow map (three/unity-camera.ts) */
  mainShadows: LightShadows | null = null;
  /** the main light's shadow map as the camera last drew it (depth, compared) */
  shadowMap: THREE.DepthTexture | null = null;
  /** URP's shadow constants: world → shadow map (5 matrices: the cascade's and no-op ones), strength / fade, bias */
  readonly worldToShadow = vec4s(20);
  readonly shadowParams = new THREE.Vector4();
  readonly shadowmapSize = new THREE.Vector4();
  readonly shadowOffsets = vec4s(4);
  readonly shadowBias = new THREE.Vector4();
  /** the main light's direction (towards the light) for the shadow caster programs */
  readonly lightDirection = new THREE.Vector3(0, 0, 1);
  /** RenderSettings' subtractive shadow colour (mixed lighting) */
  readonly subtractiveShadowColor = new THREE.Vector4(0.42, 0.478, 0.627, 1);
  /** the camera's depth texture (the opaque objects' depth) as the camera last drew it */
  depthTexture: THREE.Texture | null = null;
  /** a program drawn in this scene reads the camera's depth texture (the camera then provides one) */
  readsDepth = false;

  constructor() {
    this.setFlatAmbient([0.2, 0.2, 0.2], 0);
    // the game clears its global shader properties at start: the scrim colour white (no dimming)
    this.globals.set("_ScrimColor", { value: new THREE.Vector4(...SCRIM_CLEAR) });
  }

  /**
   * The scene's scrim colour, which the scrimable shaders fade towards (lerp(c, c · rgb, a)): the game dims the
   * battle's scene with SCRIM_DIM while the player picks a target or a spawn point, and sets SCRIM_CLEAR again after.
   */
  setScrimColor(rgba: Vec4): void {
    (this.globals.get("_ScrimColor")!.value as THREE.Vector4).set(...rgba);
  }

  /**
   * The scene's realtime lights as URP hands them to the programs: the main light (RenderSettings' sun, else the
   * brightest directional light) and the others in the additional light arrays.
   */
  setLights(lights: readonly UnityLight[]): void {
    let main = -1;
    lights.forEach((l, i) => {
      if (l.type !== 1) return;
      const m = lights[main];
      if (!m || (l.sun && !m.sun) || (!m.sun && luminance(l.color) > luminance(m.color))) main = i;
    });
    const ml = lights[main];
    if (ml) {
      this.mainLightPosition.set(-ml.forward[0], -ml.forward[1], -ml.forward[2], 0);
      this.mainLightColor.set(ml.color[0], ml.color[1], ml.color[2], 1);
      this.mainLightMask = ml.cullingMask;
    } else {
      this.mainLightPosition.set(0, 0, 1, 0);
      this.mainLightColor.set(0, 0, 0, 0);
      this.mainLightMask = 0;
    }
    this.additional.length = 0;
    for (let i = 0; i < lights.length && this.additional.length < MAX_VISIBLE_LIGHTS; i++) {
      if (i === main) continue;
      const l = lights[i]!;
      const k = this.additional.length;
      this.additional.push(l);
      lightConstants(l, this.additionalPosition[k]!, this.additionalColor[k]!, this.additionalAttenuation[k]!, this.additionalSpotDir[k]!);
    }
    this.additionalCount.set(this.additional.length ? PER_OBJECT_LIGHTS : 0, 0, 0, 0);
    // the main light's shadows (the pipeline assets draw them) and, for a mixed light baked subtractively, URP's
    // subtractive mixing of the realtime shadow into the lightmaps
    this.mainShadows = ml?.shadows ?? null;
    this.lightDirection.set(this.mainLightPosition.x, this.mainLightPosition.y, this.mainLightPosition.z);
    toggle(this.keywords, "_MAIN_LIGHT_SHADOWS", !!this.mainShadows);
    const subtractive = !!this.mainShadows && ml?.mixed === 2;
    toggle(this.keywords, "_MIXED_LIGHTING_SUBTRACTIVE", subtractive);
    toggle(this.keywords, "LIGHTMAP_SHADOW_MIXING", subtractive);
  }

  /**
   * The baked ambient probe (27 coefficients, r g b × 9, linear and already normalised as the engine keeps them) as
   * the programs' constants, and URP's glossy environment colour from its constant band.
   */
  setProbe(sh: readonly number[], reflectionIntensity: number): void {
    shConstants(sh, this.sh);
    this.glossyEnvironment.set(linearToSrgb((sh[0] ?? 0) * reflectionIntensity), linearToSrgb((sh[9] ?? 0) * reflectionIntensity), linearToSrgb((sh[18] ?? 0) * reflectionIntensity), 1);
  }

  /**
   * A flat ambient colour (gamma) as the programs' harmonics (the constant band, linear: the programs convert it back
   * to gamma) and URP's glossy environment colour from it and the reflection intensity.
   */
  setFlatAmbient(color: readonly [number, number, number], reflectionIntensity: number): void {
    for (const v of this.sh) v.set(0, 0, 0, 0);
    const lin = color.map(srgbToLinear);
    this.sh[0]!.w = lin[0]!;
    this.sh[1]!.w = lin[1]!;
    this.sh[2]!.w = lin[2]!;
    this.glossyEnvironment.set(linearToSrgb(lin[0]! * reflectionIntensity), linearToSrgb(lin[1]! * reflectionIntensity), linearToSrgb(lin[2]! * reflectionIntensity), 1);
  }
}

/**
 * A scene's RenderSettings on the environment: its lights, the ambient (flat colour, or the baked probe in skybox
 * mode), the reflection cube with its decoding (the mobile "double LDR" encoding, × the reflection intensity) and fog.
 */
export function applyEnvironment(env: UnityEnv, lights: readonly UnityLight[], e: ArenaEnvironment, reflection: THREE.CubeTexture | null): void {
  env.setLights(lights);
  if (e.ambientMode === 0 && e.ambientProbe) env.setProbe(e.ambientProbe, e.reflection.intensity);
  else env.setFlatAmbient(e.ambientColor, e.reflection.intensity);
  env.reflection = reflection;
  env.reflectionHDR.set(2 * e.reflection.intensity, 1, 0, 0);
  if (e.subtractiveShadowColor) env.subtractiveShadowColor.set(...e.subtractiveShadowColor, 1);
  for (const k of ["FOG_LINEAR", "FOG_EXP", "FOG_EXP2"]) env.keywords.delete(k);
  env.fog = e.fog ? { mode: e.fog.mode, color: new THREE.Vector3(...e.fog.color), density: e.fog.density, start: e.fog.start, end: e.fog.end } : null;
  if (e.fog) env.keywords.add(e.fog.mode === 2 ? "FOG_EXP" : e.fog.mode === 3 ? "FOG_EXP2" : "FOG_LINEAR");
}

/**
 * The scene's global unit rim as its script hands it to every material: the rim light's colour, the direction it
 * points (here three.js space, mirrored back), and the range.
 */
export function setGlobalRim(env: UnityEnv, rim: { color: readonly number[]; dir: readonly number[]; min: number; max: number }): void {
  env.globals.set("_GlobalUnitRimColor", { value: new THREE.Vector4(rim.color[0], rim.color[1], rim.color[2], rim.color[3]) });
  env.globals.set("_GlobalUnitRimDir", { value: new THREE.Vector4(-rim.dir[0]!, rim.dir[1], rim.dir[2], 0) });
  env.globals.set("_GlobalUnitRimMin", { value: rim.min });
  env.globals.set("_GlobalUnitRimMax", { value: rim.max });
}

/**
 * A cube map (its six faces stacked, each top row first) as the GPU samples the original's: each face's rows bottom
 * first, as the engine keeps and uploads them, so a direction in the original's space samples the same texel.
 */
export function cubeTexture(t: UnitTexture): THREE.CubeTexture {
  if (t.gpu) {
    // the faces' GPU data as stored: rows bottom first, as the engine uploads a cube face
    const faces = t.gpu.map(gpuTexture);
    const f0 = t.gpu[0]!;
    const cube =
      f0.format === "rgba8"
        ? new THREE.CubeTexture(faces as unknown as HTMLImageElement[])
        : // three.js samples a compressed cube map as a cube map (isCubeTexture); its type is not a CubeTexture's
          (new THREE.CompressedCubeTexture(faces as THREE.CompressedTexture[], PIXEL_FORMATS[f0.format] as THREE.CompressedPixelFormat) as unknown as THREE.CubeTexture);
    cube.colorSpace = THREE.NoColorSpace;
    cube.magFilter = THREE.LinearFilter;
    // RGBA faces make their levels; compressed ones have their stored levels (or only their image)
    cube.generateMipmaps = f0.format === "rgba8";
    cube.minFilter = cube.generateMipmaps || f0.levels.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    cube.needsUpdate = true;
    return cube;
  }
  const w = t.width;
  const h = t.height / 6;
  let rgba = t.rgba;
  if (!rgba) {
    const c = new OffscreenCanvas(t.width, t.height);
    const g = c.getContext("2d")!;
    g.drawImage(t.bitmap!, 0, 0);
    rgba = new Uint8Array(g.getImageData(0, 0, t.width, t.height).data.buffer);
  }
  const row = w * 4;
  const faces = Array.from({ length: 6 }, (_, f) => {
    const data = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) data.set(rgba.subarray((f * h + (h - 1 - y)) * row, (f * h + h - y) * row), y * row);
    const face = new THREE.DataTexture(data, w, h);
    face.needsUpdate = true;
    return face;
  });
  const cube = new THREE.CubeTexture(faces as unknown as HTMLImageElement[]);
  cube.colorSpace = THREE.NoColorSpace;
  cube.magFilter = THREE.LinearFilter;
  cube.minFilter = THREE.LinearMipmapLinearFilter;
  cube.generateMipmaps = true;
  cube.needsUpdate = true;
  return cube;
}

const toggle = (set: Set<string>, k: string, on: boolean): void => void (on ? set.add(k) : set.delete(k));

const luminance = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

/** URP's constants for an additional light: position (or direction), colour, distance / cone attenuation, spot axis */
export function lightConstants(l: UnityLight, pos: THREE.Vector4, color: THREE.Vector4, atten: THREE.Vector4, spot: THREE.Vector4): void {
  if (l.type === 1) pos.set(-l.forward[0], -l.forward[1], -l.forward[2], 0);
  else pos.set(l.position[0], l.position[1], l.position[2], 1);
  color.set(l.color[0], l.color[1], l.color[2], 1);
  atten.set(0, 1, 0, 1);
  spot.set(0, 0, 1, 0);
  if (l.type !== 1) {
    // a mobile target: full light up to 80 % of the range, none at the range
    const rangeSq = l.range * l.range;
    const fadeRangeSq = 0.64 * rangeSq - rangeSq;
    atten.x = 1 / fadeRangeSq;
    atten.y = -rangeSq / fadeRangeSq;
  }
  if (l.type === 0) {
    spot.set(-l.forward[0], -l.forward[1], -l.forward[2], 0);
    const rad = Math.PI / 180;
    const cosOuter = Math.cos(l.spotAngle * rad * 0.5);
    const cosInner = l.innerSpotAngle !== null ? Math.cos(l.innerSpotAngle * rad * 0.5) : Math.cos(2 * Math.atan((Math.tan(l.spotAngle * 0.5 * rad) * (64 - 18)) / 64) * 0.5);
    const inv = 1 / Math.max(0.001, cosInner - cosOuter);
    atten.z = inv;
    atten.w = -cosOuter * inv;
  }
}

/** LightModes drawn by the forward renderer (others are shadow, depth or meta passes); tags compare without case */
const DRAWN = new Set(["", "srpdefaultunlit", "universalforward", "lightweightforward", "always", "forwardbase"]);
/** the passes the camera draws for the shadow map and the depth prepass */
const SHADOW_CASTER = "shadowcaster";
const DEPTH_ONLY = "depthonly";
/** engine textures drawn by a camera (rows bottom first: sampled without the flip) */
const CAMERA_TEXTURES = ["_CameraDepthTexture", "_CameraOpaqueTexture"];

const BLEND: Record<number, THREE.BlendingDstFactor> = {
  0: THREE.ZeroFactor,
  1: THREE.OneFactor,
  2: THREE.DstColorFactor,
  3: THREE.SrcColorFactor,
  4: THREE.OneMinusDstColorFactor,
  5: THREE.SrcAlphaFactor,
  6: THREE.OneMinusSrcColorFactor,
  7: THREE.DstAlphaFactor,
  8: THREE.OneMinusDstAlphaFactor,
  9: THREE.SrcAlphaSaturateFactor as THREE.BlendingDstFactor,
  10: THREE.OneMinusSrcAlphaFactor,
};
const DEPTH: Record<number, THREE.DepthModes> = { 1: THREE.NeverDepth, 2: THREE.LessDepth, 3: THREE.EqualDepth, 4: THREE.LessEqualDepth, 5: THREE.GreaterDepth, 6: THREE.NotEqualDepth, 7: THREE.GreaterEqualDepth, 8: THREE.AlwaysDepth };
const OPS: Record<number, THREE.BlendingEquation> = { 0: THREE.AddEquation, 1: THREE.SubtractEquation, 2: THREE.ReverseSubtractEquation, 3: THREE.MinEquation, 4: THREE.MaxEquation };

/**
 * The program a pass runs for the enabled keywords, the closest the shader has: the fewest keywords that are not
 * enabled, then the most that are (an exact match when there is one; the keyword-less one when nothing else fits). A
 * shader built only with some keyword on (its emission) is drawn with those programs by a material without it.
 */
export function pickVariant(pass: ShaderPass, enabled: ReadonlySet<string>): ShaderVariant | null {
  let best: ShaderVariant | null = null;
  let bestOff = Infinity;
  let bestOn = -1;
  for (const v of pass.variants) {
    const on = v.keywords.filter((k) => enabled.has(k)).length;
    const off = v.keywords.length - on;
    if (off < bestOff || (off === bestOff && on > bestOn)) [best, bestOff, bestOn] = [v, off, on];
  }
  return best;
}

/** The value of a state entry for a material (its float property when the state names one). */
export const stateOf = (v: StateValue, floats: Readonly<Record<string, number>>): number => (v.prop !== null ? (floats[v.prop] ?? v.value) : v.value);

/**
 * Lookups of 2D textures that hold rows top first (everything decoded from the content: Unity keeps rows bottom
 * first, as GL samples them) flip v; textures drawn by a camera hold rows bottom first and are sampled as they are.
 */
const FLIP_HELPERS = (fragment: boolean) => /* glsl */ `
vec4 u_texture(sampler2D s, vec2 c) { return texture(s, vec2(c.x, 1.0 - c.y)); }
${fragment ? "vec4 u_texture(sampler2D s, vec2 c, float b) { return texture(s, vec2(c.x, 1.0 - c.y), b); }" : ""}
vec4 u_textureLod(sampler2D s, vec2 c, float l) { return textureLod(s, vec2(c.x, 1.0 - c.y), l); }
`;

/**
 * Skinning before the program reads its vertex: the position, normal and tangent the program declares become the
 * skinned ones (three.js' bone texture and bind matrices, set by the renderer for a skinned mesh).
 */
const SKIN_HELPERS = (inputs: readonly (readonly [string, number])[]) => {
  const set = (n: string, dim: number): string => {
    const v = n === "POSITION0" ? `(m * vec4(in_${n}.xyz, 1.0)).xyz` : n === "TANGENT0" ? `normalize((m * vec4(in_${n}.xyz, 0.0)).xyz)` : `(m * vec4(in_${n}.xyz, 0.0)).xyz`;
    return dim === 3 ? `  s_${n} = ${v};` : `  s_${n} = vec4(${v}, in_${n}.w);`;
  };
  return /* glsl */ `
uniform highp mat4 bindMatrix;
uniform highp mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;
in highp vec4 skinIndex;
in highp vec4 skinWeight;
${inputs.map(([n, dim]) => `highp vec${dim} s_${n};`).join("\n")}
highp mat4 u_bone(float i) {
  int size = textureSize(boneTexture, 0).x;
  int j = int(i) * 4;
  return mat4(texelFetch(boneTexture, ivec2(j % size, j / size), 0), texelFetch(boneTexture, ivec2((j + 1) % size, (j + 1) / size), 0),
    texelFetch(boneTexture, ivec2((j + 2) % size, (j + 2) / size), 0), texelFetch(boneTexture, ivec2((j + 3) % size, (j + 3) / size), 0));
}
void u_skin() {
  highp mat4 m = u_bone(skinIndex.x) * skinWeight.x + u_bone(skinIndex.y) * skinWeight.y + u_bone(skinIndex.z) * skinWeight.z + u_bone(skinIndex.w) * skinWeight.w;
  m = bindMatrixInverse * m * bindMatrix;
${inputs.map(([n, dim]) => set(n, dim)).join("\n")}
}
`;
};

/** How a program's text is made ready: its unflipped samplers (camera textures) and whether its mesh is skinned */
export interface ProgramOptions {
  /** 2D samplers bound to textures whose rows are bottom first (no flip) */
  bottomUp?: ReadonlySet<string>;
  skinned?: boolean;
}

/** The vertex and fragment parts of a program text, ready for WebGL 2 (GLSL ES 3.00, plain uniforms). */
export function splitProgram(code: string, options: ProgramOptions = {}): { vertex: string; fragment: string } {
  const part = (name: string) => {
    const m = new RegExp(`#ifdef ${name}\\n([\\s\\S]*?)\\n#endif\\s*(?=#ifdef (?:VERTEX|FRAGMENT)|$)`).exec(code);
    if (!m) throw new Error(`no ${name} part`);
    let s = m[1]!.replace(/^\s*#version[^\n]*\n/, "");
    s = s.replace(/#define HLSLCC_ENABLE_UNIFORM_BUFFERS 1/, "#define HLSLCC_ENABLE_UNIFORM_BUFFERS 0").replace(/#define UNITY_SUPPORTS_UNIFORM_LOCATION 1/, "#define UNITY_SUPPORTS_UNIFORM_LOCATION 0");
    // GLSL ES 3.00 takes locations only on the vertex inputs and the fragment outputs: not on the varyings between them
    s = s.replace(name === "VERTEX" ? /layout\s*\(\s*location\s*=\s*\d+\s*\)\s*(?=out\b)/g : /layout\s*\(\s*location\s*=\s*\d+\s*\)\s*(?=in\b)/g, "");
    // every lookup of a 2D sampler holding rows top first goes through the flipping helpers
    const flipped = new Set([...declaredUniforms(s)].filter(([n, [t]]) => t === "sampler2D" && !options.bottomUp?.has(n)).map(([n]) => n));
    s = s.replace(/\btexture(Lod)?\s*\(\s*(\w+)\s*,/g, (all, lod: string | undefined, sampler: string) => (flipped.has(sampler) ? `u_texture${lod ?? ""}(${sampler},` : all));
    const helpers = flipped.size ? FLIP_HELPERS(name === "FRAGMENT") : "";
    if (name === "VERTEX" && options.skinned) {
      const inputs: [string, number][] = [];
      for (const n of ["POSITION0", "NORMAL0", "TANGENT0"]) {
        const decl = new RegExp(`\\bin\\s+(?:highp\\s+|mediump\\s+)?vec([34])\\s+in_${n}\\s*;`).exec(s);
        if (!decl) continue;
        inputs.push([n, Number(decl[1])]);
        // every read of the input after its declaration reads the skinned value
        const from = decl.index + decl[0].length;
        s = s.slice(0, from) + s.slice(from).replace(new RegExp(`\\bin_${n}\\b`, "g"), `s_${n}`);
      }
      // the skinning just before main, which runs it first
      s = s.replace(/\bvoid\s+main\s*\(\s*\)\s*\{/, (m0) => `${SKIN_HELPERS(inputs)}${m0}\n  u_skin();`);
    }
    // the helpers just before main: after every declaration, outside the preprocessor's conditional blocks
    return s.replace(/\bvoid\s+main\s*\(/, (m0) => `${helpers}${m0}`);
  };
  return { vertex: part("VERTEX"), fragment: part("FRAGMENT") };
}

/** The uniforms a program declares: name → [type, array length (0: none)]. */
export function declaredUniforms(glsl: string): Map<string, [string, number]> {
  const out = new Map<string, [string, number]>();
  const re = /(?:^|\n)\s*(?:UNITY_LOCATION\(\d+\)\s*)?(?:uniform|UNITY_UNIFORM)\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*(?:\[(\d+)\])?\s*;/g;
  for (let m = re.exec(glsl); m; m = re.exec(glsl)) out.set(m[2]!, [m[1]!, m[3] ? Number(m[3]) : 0]);
  return out;
}

const S = new THREE.Matrix4().makeScale(-1, 1, 1);
const vec4s = (n: number) => Array.from({ length: n }, () => new THREE.Vector4());
export const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
export const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/** default textures by the shader property's default name */
export interface DefaultTextures {
  white: THREE.Texture;
  black: THREE.Texture;
  gray: THREE.Texture;
  bump: THREE.Texture;
  cube: THREE.CubeTexture;
}

export function defaultTextures(): DefaultTextures & { dispose(): void } {
  const px = (r: number, g: number, b: number, a: number) => {
    const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
    t.needsUpdate = true;
    return t;
  };
  // a black cube: six 1×1 data faces (the renderer uploads data faces as they are)
  const cube = new THREE.CubeTexture(Array.from({ length: 6 }, () => px(0, 0, 0, 255)) as unknown as HTMLImageElement[]);
  cube.needsUpdate = true;
  const d = { white: px(255, 255, 255, 255), black: px(0, 0, 0, 255), gray: px(128, 128, 128, 255), bump: px(128, 128, 255, 255), cube };
  return { ...d, dispose: () => Object.values(d).forEach((t) => t.dispose()) };
}

let shared: DefaultTextures | null = null;
/** default textures shared by every unit (1 × 1 pixels, kept for the page's life) */
export function sharedDefaults(): DefaultTextures {
  return (shared ??= defaultTextures());
}

/** per-draw values the materials of one mesh share (filled in onBeforeRender, never reallocated) */
interface DrawState {
  o2w: THREE.Vector4[];
  w2o: THREE.Vector4[];
  vp: THREE.Vector4[];
  v: THREE.Vector4[];
  invV: THREE.Vector4[];
  p: THREE.Vector4[];
  invP: THREE.Vector4[];
  camPos: THREE.Vector3;
  projParams: THREE.Vector4;
  screenParams: THREE.Vector4;
  zParams: THREE.Vector4;
  orthoParams: THREE.Vector4;
  time: THREE.Vector4;
  sinTime: THREE.Vector4;
  cosTime: THREE.Vector4;
  delta: THREE.Vector4;
  timeParams: THREE.Vector4;
  /** _UnscaledTime: real seconds (a material that runs on real time, whatever the game's time scale) */
  unscaledTime: { value: number };
  fogParams: THREE.Vector4;
  fogColor: THREE.Vector4;
  /** unity_LightData: y the object's additional light count, z whether the main light lights it */
  lightData: THREE.Vector4;
  /** unity_LightIndices: the object's additional lights (indices into the arrays), four per vector */
  lightIndices: THREE.Vector4[];
  /** the object's ambient as the spherical harmonics constants (the scene's, or its light probes') */
  sh: THREE.Vector4[];
  /** where the probes were last blended for it (Unity space; NaN: not yet) and which probes */
  probedAt: THREE.Vector3;
  probedWith: ProbeLighting | null;
}

const m1 = new THREE.Matrix4();
const m2 = new THREE.Matrix4();
const v3 = new THREE.Vector3();
const sphere = new THREE.Sphere();
/** an object's additional lights while they are picked (indices and how much each lights it); no allocation */
const pick = { index: new Int32Array(MAX_VISIBLE_LIGHTS), weight: new Float32Array(MAX_VISIBLE_LIGHTS) };

function setColumns(out: THREE.Vector4[], m: THREE.Matrix4): void {
  const e = m.elements;
  for (let c = 0; c < 4; c++) out[c]!.set(e[c * 4]!, e[c * 4 + 1]!, e[c * 4 + 2]!, e[c * 4 + 3]!);
}

function newDrawState(): DrawState {
  return {
    o2w: vec4s(4),
    w2o: vec4s(4),
    vp: vec4s(4),
    v: vec4s(4),
    invV: vec4s(4),
    p: vec4s(4),
    invP: vec4s(4),
    camPos: new THREE.Vector3(),
    projParams: new THREE.Vector4(),
    screenParams: new THREE.Vector4(),
    zParams: new THREE.Vector4(),
    orthoParams: new THREE.Vector4(),
    time: new THREE.Vector4(),
    sinTime: new THREE.Vector4(),
    cosTime: new THREE.Vector4(),
    delta: new THREE.Vector4(),
    timeParams: new THREE.Vector4(),
    unscaledTime: { value: 0 },
    fogParams: new THREE.Vector4(),
    fogColor: new THREE.Vector4(),
    lightData: new THREE.Vector4(),
    lightIndices: vec4s(2),
    sh: vec4s(7),
    probedAt: new THREE.Vector3(NaN, NaN, NaN),
    probedWith: null,
  };
}

/** The layer an object draws on (Unity's GameObject layer; 0 when the scene did not say). */
export const layerOf = (o: THREE.Object3D): number => (typeof o.userData.layer === "number" ? o.userData.layer : 0);

/**
 * The object's per-object light list as the engine culls it: the additional lights whose culling mask holds its layer
 * and whose range reaches its bounds (directional lights always), the strongest at its centre first, at most
 * PER_OBJECT_LIGHTS.
 */
function objectLights(d: DrawState, env: UnityEnv, object: THREE.Object3D, center: THREE.Vector3, radius: number): void {
  const bit = 1 << layerOf(object);
  d.lightData.set(0, 0, env.mainLightMask & bit ? 1 : 0, 0);
  let n = 0;
  for (let i = 0; i < env.additional.length; i++) {
    const l = env.additional[i]!;
    if (!(l.cullingMask & bit)) continue;
    let w = luminance(l.color);
    if (l.type !== 1) {
      const dist = Math.hypot(center.x - l.position[0], center.y - l.position[1], center.z - l.position[2]);
      if (dist - radius > l.range) continue;
      w /= 1 + dist * dist;
    } else w *= 1e6; // directional lights first
    // insert in order of weight (few lights: a plain insertion)
    let k = Math.min(n, MAX_VISIBLE_LIGHTS - 1);
    while (k > 0 && pick.weight[k - 1]! < w) {
      pick.weight[k] = pick.weight[k - 1]!;
      pick.index[k] = pick.index[k - 1]!;
      k--;
    }
    pick.weight[k] = w;
    pick.index[k] = i;
    if (n < MAX_VISIBLE_LIGHTS) n++;
  }
  const count = Math.min(n, PER_OBJECT_LIGHTS);
  d.lightData.y = count;
  const [a, b] = d.lightIndices as [THREE.Vector4, THREE.Vector4];
  a.set(0, 0, 0, 0);
  b.set(0, 0, 0, 0);
  for (let i = 0; i < count; i++) (i < 4 ? a : b).setComponent(i % 4, pick.index[i]!);
}

/**
 * The object's ambient: the scene's harmonics, or, for a renderer blending the light probes (when the scene has any),
 * the probes blended at its bounds centre (m1: the object's matrix in Unity space).
 */
function objectAmbient(d: DrawState, env: UnityEnv, object: THREE.Object3D, bounds: THREE.Sphere | null): void {
  if (env.probes && object.userData.lightProbes) {
    if (bounds) v3.copy(bounds.center).applyMatrix4(m1);
    else v3.setFromMatrixPosition(m1);
    if (d.probedWith === env.probes && v3.distanceToSquared(d.probedAt) < 1e-6) return;
    if (probeConstants(env.probes, v3, d.sh)) {
      d.probedAt.copy(v3);
      d.probedWith = env.probes;
      return;
    }
  }
  d.probedWith = null;
  for (let i = 0; i < 7; i++) d.sh[i]!.copy(env.sh[i]!);
}

function fillDrawState(d: DrawState, env: UnityEnv, object: THREE.Object3D, camera: THREE.Camera, bounds: THREE.Sphere | null): void {
  setColumns(d.o2w, m1.multiplyMatrices(S, object.matrixWorld));
  if (env.additional.length || env.mainLightMask !== -1) {
    // the object's bounds in the original's world space
    if (bounds) sphere.copy(bounds).applyMatrix4(m1);
    else sphere.set(v3.setFromMatrixPosition(m1), 0);
    objectLights(d, env, object, sphere.center, sphere.radius);
  } else d.lightData.set(0, 0, 1, 0); // no additional lights; the main light (filming every layer) lights it
  objectAmbient(d, env, object, bounds);
  setColumns(d.w2o, m1.invert());
  const view = m2.multiplyMatrices(camera.matrixWorldInverse, S);
  setColumns(d.v, view);
  setColumns(d.invV, m1.copy(view).invert());
  setColumns(d.vp, m1.multiplyMatrices(camera.projectionMatrix, view));
  setColumns(d.p, camera.projectionMatrix);
  setColumns(d.invP, camera.projectionMatrixInverse);
  v3.setFromMatrixPosition(camera.matrixWorld);
  d.camPos.set(-v3.x, v3.y, v3.z);
  const cam = camera as THREE.PerspectiveCamera & THREE.OrthographicCamera;
  const near = cam.near ?? 0.1;
  const far = cam.far ?? 1000;
  d.projParams.set(1, near, far, 1 / far);
  d.screenParams.set(env.screen.x, env.screen.y, 1 + 1 / env.screen.x, 1 + 1 / env.screen.y);
  // OpenGL depth: x = 1 - far / near, y = far / near
  d.zParams.set(1 - far / near, far / near, (1 - far / near) / far, far / near / far);
  if (cam.isOrthographicCamera) d.orthoParams.set((cam.right - cam.left) / 2 / cam.zoom, (cam.top - cam.bottom) / 2 / cam.zoom, 0, 1);
  else d.orthoParams.set(0, 0, 0, 0);
  const t = env.time;
  d.time.set(t / 20, t, t * 2, t * 3);
  d.sinTime.set(Math.sin(t / 8), Math.sin(t / 4), Math.sin(t / 2), Math.sin(t));
  d.cosTime.set(Math.cos(t / 8), Math.cos(t / 4), Math.cos(t / 2), Math.cos(t));
  d.timeParams.set(t, Math.sin(t), Math.cos(t), 0);
  d.unscaledTime.value = realNow();
  d.delta.set(env.deltaTime, 1 / env.deltaTime, env.deltaTime, 1 / env.deltaTime);
  const fog = env.fog;
  if (fog) {
    const range = fog.end - fog.start;
    d.fogParams.set(fog.density / Math.SQRT2 / Math.sqrt(Math.LN2), fog.density / Math.LN2, -1 / range, fog.end / range);
    d.fogColor.set(fog.color.x, fog.color.y, fog.color.z, 1);
  } else {
    d.fogParams.set(0, 0, 0, 1);
    d.fogColor.set(0, 0, 0, 0);
  }
}

/** Engine uniforms by name (value objects shared by every material of a mesh, or by the whole scene). */
function engineUniform(name: string, d: DrawState, env: UnityEnv, lightmapST: THREE.Vector4, lightmap: THREE.Texture | null, defaults: DefaultTextures): { value: unknown } | undefined {
  const fixed = (v: unknown) => ({ value: v });
  switch (name) {
    case "hlslcc_mtx4x4unity_ObjectToWorld":
      return fixed(d.o2w);
    case "hlslcc_mtx4x4unity_WorldToObject":
      return fixed(d.w2o);
    case "hlslcc_mtx4x4unity_MatrixVP":
      return fixed(d.vp);
    case "hlslcc_mtx4x4unity_MatrixV":
      return fixed(d.v);
    case "hlslcc_mtx4x4unity_MatrixInvV":
    case "hlslcc_mtx4x4unity_CameraToWorld":
      return fixed(d.invV);
    case "hlslcc_mtx4x4glstate_matrix_projection":
    case "hlslcc_mtx4x4unity_MatrixP":
    case "hlslcc_mtx4x4unity_CameraProjection":
      return fixed(d.p);
    case "hlslcc_mtx4x4unity_MatrixInvP":
    case "hlslcc_mtx4x4unity_CameraInvProjection":
      return fixed(d.invP);
    case "_WorldSpaceCameraPos":
      return fixed(d.camPos);
    case "_ProjectionParams":
      return fixed(d.projParams);
    case "_ScreenParams":
    case "_ScaledScreenParams":
      return fixed(d.screenParams);
    case "_ZBufferParams":
      return fixed(d.zParams);
    // a sprite renderer's own colour and flip (UnitySprites): its colour is in its vertices here (unit.ts bakes it
    // there), so the renderer's colour multiplies by white; the sprites drawn are not flipped
    case "_RendererColor":
      return fixed(new THREE.Vector4(1, 1, 1, 1));
    case "_Flip":
      return fixed(new THREE.Vector2(1, 1));
    case "unity_OrthoParams":
      return fixed(d.orthoParams);
    case "_Time":
      return fixed(d.time);
    case "_SinTime":
      return fixed(d.sinTime);
    case "_CosTime":
      return fixed(d.cosTime);
    case "unity_DeltaTime":
      return fixed(d.delta);
    case "_TimeParameters":
      return fixed(d.timeParams);
    case "_UnscaledTime":
      return d.unscaledTime;
    case "unity_FogParams":
      return fixed(d.fogParams);
    case "unity_FogColor":
      return fixed(d.fogColor);
    case "_MainLightPosition":
    case "_WorldSpaceLightPos0":
      return fixed(env.mainLightPosition);
    case "_MainLightColor":
    case "_LightColor0":
      return fixed(env.mainLightColor);
    case "_AdditionalLightsCount":
      return fixed(env.additionalCount);
    case "_AdditionalLightsPosition":
      return fixed(env.additionalPosition);
    case "_AdditionalLightsColor":
      return fixed(env.additionalColor);
    case "_AdditionalLightsAttenuation":
      return fixed(env.additionalAttenuation);
    case "_AdditionalLightsSpotDir":
      return fixed(env.additionalSpotDir);
    case "unity_LightData":
      return fixed(d.lightData);
    case "unity_LightIndices":
      return fixed(d.lightIndices);
    case "unity_SHAr":
      return fixed(d.sh[0]);
    case "unity_SHAg":
      return fixed(d.sh[1]);
    case "unity_SHAb":
      return fixed(d.sh[2]);
    case "unity_SHBr":
      return fixed(d.sh[3]);
    case "unity_SHBg":
      return fixed(d.sh[4]);
    case "unity_SHBb":
      return fixed(d.sh[5]);
    case "unity_SHC":
      return fixed(d.sh[6]);
    case "_GlossyEnvironmentColor":
      return fixed(env.glossyEnvironment);
    case "unity_SpecCube0":
      return { get value() { return env.reflection ?? defaults.cube; } };
    case "unity_SpecCube0_HDR":
      return fixed(env.reflectionHDR);
    case "unity_WorldTransformParams":
      return fixed(new THREE.Vector4(0, 0, 0, 1));
    case "unity_LODFade":
    case "unity_ProbesOcclusion":
      return fixed(new THREE.Vector4(1, 1, 0, 0));
    case "unity_Lightmap_HDR":
      // the mobile lightmaps' "double LDR" encoding, gamma space
      return fixed(new THREE.Vector4(2, 1, 0, 0));
    case "unity_LightmapST":
      return fixed(lightmapST);
    case "unity_Lightmap":
      return fixed(lightmap ?? defaults.black);
    case "hlslcc_mtx4x4_MainLightWorldToShadow":
      return fixed(env.worldToShadow);
    case "_MainLightShadowParams":
      return fixed(env.shadowParams);
    case "_MainLightShadowmapSize":
      return fixed(env.shadowmapSize);
    case "_MainLightShadowOffset0":
    case "_MainLightShadowOffset1":
    case "_MainLightShadowOffset2":
    case "_MainLightShadowOffset3":
      return fixed(env.shadowOffsets[Number(name.slice(-1))]);
    case "hlslcc_zcmp_MainLightShadowmapTexture":
      return { get value() { return env.shadowMap; } };
    case "_ShadowBias":
      return fixed(env.shadowBias);
    case "_LightDirection":
      return fixed(env.lightDirection);
    case "_SubtractiveShadowColor":
      return fixed(env.subtractiveShadowColor);
    case "_CameraDepthTexture":
      env.readsDepth = true;
      return { get value() { return env.depthTexture ?? defaults.white; } };
    default:
      return env.globals.get(name);
  }
}

const ZERO = (type: string, n: number): unknown => {
  const one = () => (type === "float" || type === "int" || type === "uint" || type === "bool" ? 0 : type === "vec2" ? new THREE.Vector2() : type === "vec3" ? new THREE.Vector3() : type === "mat4" ? new THREE.Matrix4() : new THREE.Vector4());
  return n ? Array.from({ length: n }, one) : one();
};

/** One pass of a material, ready to draw a mesh. */
export interface UnityPassMaterial {
  material: THREE.RawShaderMaterial;
  /** its pass index (passes draw in order) */
  pass: number;
  /** the render queue it draws in */
  queue: number;
}

/**
 * The drawable passes of a material for one mesh: a RawShaderMaterial per pass, each with its own uniform objects for
 * the material's properties and shared engine values that `bind` fills before each draw. Unknown names (a global the
 * game sets, e.g. a scrim colour) start at zero. null when no pass has a program for the keywords.
 */
export function unityMaterials(
  input: UnityMaterialInput,
  env: UnityEnv,
  defaults: DefaultTextures,
  lightmap: { texture: THREE.Texture; st: Vec4; direction?: THREE.Texture } | null,
  programs: Map<string, { vertex: string; fragment: string }>,
  options: { skinned?: boolean } = {},
): UnityMaterials | null {
  const enabled = new Set<string>([...input.keywords, ...env.keywords]);
  if (lightmap) enabled.add("LIGHTMAP_ON");
  // a directional lightmap: the lightmap scaled by the surface's half Lambert towards its dominant direction
  if (lightmap?.direction) enabled.add("DIRLIGHTMAP_COMBINED");
  const d = newDrawState();
  const lmST = new THREE.Vector4(...(lightmap?.st ?? [1, 1, 0, 0]));
  const shader = input.shader;
  const queue = input.queue >= 0 ? input.queue : (shader.queue ?? 2000);
  const bottomUp = new Set(Object.entries(input.textures).flatMap(([k, t]) => (t.texture && isBottomUp(t.texture) ? [k] : [])));
  for (const n of CAMERA_TEXTURES) bottomUp.add(n);
  const make = (pass: ShaderPass): THREE.RawShaderMaterial | null => {
    const variant = pickVariant(pass, enabled);
    if (!variant) return null;
    const key = `${shader.name}#${variant.code}#${options.skinned ? "s" : ""}#${[...bottomUp].sort().join(",")}`;
    let prog = programs.get(key);
    if (!prog) {
      prog = splitProgram(shader.codes[variant.code]!, { bottomUp, skinned: options.skinned ?? false });
      programs.set(key, prog);
    }
    const uniforms: Record<string, THREE.IUniform> = {};
    const declared = new Map([...declaredUniforms(prog.vertex), ...declaredUniforms(prog.fragment)]);
    for (const [name, [type, n]] of declared) {
      if (SKIN_UNIFORMS.has(name)) continue; // the renderer sets them from the skinned mesh
      const engine = name === "unity_LightmapInd" ? { value: lightmap?.direction ?? defaults.gray } : engineUniform(name, d, env, lmST, lightmap?.texture ?? null, defaults);
      if (engine) {
        uniforms[name] = engine;
        continue;
      }
      uniforms[name] = { value: propertyValue(name, type, n, input, defaults) };
    }
    const f = input.floats;
    const st = pass.state;
    const src = stateOf(st.srcBlend, f);
    const dst = stateOf(st.dstBlend, f);
    const cull = stateOf(st.cull, f);
    const zTest = stateOf(st.zTest, f);
    const material = new THREE.RawShaderMaterial({
      name: `${shader.name}/${pass.name}`,
      glslVersion: shader.glsl === 300 ? THREE.GLSL3 : null,
      vertexShader: prog.vertex,
      fragmentShader: prog.fragment,
      uniforms,
      side: cull === 0 ? THREE.DoubleSide : cull === 1 ? THREE.BackSide : THREE.FrontSide,
      depthWrite: stateOf(st.zWrite, f) !== 0,
      depthTest: zTest !== 0,
      depthFunc: DEPTH[zTest] ?? THREE.LessEqualDepth,
      colorWrite: stateOf(st.colorMask, f) !== 0,
      transparent: queue > 2500,
    });
    if (src === 1 && dst === 0) material.blending = THREE.NoBlending;
    else {
      material.blending = THREE.CustomBlending;
      material.blendSrc = (BLEND[src] ?? THREE.OneFactor) as THREE.BlendingSrcFactor;
      material.blendDst = BLEND[dst] ?? THREE.ZeroFactor;
      material.blendSrcAlpha = (BLEND[stateOf(st.srcBlendAlpha, f)] ?? THREE.OneFactor) as THREE.BlendingSrcFactor;
      material.blendDstAlpha = BLEND[stateOf(st.dstBlendAlpha, f)] ?? THREE.ZeroFactor;
      material.blendEquation = OPS[stateOf(st.blendOp, f)] ?? THREE.AddEquation;
    }
    const of = stateOf(st.offsetFactor, f);
    const ou = stateOf(st.offsetUnits, f);
    if (of !== 0 || ou !== 0) {
      material.polygonOffset = true;
      material.polygonOffsetFactor = of;
      material.polygonOffsetUnits = ou;
    }
    return material;
  };
  const passes: UnityPassMaterial[] = [];
  let shadow: THREE.RawShaderMaterial | null = null;
  let depth: THREE.RawShaderMaterial | null = null;
  shader.passes.forEach((pass: ShaderPass, pi) => {
    const mode = pass.lightMode.toLowerCase();
    if (mode === SHADOW_CASTER) shadow ??= make(pass);
    else if (mode === DEPTH_ONLY) depth ??= make(pass);
    else if (DRAWN.has(mode)) {
      const material = make(pass);
      if (material) passes.push({ material, pass: pi, queue });
    }
  });
  if (!passes.length) return null;
  return {
    passes,
    shadow,
    depth,
    queue,
    bind(object, camera, geometry) {
      let bounds: THREE.Sphere | null = null;
      if (geometry) {
        if (!geometry.boundingSphere) geometry.computeBoundingSphere();
        bounds = geometry.boundingSphere;
      }
      fillDrawState(d, env, object, camera, bounds);
      for (const p of passes) p.material.uniformsNeedUpdate = true;
      if (shadow) shadow.uniformsNeedUpdate = true;
      if (depth) depth.uniformsNeedUpdate = true;
    },
  };
}

/** what unityMaterials makes: the passes, and `bind` to run before each draw of the mesh (object, camera, its geometry) */
export interface UnityMaterials {
  passes: UnityPassMaterial[];
  /** the shader's shadow caster pass (drawn into the main light's shadow map) and depth pass (the depth prepass) */
  shadow: THREE.RawShaderMaterial | null;
  depth: THREE.RawShaderMaterial | null;
  /** the render queue it draws in */
  queue: number;
  bind(object: THREE.Object3D, camera: THREE.Camera, geometry?: THREE.BufferGeometry): void;
}

const SKIN_UNIFORMS = new Set(["bindMatrix", "bindMatrixInverse", "boneTexture"]);

/** what the camera draws a mesh with in its shadow and depth passes (three/unity-camera.ts) */
export interface CameraPasses {
  /** the shadow caster pass (null: it casts no shadow) */
  shadow: THREE.Material | null;
  /** the depth pass (null: none) */
  depth: THREE.Material | null;
}

/**
 * Gives a renderer's first draw of a submesh its shadow caster and depth passes (its other pass draws have none: a
 * renderer casts once). `castShadows`: the renderer's mode (0 off, 1 on, 2 two sided, 3 shadows only).
 */
export function setCameraPasses(mesh: THREE.Object3D, own: UnityMaterials, castShadows: number): void {
  const shadow = castShadows !== 0 ? own.shadow : null;
  if (shadow && castShadows === 2) shadow.side = THREE.DoubleSide;
  const passes: CameraPasses = { shadow, depth: own.depth };
  mesh.userData.cameraPasses = passes;
}

/** Disposes the shadow and depth pass materials of `own`. */
export function disposeCameraPasses(own: UnityMaterials): void {
  own.shadow?.dispose();
  own.depth?.dispose();
}

/** A texture whose rows are bottom first (drawn by a camera): sampled without the flip. */
export const isBottomUp = (t: THREE.Texture): boolean => t.isRenderTargetTexture === true || t.userData.bottomUp === true;

function propertyValue(name: string, type: string, n: number, input: UnityMaterialInput, defaults: DefaultTextures): unknown {
  const prop = input.shader.props.find((p) => p.name === name);
  if (type.startsWith("sampler")) {
    const t = input.textures[name]?.texture;
    if (type === "samplerCube") return t instanceof THREE.CubeTexture ? t : defaults.cube;
    if (t && !(t instanceof THREE.CubeTexture)) return t;
    const def = prop?.texture ?? "gray";
    return def === "white" ? defaults.white : def === "black" ? defaults.black : def === "bump" ? defaults.bump : defaults.gray;
  }
  // a texture's scale / offset, size and HDR decoding
  const tex = /^(.*)_(ST|TexelSize|HDR)$/.exec(name);
  if (tex && (input.textures[tex[1]!] || input.shader.props.some((p) => p.name === tex[1] && p.type === 4))) {
    const t = input.textures[tex[1]!];
    if (tex[2] === "ST") return new THREE.Vector4(...(t?.st ?? [1, 1, 0, 0]));
    if (tex[2] === "HDR") return new THREE.Vector4(1, 1, 0, 0);
    const img = t?.texture?.image as { width?: number; height?: number } | undefined;
    const w = img?.width ?? 1;
    const h = img?.height ?? 1;
    return new THREE.Vector4(1 / w, 1 / h, w, h);
  }
  const color = input.colors[name];
  const float = input.floats[name];
  const v: Vec4 = color ?? (float !== undefined ? [float, 0, 0, 0] : (prop?.value ?? [0, 0, 0, 0]));
  if (n) return ZERO(type, n);
  switch (type) {
    case "float":
    case "int":
    case "uint":
    case "bool":
      return color ? color[0] : (float ?? prop?.value[0] ?? 0);
    case "vec2":
      return new THREE.Vector2(v[0], v[1]);
    case "vec3":
      return new THREE.Vector3(v[0], v[1], v[2]);
    case "vec4":
      return new THREE.Vector4(...v);
    default:
      return ZERO(type, 0);
  }
}

/**
 * One pass of a shader as a full-screen draw (the pipeline's own passes: post-processing, copies): its program for
 * `keywords`, every sampler read as drawn by a camera (rows bottom first), the object and camera matrices identity
 * (the quad is in clip space), the pass's render state; other uniforms start at zero and are set by name.
 */
export function passMaterial(shader: UnityShader, pass: number, keywords: ReadonlySet<string>): THREE.RawShaderMaterial {
  const p = shader.passes[pass];
  const variant = p && pickVariant(p, keywords);
  if (!p || !variant) throw new Error(`${shader.name}: no program for pass ${pass}`);
  const code = shader.codes[variant.code]!;
  const samplers = new Set([...declaredUniforms(code)].filter(([, [t]]) => t.startsWith("sampler")).map(([n]) => n));
  const prog = splitProgram(code, { bottomUp: samplers });
  const uniforms: Record<string, THREE.IUniform> = {};
  const identity = setColumnsOf(new THREE.Matrix4());
  for (const [name, [type, n]] of new Map([...declaredUniforms(prog.vertex), ...declaredUniforms(prog.fragment)])) {
    if (name === "hlslcc_mtx4x4unity_ObjectToWorld" || name === "hlslcc_mtx4x4unity_MatrixVP" || name === "hlslcc_mtx4x4_FullscreenProjMat") uniforms[name] = { value: identity };
    else uniforms[name] = { value: type.startsWith("sampler") ? null : ZERO(type, n) };
  }
  const st = p.state;
  const src = stateOf(st.srcBlend, {});
  const dst = stateOf(st.dstBlend, {});
  const m = new THREE.RawShaderMaterial({ name: `${shader.name}/${pass}`, glslVersion: THREE.GLSL3, vertexShader: prog.vertex, fragmentShader: prog.fragment, uniforms, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  if (src === 1 && dst === 0) m.blending = THREE.NoBlending;
  else {
    m.blending = THREE.CustomBlending;
    m.blendSrc = (BLEND[src] ?? THREE.OneFactor) as THREE.BlendingSrcFactor;
    m.blendDst = BLEND[dst] ?? THREE.ZeroFactor;
  }
  return m;
}

function setColumnsOf(m: THREE.Matrix4): THREE.Vector4[] {
  const out = vec4s(4);
  setColumns(out, m);
  return out;
}

/** Geometry attributes as the original's programs name them, sharing the buffers (texture coordinates get v back). */
export function unityAttributes(geometry: THREE.BufferGeometry): void {
  const alias = (from: string, to: string) => {
    const a = geometry.getAttribute(from);
    if (a && !geometry.getAttribute(to)) geometry.setAttribute(to, a);
  };
  alias("position", "in_POSITION0");
  alias("normal", "in_NORMAL0");
  alias("vcolor", "in_COLOR0");
  alias("tangent", "in_TANGENT0");
  const flip = (from: string, to: string) => {
    const a = geometry.getAttribute(from) as THREE.BufferAttribute | undefined;
    if (!a || geometry.getAttribute(to)) return;
    const out = new Float32Array(a.count * 2);
    for (let i = 0; i < a.count; i++) {
      out[i * 2] = a.getX(i);
      out[i * 2 + 1] = 1 - a.getY(i);
    }
    geometry.setAttribute(to, new THREE.BufferAttribute(out, 2));
  };
  flip("uv", "in_TEXCOORD0");
  flip("uv2", "in_TEXCOORD1");
}

/** the GPU's format for a texture's data (compressed ones only where the browser has the extension: gpuFormats) */
const PIXEL_FORMATS: Record<GpuFormat, THREE.PixelFormat | THREE.CompressedPixelFormat> = {
  rgba8: THREE.RGBAFormat,
  etc1: THREE.RGB_ETC1_Format,
  "etc2-rgba8": THREE.RGBA_ETC2_EAC_Format,
  "astc-4x4": THREE.RGBA_ASTC_4x4_Format,
};

/** a texture's levels as three.js mipmaps */
const mipmapsOf = (g: GpuImage) => g.levels.map((data, i) => ({ data, width: Math.max(1, g.width >> i), height: Math.max(1, g.height >> i) }));

/**
 * A texture's GPU data as stored (rows bottom first: sampled without the flip, `bottomUp`), its levels as the content
 * has them: a texture stored with mip levels samples them, one stored without samples its only image.
 */
function gpuTexture(g: GpuImage): THREE.Texture {
  const mipmaps = mipmapsOf(g);
  let t: THREE.Texture;
  if (g.format === "rgba8") {
    t = new THREE.DataTexture(g.levels[0]!, g.width, g.height, THREE.RGBAFormat);
    if (mipmaps.length > 1) t.mipmaps = mipmaps;
  } else t = new THREE.CompressedTexture(mipmaps, g.width, g.height, PIXEL_FORMATS[g.format] as THREE.CompressedPixelFormat);
  t.generateMipmaps = false;
  t.minFilter = mipmaps.length > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.userData.bottomUp = true;
  return t;
}

/**
 * A content texture for the original's programs: values as stored (gamma space), repeating; its GPU data as stored
 * (gpuTexture), or its pixels decoded (rows top first, mipmapped).
 */
export function unitTexture(img: UnitTexture): THREE.Texture {
  let t: THREE.Texture;
  if (img.gpu) t = gpuTexture(img.gpu[0]!);
  else {
    if (img.bitmap) {
      // a baked texture decoded by the browser (straight alpha, top row first, as the RGBA bytes would be)
      t = new THREE.Texture(img.bitmap);
      t.flipY = false;
      t.premultiplyAlpha = false;
    } else {
      if (img.rgba.length !== img.width * img.height * 4) throw new Error(`texture ${img.name}: ${img.rgba.length} bytes for ${img.width}x${img.height}`);
      t = new THREE.DataTexture(img.rgba, img.width, img.height, THREE.RGBAFormat);
    }
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
  }
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
