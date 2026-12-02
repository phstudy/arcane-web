// The UI layer's WebGL 2 side: one context draws a canvas's vertices (gl/mesh.ts) in batches, each with a material's
// own shader program (the content's GLSL ES programs, or the engine's built-in UI/Default) compiled once, the pass's
// blend / colour mask / stencil (a Mask's stencil values override the material's properties, as uGUI's stencil
// materials do), and the uniforms the engine sets for a screen space overlay canvas: object to world = the canvas's
// transform, an orthographic view-projection over the screen's pixels, screen size, time, the RectMask2D clip rect
// and soft edge, _TextureSampleAdd, the graphic's texture as _MainTex; the material's floats, colours and textures
// (scale / offset, texel size), else the shader's property defaults.
import { pickVariant, splitProgram } from "../../three/unity-material";
import type { StateValue, UnityShader } from "../../unity/shader";
import { VERTEX_BYTES, type UiMesh } from "./mesh";
import { realNow } from "../../motion/clock";
import type { GpuImage } from "../../unity/texture";

/** A material as drawn: its shader, keywords and properties, textures as bitmaps or alpha atlases */
export interface GlMaterial {
  name: string;
  shader: UnityShader;
  keywords: readonly string[];
  floats: Readonly<Record<string, number>>;
  colors: Readonly<Record<string, readonly number[]>>;
  textures: Readonly<Record<string, { source: TextureSource | null; st: readonly number[] }>>;
}

/** An alpha-only texture (a font atlas): one byte a pixel, rows top first; `version` grows when its pixels change. */
export interface AlphaTexture {
  width: number;
  height: number;
  alpha: Uint8Array;
  version: number;
}

/**
 * A texture as drawn: a bitmap (rows top first), an alpha atlas, or a texture's GPU data as stored (rows bottom first:
 * the programs sample it without the flip; its blocks in a format the GPU samples, gpu-formats.ts).
 */
export type TextureSource = ImageBitmap | AlphaTexture | GpuImage | LiveImage;

/**
 * An image another WebGL context draws into (render textures: ui/render-texture.ts): a canvas, rows top first, whose
 * pixels are uploaded again whenever `version` grows.
 */
export interface LiveImage {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly width: number;
  readonly height: number;
  version: number;
}

const isGpu = (src: TextureSource): src is GpuImage => "levels" in src;
const isLive = (src: TextureSource): src is LiveImage => "canvas" in src;

/** What uGUI's stencil materials set for a draw under (or of) a Mask: the material properties they override. */
export interface StencilOverride {
  _Stencil: number;
  _StencilComp: number;
  _StencilOp: number;
  _StencilReadMask: number;
  _StencilWriteMask: number;
  _ColorMask: number;
}

/** one draw: a run of the mesh's quads with its state */
export interface DrawCall {
  material: GlMaterial;
  /** the graphic's texture (_MainTex); null: the material's own, else white */
  texture: TextureSource | null;
  /** RectMask2D clip rect in canvas space (x0, y0, x1, y1), or null */
  clip: readonly number[] | null;
  softness: readonly number[];
  stencil: StencilOverride | null;
  /** the Mask's alpha clip (UNITY_UI_ALPHACLIP) */
  alphaClip: boolean;
  /** screen pixels per canvas unit of the graphic's root canvas */
  scale: number;
  /** first quad and quad count */
  first: number;
  count: number;
}

/** the drawing buffer's size and the time */
export interface CanvasSpace {
  width: number;
  height: number;
  /** seconds, for the shaders' _Time */
  time: number;
}

const ATTRIBS = ["in_POSITION0", "in_COLOR0", "in_TEXCOORD0", "in_TEXCOORD1", "in_NORMAL0", "in_TANGENT0"];

interface Uniform {
  loc: WebGLUniformLocation;
  name: string;
  type: number;
  size: number;
}

interface Program {
  program: WebGLProgram;
  uniforms: Uniform[];
  samplers: Uniform[];
  /** whether it reads the time (a canvas with it draws every frame) */
  timed: boolean;
  /** the material whose properties are set */
  material: GlMaterial | null;
}

const MAX_QUADS = 16384;

