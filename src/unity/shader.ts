// A Shader object as the player loads it: its first sub shader with programs: its passes, each with its render state (values that may
// name a material property) and its programs per keyword set, the program text (GLSL ES: one text holding the vertex
// part under `#ifdef VERTEX` and the fragment part under `#ifdef FRAGMENT`) taken from the shader's compressed blob
// for the GLES 3 platform (else GLES 2). Programs are kept only for the keyword sets `allowed` can draw (a shader can hold
// thousands; a scene uses a few), each text once.
import { decodeLz4Block } from "./lz4";
import { ByteReader } from "./reader";

/** Shader compiler platforms holding GLSL ES text, in the order they are preferred */
const GLSL_PLATFORMS = [9, 5] as const;

/**
 * GPU program types a WebGL 2 context runs: GLES 3.0 and GLES 2.0 programs. The GLES 3 platform's blob also holds
 * GLES 3.1 programs (types 2, 3: compute-era features such as texture gathers) for sub shaders of a higher target;
 * a device without GLES 3.1 skips those sub shaders for the fallback the shader carries, and so does this client.
 */
const RUNNABLE_PROGRAM = (type: unknown): boolean => type === undefined || type === 4 || type === 5;
const subPrograms = (p: Obj): Obj[] => ((p.progVertex as Obj | undefined)?.m_SubPrograms as Obj[] | undefined) ?? [];
const runnable = (p: Obj): Obj[] => subPrograms(p).filter((sp) => RUNNABLE_PROGRAM(sp.m_GpuProgramType));

/** A render state value: a number, or the material property that gives it (`prop`) with `value` as its default. */
export interface StateValue {
  value: number;
  prop: string | null;
}

export interface PassState {
  srcBlend: StateValue;
  dstBlend: StateValue;
  srcBlendAlpha: StateValue;
  dstBlendAlpha: StateValue;
  blendOp: StateValue;
  colorMask: StateValue;
  zTest: StateValue;
  zWrite: StateValue;
  cull: StateValue;
  offsetFactor: StateValue;
  offsetUnits: StateValue;
  /** the pass's stencil block (both faces' operations), null when it has none */
  stencil: StencilState | null;
}

/** A pass's stencil test: reference, masks, comparison (CompareFunction) and operations (StencilOp) */
export interface StencilState {
  ref: StateValue;
  readMask: StateValue;
  writeMask: StateValue;
  comp: StateValue;
  pass: StateValue;
  fail: StateValue;
  zFail: StateValue;
}

export interface ShaderVariant {
  /** the keywords this program was compiled for */
  keywords: string[];
  /** index into UnityShader.codes */
  code: number;
}

export interface ShaderPass {
  name: string;
  /** the pass's LightMode tag ("" when it has none) */
  lightMode: string;
  state: PassState;
  variants: ShaderVariant[];
}

/** A property's type: 0 colour, 1 vector, 2 float, 3 range, 4 texture */
export interface ShaderProp {
  name: string;
  type: number;
  value: [number, number, number, number];
  /** a texture property's default texture ("white", "black", "gray", "bump", "") */
  texture: string;
  /** a texture property's dimension (2: 2D, 3: 3D, 4: cube) */
  dimension: number;
}

export interface UnityShader {
  name: string;
  props: ShaderProp[];
  /** the sub shader's render queue tag as a number (null: none: the material's or 2000) */
  queue: number | null;
  passes: ShaderPass[];
  /** GLSL ES program texts */
  codes: string[];
  /** 300: GLSL ES 3.00 (GLES 3 platform); 100: GLSL ES 1.00 */
  glsl: 300 | 100;
}

type Obj = Record<string, unknown>;

const QUEUES: Record<string, number> = { background: 1000, geometry: 2000, alphatest: 2450, transparent: 3000, overlay: 4000 };

/** "Transparent+1" → 3001; null when unknown */
export function parseQueue(tag: string): number | null {
  const m = /^\s*([a-z]+)\s*([+-]\s*\d+)?\s*$/i.exec(tag);
  if (!m) return /^\d+$/.test(tag.trim()) ? Number(tag) : null;
  const base = QUEUES[m[1]!.toLowerCase()];
  return base === undefined ? null : base + (m[2] ? Number(m[2].replace(/\s/g, "")) : 0);
}

const tagsOf = (t: unknown): [string, string][] => ((t as { tags?: [string, string][] } | undefined)?.tags ?? []).map(([k, v]) => [String(k), String(v)]);
const tag = (t: unknown, name: string): string | undefined => tagsOf(t).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