const BLEND_FACTORS = (gl: WebGL2RenderingContext): number[] => [gl.ZERO, gl.ONE, gl.DST_COLOR, gl.SRC_COLOR, gl.ONE_MINUS_DST_COLOR, gl.SRC_ALPHA, gl.ONE_MINUS_SRC_COLOR, gl.DST_ALPHA, gl.ONE_MINUS_DST_ALPHA, gl.SRC_ALPHA_SATURATE, gl.ONE_MINUS_SRC_ALPHA];
const COMPARE = (gl: WebGL2RenderingContext): number[] => [gl.ALWAYS, gl.NEVER, gl.LESS, gl.EQUAL, gl.LEQUAL, gl.GREATER, gl.NOTEQUAL, gl.GEQUAL, gl.ALWAYS];
const STENCIL_OPS = (gl: WebGL2RenderingContext): number[] => [gl.KEEP, gl.ZERO, gl.REPLACE, gl.INCR, gl.DECR, gl.INVERT, gl.INCR_WRAP, gl.DECR_WRAP];
const BLEND_OPS = (gl: WebGL2RenderingContext): number[] => [gl.FUNC_ADD, gl.FUNC_SUBTRACT, gl.FUNC_REVERSE_SUBTRACT, gl.MIN, gl.MAX];

/** time uniforms: a program reading one animates */
const TIME_UNIFORMS = new Set(["_Time", "_SinTime", "_CosTime", "_TimeParameters", "unity_DeltaTime", "_UnscaledTime"]);

const ZERO4 = new Float32Array(4);