function stateValue(v: unknown, fallback: number): StateValue {
  const o = (v ?? {}) as { val?: number; name?: string };
  const prop = typeof o.name === "string" && o.name !== "<noninit>" && o.name !== "" ? o.name : null;
  return { value: typeof o.val === "number" ? o.val : fallback, prop };
}

function passState(s: Obj): PassState {
  const b = (s.rtBlend0 ?? {}) as Obj;
  return {
    srcBlend: stateValue(b.srcBlend, 1),
    dstBlend: stateValue(b.destBlend, 0),
    srcBlendAlpha: stateValue(b.srcBlendAlpha, 1),
    dstBlendAlpha: stateValue(b.destBlendAlpha, 0),
    blendOp: stateValue(b.blendOp, 0),
    colorMask: stateValue(b.colMask, 15),
    zTest: stateValue(s.zTest, 4),
    zWrite: stateValue(s.zWrite, 1),
    cull: stateValue(s.culling, 2),
    offsetFactor: stateValue(s.offsetFactor, 0),
    offsetUnits: stateValue(s.offsetUnits, 0),
    stencil: stencilState(s),
  };
}

function stencilState(s: Obj): StencilState | null {
  const op = (s.stencilOp ?? {}) as Obj;
  const st: StencilState = {
    ref: stateValue(s.stencilRef, 0),
    readMask: stateValue(s.stencilReadMask, 255),
    writeMask: stateValue(s.stencilWriteMask, 255),
    comp: stateValue(op.comp, 8),
    pass: stateValue(op.pass, 0),
    fail: stateValue(op.fail, 0),
    zFail: stateValue(op.zFail, 0),
  };
  // a pass without a stencil block keeps every value at zero, naming no property
  const set = Object.values(st).some((v: StateValue) => v.prop !== null || v.value !== 0);
  return set ? st : null;
}

interface BlobProgram {
  keywords: string[];
  /** the program text */
  code(): string;
}

const utf8 = new TextDecoder("utf-8", { fatal: false });

function alignedString(r: ByteReader): string {
  const n = r.i32();
  const s = r.text(n);
  r.align(4);
  return s;
}

/** One program of a platform's blob, at `offset` (its keyword names and its text). */
export function readBlobProgram(bytes: Uint8Array, offset: number): BlobProgram {
  const r = new ByteReader(bytes, true);
  r.pos = offset;
  const version = r.i32();
  r.i32(); // program type
  r.pos += 12;
  if (version >= 201608170) r.pos += 4;
  const keywords: string[] = [];
  for (let n = r.i32(); n > 0; n--) keywords.push(alignedString(r));
  if (version >= 201806140 && version < 202012090) for (let n = r.i32(); n > 0; n--) keywords.push(alignedString(r));
  const len = r.i32();
  const at = r.pos;
  return { keywords, code: () => utf8.decode(bytes.subarray(at, at + len)) };
}

/** The offsets of a blob's programs (entries of offset, length and, from 2019.3, segment). */
export function blobEntries(bytes: Uint8Array, entrySize: 8 | 12 = 12): { offset: number; segment: number }[] {
  const r = new ByteReader(bytes, true);
  const n = r.i32();
  const out: { offset: number; segment: number }[] = [];
  for (let i = 0; i < n; i++) {
    r.pos = 4 + i * entrySize;
    const offset = r.i32();
    r.i32();
    out.push({ offset, segment: entrySize === 12 ? r.i32() : 0 });
  }
  return out;
}

/**
 * Reads a Shader object (its type tree as read). `allowed` says which keywords may be on where the shader is drawn
 * (the material's and the pipeline's): a pass keeps the programs with the fewest keywords outside them, which are the
 * programs that pass can be drawn with (pickVariant: the engine takes the closest program when none matches the
 * keywords exactly, e.g. a shader built only with its emission on, drawn by a material without it). null when the
 * shader has no GLSL ES program (or no sub shader).
 */