export class UiRenderer {
  readonly gl: WebGL2RenderingContext;
  private readonly vbo: WebGLBuffer;
  private readonly ibo: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private readonly programs = new WeakMap<UnityShader, Map<number | string, Program | null>>();
  private readonly textures = new WeakMap<object, { tex: WebGLTexture; version: number }>();
  private readonly defaults: Record<string, WebGLTexture>;
  private readonly blend: number[];
  private readonly compare: number[];
  private readonly stencilOps: number[];
  private readonly blendOps: number[];
  // per draw values (no allocation per frame)
  private readonly o2w = new Float32Array(16);
  private readonly w2o = new Float32Array(16);
  private readonly vp = new Float32Array(16);
  private readonly ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  private readonly v4 = new Float32Array(4);
  private readonly keywords = new Set<string>();
  private space: CanvasSpace = { width: 1, height: 1, time: 0 };
  /** the canvas scale the object matrices hold */
  private scale = Number.NaN;
  /** a program reading the time drew since this was last asked */
  private timedDrawn = false;

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, stencil: true, depth: false, antialias: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("WebGL 2 is not available");
    this.gl = gl;
    this.blend = BLEND_FACTORS(gl);
    this.compare = COMPARE(gl);
    this.stencilOps = STENCIL_OPS(gl);
    this.blendOps = BLEND_OPS(gl);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
    this.pointers(0);
    // a canvas vertex's normal and tangent (uGUI's defaults)
    gl.vertexAttrib4f(4, 0, 0, -1, 1);
    gl.vertexAttrib4f(5, 1, 0, 0, -1);
    const idx = new Uint16Array(MAX_QUADS * 6);
    // quads index their own 4 vertices: the index buffer repeats per 16384 quads (65536 vertices), drawn with a base
    for (let q = 0; q < MAX_QUADS; q++) idx.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 2, q * 4 + 3, q * 4], q * 6);
    this.ibo = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const pixel = (rgba: number[]) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));
      return t;
    };
    this.defaults = { white: pixel([255, 255, 255, 255]), black: pixel([0, 0, 0, 0]), gray: pixel([128, 128, 128, 255]), grey: pixel([128, 128, 128, 255]), bump: pixel([128, 128, 255, 255]), red: pixel([255, 0, 0, 255]), "": pixel([128, 128, 128, 255]) };
  }

  /** whether a program reading the time drew since the last call */
  takeTimed(): boolean {
    const t = this.timedDrawn;
    this.timedDrawn = false;
    return t;
  }

  /** Starts a frame: the drawing buffer's bottom-left corner at the canvas's size, cleared to `clear` (premultiplied rgba). */
  begin(space: CanvasSpace, clear: readonly number[]): void {
    const gl = this.gl;
    this.space = space;
    gl.viewport(0, 0, space.width, space.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.stencilMask(0xff);
    gl.clearColor(clear[0]!, clear[1]!, clear[2]!, clear[3]!);
    gl.clearStencil(0);
    // the drawing buffer may be larger than the canvas (the layer keeps its largest): only the canvas's corner is cleared
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, space.width, space.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
    this.scale = Number.NaN;
    // world: screen pixels, y up, origin bottom left → clip
    this.vp.set([2 / space.width, 0, 0, 0, 0, 2 / space.height, 0, 0, 0, 0, -0.01, 0, -1, -1, 0, 1]);
  }

  /** Uploads the mesh and runs the first `count` draws in order. */
  draw(mesh: UiMesh, calls: readonly DrawCall[], count: number): void {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.f32.subarray(0, mesh.count * 8), gl.STREAM_DRAW);
    for (let i = 0; i < count; i++) this.run(calls[i]!);
    gl.bindVertexArray(null);
  }

  /** canvas space (canvas units about the screen's centre) → world, for a root canvas of `s` pixels per unit */
  private canvasScale(s: number): void {
    if (s === this.scale) return;
    this.scale = s;
    const { width, height } = this.space;
    this.o2w.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, width / 2, height / 2, 0, 1]);
    this.w2o.set([1 / s, 0, 0, 0, 0, 1 / s, 0, 0, 0, 0, 1 / s, 0, -width / 2 / s, -height / 2 / s, 0, 1]);
  }

  /** the shader's program for the keywords; `bottomUp`: samplers bound to textures whose rows are bottom first */
  private program(shader: UnityShader, keywords: Set<string>, bottomUp: readonly string[]): Program | null {
    const pass = shader.passes[0];
    if (!pass) return null;
    const variant = pickVariant(pass, keywords);
    if (!variant) return null;
    let per = this.programs.get(shader);
    if (!per) this.programs.set(shader, (per = new Map()));
    const key = bottomUp.length ? `${variant.code}|${bottomUp.join(",")}` : variant.code;
    if (per.has(key)) return per.get(key)!;
    let p: Program | null = null;
    try {
      p = this.compile(shader.codes[variant.code]!, bottomUp);
    } catch (e) {
      console.warn(`shader ${shader.name} did not compile`, e);
    }
    per.set(key, p);
    return p;
  }

  private compile(code: string, bottomUp: readonly string[]): Program {
    const gl = this.gl;
    const { vertex, fragment } = splitProgram(code, { bottomUp: new Set(bottomUp) });
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, `#version 300 es\n${src}`);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "compile error");
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
    ATTRIBS.forEach((a, i) => gl.bindAttribLocation(program, i, a));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "link error");
    const uniforms: Uniform[] = [];
    const samplers: Uniform[] = [];
    const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    let timed = false;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(program, i)!;
      const name = info.name.replace(/\[0\]$/, "");
      const loc = gl.getUniformLocation(program, info.name);
      if (!loc) continue;
      const u = { loc, name, type: info.type, size: info.size };
      if (info.type === gl.SAMPLER_2D || info.type === gl.SAMPLER_CUBE || info.type === gl.SAMPLER_3D) samplers.push(u);
      else uniforms.push(u);
      if (TIME_UNIFORMS.has(name)) timed = true;
    }
    return { program, uniforms, samplers, timed, material: null };
  }

  /** the texture of `src` (uploaded on first use or when its pixels changed), bound to the active unit */
  private texture(src: TextureSource, repeat: boolean): WebGLTexture {
    const gl = this.gl;
    const t = this.textures.get(src);
    const version = "version" in src ? src.version : 0;
    if (t && t.version === version) {
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      this.wrap(repeat);
      return t.tex;
    }
    const tex = t?.tex ?? gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    if (isGpu(src)) {
      // the stored data, its first level (the canvas samples without mip levels)
      const level = src.levels[0]!;
      if (src.format === "rgba8") gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, src.width, src.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, level);
      else gl.compressedTexImage2D(gl.TEXTURE_2D, 0, this.blockFormat(src.format), src.width, src.height, 0, level);
    } else if ("alpha" in src) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      // an Alpha8 texture samples as (0, 0, 0, a)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.ALPHA, src.width, src.height, 0, gl.ALPHA, gl.UNSIGNED_BYTE, src.alpha);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    } else if (isLive(src)) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src.canvas);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.wrap(repeat);
    this.textures.set(src, { tex, version });
    return tex;
  }

  /**
   * the GL format of a block format (ETC1 data is ETC2 RGB8 data: through the ETC extension where there is one, else the
   * ETC1 extension's own format; an extension is on once asked for)
   */
  private blockFormat(format: GpuImage["format"]): number {
    const gl = this.gl;
    if (format === "astc-4x4") return (gl.getExtension("WEBGL_compressed_texture_astc") as { COMPRESSED_RGBA_ASTC_4x4_KHR: number }).COMPRESSED_RGBA_ASTC_4x4_KHR;
    const etc = gl.getExtension("WEBGL_compressed_texture_etc") as { COMPRESSED_RGB8_ETC2: number; COMPRESSED_RGBA8_ETC2_EAC: number } | null;
    if (format !== "etc1") return etc!.COMPRESSED_RGBA8_ETC2_EAC;
    return etc ? etc.COMPRESSED_RGB8_ETC2 : (gl.getExtension("WEBGL_compressed_texture_etc1") as { COMPRESSED_RGB_ETC1_WEBGL: number }).COMPRESSED_RGB_ETC1_WEBGL;
  }

  /** the bound texture's wrap: a material's own textures repeat (the scrolling shaders rely on it), a graphic's clamps */
  private wrap(repeat: boolean): void {
    const gl = this.gl;
    const mode = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, mode);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, mode);
  }

  /** Frees a bitmap's texture (its image was closed). */
  forget(src: TextureSource): void {
    const t = this.textures.get(src);
    if (t) this.gl.deleteTexture(t.tex);
    this.textures.delete(src);
  }

  private run(c: DrawCall): void {
    const gl = this.gl;
    const m = c.material;
    const kw = this.keywords;
    kw.clear();
    for (const k of m.keywords) kw.add(k);
    if (c.clip) kw.add("UNITY_UI_CLIP_RECT");
    if (c.alphaClip) kw.add("UNITY_UI_ALPHACLIP");
    const bottomUp: string[] = [];
    if (c.texture && isGpu(c.texture)) bottomUp.push("_MainTex");
    for (const [name, t] of Object.entries(m.textures)) if (t.source && isGpu(t.source) && !(name === "_MainTex" && c.texture)) bottomUp.push(name);
    const p = this.program(m.shader, kw, bottomUp.sort());
    if (!p) return;
    this.canvasScale(c.scale);
    gl.useProgram(p.program);
    if (p.timed) this.timedDrawn = true;
    const pass = m.shader.passes[0]!;
    const float = (v: StateValue): number => {
      if (v.prop === null) return v.value;
      if (c.stencil && v.prop in c.stencil) return c.stencil[v.prop as keyof StencilOverride];
      const own = m.floats[v.prop];
      if (own !== undefined) return own;
      const def = m.shader.props.find((q) => q.name === v.prop);
      return def ? def.value[0] : v.value;
    };
    const st = pass.state;
    // blend: the pass's colour factors; the drawing buffer's alpha is coverage for the page (premultiplied over
    // whatever is behind the canvas): over-like passes add their alpha, additive ones keep it
    const src = float(st.srcBlend);
    const dst = float(st.dstBlend);
    gl.enable(gl.BLEND);
    gl.blendEquationSeparate(this.blendOps[float(st.blendOp)] ?? gl.FUNC_ADD, gl.FUNC_ADD);
    const additive = dst === 1;
    gl.blendFuncSeparate(this.blend[src] ?? gl.ONE, this.blend[dst] ?? gl.ZERO, additive ? gl.ZERO : gl.ONE, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    // a colour mask property beyond the four channel bits writes them all (a material saved with 227.34 draws in full
    // colour in the original)
    const rawMask = Math.trunc(float(st.colorMask));
    const mask = rawMask > 15 ? 15 : rawMask;
    gl.colorMask((mask & 8) !== 0, (mask & 4) !== 0, (mask & 2) !== 0, (mask & 1) !== 0);
    const sten = st.stencil;
    const comp = sten ? float(sten.comp) : 0;
    if (sten && comp > 0) {
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(this.compare[comp] ?? gl.ALWAYS, float(sten.ref), float(sten.readMask));
      gl.stencilOp(this.stencilOps[float(sten.fail)] ?? gl.KEEP, this.stencilOps[float(sten.zFail)] ?? gl.KEEP, this.stencilOps[float(sten.pass)] ?? gl.KEEP);
      gl.stencilMask(float(sten.writeMask));
    } else gl.disable(gl.STENCIL_TEST);
    // material values once per material on this program; the draw's own every draw
    if (p.material !== m) {
      p.material = m;
      this.materialUniforms(p, m);
    }
    this.drawUniforms(p, c);
    let unit = 0;
    for (const s of p.samplers) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      const own = m.textures[s.name];
      if (s.name === "_MainTex" && c.texture) this.texture(c.texture, false);
      else if (own?.source) this.texture(own.source, true);
      else gl.bindTexture(gl.TEXTURE_2D, this.defaults[m.shader.props.find((q) => q.name === s.name)?.texture ?? "white"] ?? this.defaults.white!);
      gl.uniform1i(s.loc, unit);
      unit++;
    }
    // quads past the index buffer's 65 536 vertices drawn in runs read from their own base vertex
    let first = c.first;
    let left = c.count;
    while (left > 0) {
      const base = first - (first % MAX_QUADS);
      const n = Math.min(left, MAX_QUADS - (first - base));
      if (base > 0) this.pointers(base * 4 * VERTEX_BYTES);
      gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, (first - base) * 12);
      if (base > 0) this.pointers(0);
      first += n;
      left -= n;
    }
  }

  /** the vertex attributes read from byte `offset` of the vertex buffer */
  private pointers(offset: number): void {
    const gl = this.gl;
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_BYTES, offset);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, offset + 12);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_BYTES, offset + 16);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, VERTEX_BYTES, offset + 24);
  }

  /** the material's properties (else the shader's defaults) for the uniforms the engine does not set */
  private materialUniforms(p: Program, m: GlMaterial): void {
    const gl = this.gl;
    for (const u of p.uniforms) {
      if (engineUniform(u.name)) continue;
      const v = this.v4;
      v.fill(0);
      const name = u.name;
      const st = /^(.*)_ST$/.exec(name);
      const ts = /^(.*)_TexelSize$/.exec(name);
      if (st) {
        const t = m.textures[st[1]!];
        v.set(t ? t.st : [1, 1, 0, 0]);
      } else if (ts) {
        const t = m.textures[ts[1]!]?.source;
        const w = t ? t.width : 1;
        const h = t ? t.height : 1;
        v.set([1 / w, 1 / h, w, h]);
      } else if (/_HDR$/.test(name)) v.set([1, 1, 0, 0]);
      else if (m.colors[name]) v.set(m.colors[name]!.slice(0, 4));
      else if (m.floats[name] !== undefined) v[0] = m.floats[name]!;
      else {
        const def = m.shader.props.find((q) => q.name === name);
        if (def) v.set(def.value);
      }
      setUniform(gl, u, v);
    }
  }

  /** the engine's and the draw's own values */
  private drawUniforms(p: Program, c: DrawCall): void {
    const gl = this.gl;
    const sp = this.space;
    const v = this.v4;
    for (const u of p.uniforms) {
      switch (u.name) {
        case "hlslcc_mtx4x4unity_ObjectToWorld":
          gl.uniform4fv(u.loc, this.o2w);
          break;
        case "hlslcc_mtx4x4unity_WorldToObject":
          gl.uniform4fv(u.loc, this.w2o);
          break;
        case "hlslcc_mtx4x4unity_MatrixVP":
        case "hlslcc_mtx4x4glstate_matrix_projection":
        case "hlslcc_mtx4x4unity_MatrixP":
          gl.uniform4fv(u.loc, this.vp);
          break;
        case "hlslcc_mtx4x4unity_MatrixV":
        case "hlslcc_mtx4x4unity_MatrixInvV":
        case "hlslcc_mtx4x4unity_CameraToWorld":
          gl.uniform4fv(u.loc, this.ident);
          break;
        case "_ScreenParams":
        case "_ScaledScreenParams":
          gl.uniform4f(u.loc, sp.width, sp.height, 1 + 1 / sp.width, 1 + 1 / sp.height);
          break;
        case "_ProjectionParams":
          gl.uniform4f(u.loc, 1, 0.3, 1000, 1 / 1000);
          break;
        case "_WorldSpaceCameraPos":
          gl.uniform3f(u.loc, sp.width / 2, sp.height / 2, -10);
          break;
        case "_Time":
          gl.uniform4f(u.loc, sp.time / 20, sp.time, sp.time * 2, sp.time * 3);
          break;
        case "_SinTime":
          gl.uniform4f(u.loc, Math.sin(sp.time / 8), Math.sin(sp.time / 4), Math.sin(sp.time / 2), Math.sin(sp.time));
          break;
        case "_CosTime":
          gl.uniform4f(u.loc, Math.cos(sp.time / 8), Math.cos(sp.time / 4), Math.cos(sp.time / 2), Math.cos(sp.time));
          break;
        case "_TimeParameters":
          gl.uniform4f(u.loc, sp.time, Math.sin(sp.time), Math.cos(sp.time), 0);
          break;
        case "_UnscaledTime":
          // a material that runs on real time (the game sets it from its unscaled clock), whatever the game's time scale
          gl.uniform1f(u.loc, realNow());
          break;
        case "unity_DeltaTime":
          gl.uniform4f(u.loc, 1 / 60, 60, 1 / 60, 60);
          break;
        case "_ClipRect":
          if (c.clip) gl.uniform4f(u.loc, c.clip[0]!, c.clip[1]!, c.clip[2]!, c.clip[3]!);
          else gl.uniform4f(u.loc, -32767, -32767, 32767, 32767);
          break;
        case "_UIMaskSoftnessX":
          gl.uniform1f(u.loc, c.softness[0] ?? 0);
          break;
        case "_UIMaskSoftnessY":
          gl.uniform1f(u.loc, c.softness[1] ?? 0);
          break;
        case "_TextureSampleAdd":
          // an alpha-only texture adds white to its colour (uGUI sets it for Alpha8 textures)
          gl.uniform4f(u.loc, c.texture && "alpha" in c.texture ? 1 : 0, c.texture && "alpha" in c.texture ? 1 : 0, c.texture && "alpha" in c.texture ? 1 : 0, 0);
          break;
        case "_MainTex_TexelSize":
          if (c.texture) gl.uniform4f(u.loc, 1 / c.texture.width, 1 / c.texture.height, c.texture.width, c.texture.height);
          break;
        default:
          if (u.name.startsWith("unity_") && !engineUniform(u.name)) {
            v.set(ZERO4);
            if (u.name === "unity_WorldTransformParams") v[3] = 1;
            setUniform(gl, u, v);
          }
      }
    }
  }

  dispose(): void {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

/** uniforms set per draw by the engine, not by the material */
function engineUniform(name: string): boolean {
  return name.startsWith("hlslcc_mtx4x4") || name.startsWith("unity_") || ENGINE.has(name);
}
const ENGINE = new Set(["_ScreenParams", "_ScaledScreenParams", "_ProjectionParams", "_WorldSpaceCameraPos", "_Time", "_SinTime", "_CosTime", "_TimeParameters", "_UnscaledTime", "_ClipRect", "_UIMaskSoftnessX", "_UIMaskSoftnessY", "_TextureSampleAdd"]);

function setUniform(gl: WebGL2RenderingContext, u: Uniform, v: Float32Array): void {
  switch (u.type) {
    case gl.FLOAT:
      return gl.uniform1f(u.loc, v[0]!);
    case gl.FLOAT_VEC2:
      return gl.uniform2f(u.loc, v[0]!, v[1]!);
    case gl.FLOAT_VEC3:
      return gl.uniform3f(u.loc, v[0]!, v[1]!, v[2]!);
    case gl.FLOAT_VEC4:
      if (u.size > 1) return; // arrays the engine does not set stay zero
      return gl.uniform4f(u.loc, v[0]!, v[1]!, v[2]!, v[3]!);
    case gl.INT:
    case gl.BOOL:
      return gl.uniform1i(u.loc, v[0]!);
  }
}