export function parseShader(obj: Obj, allowed: (keyword: string) => boolean): UnityShader | null {
  const pf = (obj.m_ParsedForm ?? {}) as Obj;
  // the first sub shader the platform runs: one with programs whose every pass with programs has one WebGL 2 runs (a
  // sub shader without any, or of a higher target, is skipped, as the engine skips an unsupported one)
  const subs = (pf.m_SubShaders as Obj[] | undefined) ?? [];
  const runs = (ss: Obj) => {
    const withPrograms = ((ss.m_Passes as Obj[] | undefined) ?? []).filter((p) => subPrograms(p).length > 0);
    return withPrograms.length > 0 && withPrograms.every((p) => runnable(p).length > 0);
  };
  const sub = subs.find(runs) ?? subs[0];
  if (!sub) return null;
  const platforms = ((obj.platforms as number[] | undefined) ?? []).map(Number);
  const pi = GLSL_PLATFORMS.map((p) => platforms.indexOf(p)).find((i) => i >= 0);
  if (pi === undefined) return null;
  const blob = obj.compressedBlob as Uint8Array | undefined;
  if (!blob) return null;
  // a platform's blob may be split into segments, each compressed on its own
  const offs = (obj.offsets as unknown[])[pi];
  const clens = (obj.compressedLengths as unknown[])[pi];
  const dlens = (obj.decompressedLengths as unknown[])[pi];
  const segCount = Array.isArray(offs) ? offs.length : 1;
  const seg = (i: number, v: unknown) => Number(Array.isArray(v) ? v[i] : v);
  const segments: Uint8Array[] = [];
  for (let i = 0; i < segCount; i++) {
    const o = seg(i, offs);
    segments.push(decodeLz4Block(blob.subarray(o, o + seg(i, clens)), seg(i, dlens)));
  }
  const entries = blobEntries(segments[0]!);
  const codes: string[] = [];
  const codeOf = new Map<number, number>();
  const program = (index: number): BlobProgram | null => {
    const e = entries[index];
    const bytes = e && segments[e.segment];
    return bytes ? readBlobProgram(bytes, e.offset) : null;
  };
  const passes: ShaderPass[] = [];
  for (const p of (sub.m_Passes as Obj[] | undefined) ?? []) {
    if (Number(p.m_Type ?? 0) !== 0) continue;
    const state = (p.m_State ?? {}) as Obj;
    const variants: ShaderVariant[] = [];
    const candidates = runnable(p).flatMap((sp) => {
      const blobIndex = Number(sp.m_BlobIndex);
      const prog = program(blobIndex);
      return prog ? [{ blobIndex, prog, outside: prog.keywords.filter((k) => !allowed(k)).length }] : [];
    });
    const fewest = Math.min(...candidates.map((c) => c.outside));
    for (const { blobIndex, prog, outside } of candidates) {
      if (outside !== fewest) continue;
      let code = codeOf.get(blobIndex);
      if (code === undefined) {
        const text = prog.code();
        if (!/#ifdef\s+VERTEX/.test(text)) continue;
        code = codes.push(text) - 1;
        codeOf.set(blobIndex, code);
      }
      variants.push({ keywords: prog.keywords, code });
    }
    passes.push({ name: String(state.m_Name ?? p.m_Name ?? ""), lightMode: tag(state.m_Tags, "LightMode") ?? tag(p.m_Tags, "LightMode") ?? "", state: passState(state), variants });
  }
  const props = (((pf.m_PropInfo as Obj | undefined)?.m_Props as Obj[] | undefined) ?? []).map((p) => {
    const t = (p.m_DefTexture ?? {}) as Obj;
    return {
      name: String(p.m_Name),
      type: Number(p.m_Type),
      value: [0, 1, 2, 3].map((i) => Number(p[`m_DefValue[${i}]`] ?? 0)) as [number, number, number, number],
      texture: String(t.m_DefaultName ?? ""),
      dimension: Number(t.m_TexDim ?? 2),
    };
  });
  const q = tag(sub.m_Tags, "Queue");
  return { name: String(pf.m_Name ?? ""), props, queue: q === undefined ? null : parseQueue(q), passes, codes, glsl: platforms[pi] === 9 ? 300 : 100 };
}

/** Used by tests: a program's bytes in a blob, as readBlobProgram reads them. */
export function writeBlobProgram(keywords: readonly string[], code: string, version = 201806140): Uint8Array {
  const enc = new TextEncoder();
  const parts: number[] = [];
  const i32 = (v: number) => parts.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  const str = (s: string) => {
    const b = enc.encode(s);
    i32(b.length);
    parts.push(...b);
    while (parts.length % 4) parts.push(0);
  };
  i32(version);
  i32(4);
  for (let i = 0; i < 4; i++) i32(0);
  i32(keywords.length);
  keywords.forEach(str);
  i32(0);
  const b = enc.encode(code);
  i32(b.length);
  parts.push(...b);
  while (parts.length % 4) parts.push(0);
  return new Uint8Array(parts);
}
