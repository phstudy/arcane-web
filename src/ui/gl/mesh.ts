// A canvas's vertices as uGUI builds them (UIVertex: position, colour as four bytes, uv0, uv1), written into one
// growing buffer: an image's quads for its type (simple with its sprite's trimmed margins and preserve aspect, 9-sliced,
// tiled, filled horizontally / vertically / radially), a raw image's uv rectangle, a label's character quads. Every
// mesh is quads (4 vertices, two triangles), in the canvas's own space (y up, canvas units from its centre).
import type { SpriteRecord } from "../../content/images";
import type { Rgba, UiOf } from "../tree";

/** floats per vertex: x, y, z, colour (four bytes), u0, v0, u1, v1 */
export const VERTEX_FLOATS = 8;
export const VERTEX_BYTES = VERTEX_FLOATS * 4;

/** Maps a graphic's rect (x right, y up from its bottom-left corner, canvas units) to canvas space. */
export interface Xform {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export class UiMesh {
  f32 = new Float32Array(4096 * VERTEX_FLOATS);
  u8 = new Uint8Array(this.f32.buffer);
  /** vertices written */
  count = 0;

  clear(): void {
    this.count = 0;
  }

  private grow(n: number): void {
    if ((this.count + n) * VERTEX_FLOATS <= this.f32.length) return;
    let size = this.f32.length * 2;
    while ((this.count + n) * VERTEX_FLOATS > size) size *= 2;
    const next = new Float32Array(size);
    next.set(this.f32.subarray(0, this.count * VERTEX_FLOATS));
    this.f32 = next;
    this.u8 = new Uint8Array(next.buffer);
  }

  /** one vertex at rect point (x, y) mapped by `t` */
  vert(t: Xform, x: number, y: number, c: Rgba, u: number, v: number, u1 = 0, v1 = 0): void {
    this.grow(1);
    const o = this.count * VERTEX_FLOATS;
    const f = this.f32;
    f[o] = t.a * x + t.c * y + t.e;
    f[o + 1] = t.b * x + t.d * y + t.f;
    f[o + 2] = 0;
    const b = (o + 3) * 4;
    const u8 = this.u8;
    u8[b] = byte(c[0]);
    u8[b + 1] = byte(c[1]);
    u8[b + 2] = byte(c[2]);
    u8[b + 3] = byte(c[3]);
    f[o + 4] = u;
    f[o + 5] = v;
    f[o + 6] = u1;
    f[o + 7] = v1;
    this.count++;
  }

  /** an axis-aligned quad (rect space): bottom-left, top-left, top-right, bottom-right, as uGUI adds them */
  quad(t: Xform, x0: number, y0: number, x1: number, y1: number, c: Rgba, u0: number, v0: number, u1: number, v1: number): void {
    this.vert(t, x0, y0, c, u0, v0);
    this.vert(t, x0, y1, c, u0, v1);
    this.vert(t, x1, y1, c, u1, v1);
    this.vert(t, x1, y0, c, u1, v0);
  }
}

/** a colour channel as a byte (Color32) */
const byte = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255));

// ---- sprites -----------------------------------------------------------------------------------------------------

/** a sprite as an image draws it: its texture's size and its record */
export type SpriteData = Pick<SpriteRecord, "rect" | "pad" | "border" | "ppu"> & { texW: number; texH: number };

/** outer and inner uv rectangles (x0, y0, x1, y1; v from the bottom) and the trimmed margins (l, b, r, t) */
export function spriteUvs(s: SpriteData): { outer: [number, number, number, number]; inner: [number, number, number, number] } {
  const [ix, iy, iw, ih] = s.rect;
  const [pl, pb, pr, pt] = s.pad;
  const [bl, bb, br, bt] = s.border;
  const W = s.texW;
  const H = s.texH;
  const cx = (v: number) => Math.min(ix + iw, Math.max(ix, v));
  const cy = (v: number) => Math.min(iy + ih, Math.max(iy, v));
  // the whole sprite's edges in the texture (its stored pixels are inset by the trimmed margins); rows count from the top
  const left = ix - pl;
  const top = iy - pt;
  const right = ix + iw + pr;
  const bottom = iy + ih + pb;
  return {
    outer: [ix / W, 1 - (iy + ih) / H, (ix + iw) / W, 1 - iy / H],
    inner: [cx(left + bl) / W, 1 - cy(bottom - bb) / H, cx(right - br) / W, 1 - cy(top + bt) / H],
  };
}

/** a sprite's whole size (its stored pixels and the margins trimmed off them) */
const fullSize = (s: SpriteData) => ({ w: s.rect[2] + s.pad[0] + s.pad[2], h: s.rect[3] + s.pad[1] + s.pad[3] });

/** The rect an image draws in: the whole rect, or (preserve aspect) the sprite's aspect fitted in it about the pivot. */
function drawRect(w: number, h: number, sprite: { w: number; h: number } | null, preserve: boolean, pivot: { x: number; y: number }) {
  const r = { x: 0, y: 0, w, h };
  if (!preserve || !sprite || sprite.w <= 0 || sprite.h <= 0) return r;
  const spriteRatio = sprite.w / sprite.h;
  if (spriteRatio > w / h) {
    const old = r.h;
    r.h = r.w / spriteRatio;
    r.y += (old - r.h) * pivot.y;
  } else {
    const old = r.w;
    r.w = r.h * spriteRatio;
    r.x += (old - r.w) * pivot.x;
  }
  return r;
}

/** The drawing dimensions (left, bottom, right, top): the rect inset by the sprite's trimmed margins. */
function drawingDimensions(w: number, h: number, s: SpriteData | null, preserve: boolean, pivot: { x: number; y: number }): [number, number, number, number] {
  const full = s ? fullSize(s) : null;
  const r = drawRect(w, h, full, preserve, pivot);
  if (!s || !full) return [r.x, r.y, r.x + r.w, r.y + r.h];
  const sw = Math.round(full.w);
  const sh = Math.round(full.h);
  const [pl, pb, pr, pt] = s.pad;
  return [r.x + (r.w * pl) / sw, r.y + (r.h * pb) / sh, r.x + (r.w * (sw - pr)) / sw, r.y + (r.h * (sh - pt)) / sh];
}

/** borders scaled down per axis when the rect is too small for both */
function adjustedBorders(border: [number, number, number, number], w: number, h: number): [number, number, number, number] {
  const b = [...border] as [number, number, number, number];
  const fit = (lo: 0 | 1, hi: 2 | 3, size: number) => {
    const combined = b[lo] + b[hi];
    if (size < combined && combined !== 0) {
      b[lo] *= size / combined;
      b[hi] *= size / combined;
    }
  };
  fit(0, 2, w);
  fit(1, 3, h);
  return b;
}

export interface ImageGeometry {
  w: number;
  h: number;
  pivot: { x: number; y: number };
  /** the canvas's reference pixels per unit (a sprite of this many pixels per unit draws a pixel per canvas unit) */
  refPpu: number;
}

const hasBorder = (s: SpriteData | null) => !!s && s.border.some((b) => b > 0);

/** An image's quads as uGUI generates them for its type. `s`: its sprite (null: none, drawn with the white texture). */
export function imageMesh(mesh: UiMesh, t: Xform, im: UiOf<"Image">, s: SpriteData | null, g: ImageGeometry, color: Rgba): void {
  const type = im.slicedFill ? 1 : im.imageType;
  if (type === 1 && hasBorder(s)) {
    if (im.slicedFill && im.fillAmount < 1) return slicedFill(mesh, t, im, s!, g, color);
    return sliced(mesh, t, s!, g, color, im.fillCenter, im.ppuMul);
  }
  if (type === 2) return tiled(mesh, t, s, g, color, im.fillCenter, im.ppuMul);
  if (type === 3) return filled(mesh, t, im, s, g, color);
  const [x0, y0, x1, y1] = drawingDimensions(g.w, g.h, s, im.preserveAspect, g.pivot);
  const o = s ? spriteUvs(s).outer : [0, 0, 0, 0];
  mesh.quad(t, x0, y0, x1, y1, color, o[0]!, o[1]!, o[2]!, o[3]!);
}

/** sprite pixels per canvas unit */
const multipliedPpu = (s: SpriteData, ppuMul: number, refPpu: number) => (s.ppu * ppuMul) / refPpu;

function sliceLines(s: SpriteData, g: ImageGeometry, ppuMul: number) {
  const k = multipliedPpu(s, ppuMul, g.refPpu);
  const b = adjustedBorders(s.border.map((v) => v / k) as [number, number, number, number], g.w, g.h);
  const p = s.pad.map((v) => v / k);
  const { outer, inner } = spriteUvs(s);
  return {
    xs: [p[0]!, b[0], g.w - b[2], g.w - p[2]!],
    ys: [p[1]!, b[1], g.h - b[3], g.h - p[3]!],
    us: [outer[0], inner[0], inner[2], outer[2]],
    vs: [outer[1], inner[1], inner[3], outer[3]],
  };
}

function sliced(mesh: UiMesh, t: Xform, s: SpriteData, g: ImageGeometry, color: Rgba, fillCenter: boolean, ppuMul: number): void {
  const { xs, ys, us, vs } = sliceLines(s, g, ppuMul);
  for (let x = 0; x < 3; x++)
    for (let y = 0; y < 3; y++) {
      if (!fillCenter && x === 1 && y === 1) continue;
      if (xs[x + 1]! - xs[x]! <= 0 || ys[y + 1]! - ys[y]! <= 0) continue;
      mesh.quad(t, xs[x]!, ys[y]!, xs[x + 1]!, ys[y + 1]!, color, us[x]!, vs[y]!, us[x + 1]!, vs[y + 1]!);
    }
}

/** A 9-sliced image filled horizontally or vertically: its slices cut at the fill's edge (their uvs cut with them). */
function slicedFill(mesh: UiMesh, t: Xform, im: UiOf<"Image">, s: SpriteData, g: ImageGeometry, color: Rgba): void {
  const { xs, ys, us, vs } = sliceLines(s, g, im.ppuMul);
  const a = Math.max(0, Math.min(1, im.fillAmount));
  if (a < 0.001) return;
  const vertical = im.fillMethod === 1;
  const size = vertical ? g.h : g.w;
  const [lo, hi] = im.fillOrigin === 1 ? [size * (1 - a), size] : [0, size * a];
  for (let x = 0; x < 3; x++)
    for (let y = 0; y < 3; y++) {
      if (!im.fillCenter && x === 1 && y === 1) continue;
      let [x0, x1, y0, y1] = [xs[x]!, xs[x + 1]!, ys[y]!, ys[y + 1]!];
      let [u0, u1, v0, v1] = [us[x]!, us[x + 1]!, vs[y]!, vs[y + 1]!];
      if (x1 - x0 <= 0 || y1 - y0 <= 0) continue;
      if (vertical) {
        const c0 = Math.max(y0, lo);
        const c1 = Math.min(y1, hi);
        if (c1 <= c0) continue;
        [v0, v1] = [v0 + ((v1 - v0) * (c0 - y0)) / (y1 - y0), v0 + ((v1 - v0) * (c1 - y0)) / (y1 - y0)];
        [y0, y1] = [c0, c1];
      } else {
        const c0 = Math.max(x0, lo);
        const c1 = Math.min(x1, hi);
        if (c1 <= c0) continue;
        [u0, u1] = [u0 + ((u1 - u0) * (c0 - x0)) / (x1 - x0), u0 + ((u1 - u0) * (c1 - x0)) / (x1 - x0)];
        [x0, x1] = [c0, c1];
      }
      mesh.quad(t, x0, y0, x1, y1, color, u0, v0, u1, v1);
    }
}

function tiled(mesh: UiMesh, t: Xform, s: SpriteData | null, g: ImageGeometry, color: Rgba, fillCenter: boolean, ppuMul: number): void {
  const uvs = s ? spriteUvs(s) : { outer: [0, 0, 0, 0] as const, inner: [0, 0, 0, 0] as const };
  const { outer, inner } = uvs;
  const k = s ? multipliedPpu(s, ppuMul, g.refPpu) : 1;
  const border = s ? s.border : ([0, 0, 0, 0] as [number, number, number, number]);
  const full = s ? fullSize(s) : { w: 100, h: 100 };
  let tileW = (full.w - border[0] - border[2]) / k;
  let tileH = (full.h - border[1] - border[3]) / k;
  const b = adjustedBorders(border.map((v) => v / k) as [number, number, number, number], g.w, g.h);
  const [xMin, xMax, yMin, yMax] = [b[0], g.w - b[2], b[1], g.h - b[3]];
  if (tileW <= 0) tileW = xMax - xMin;
  if (tileH <= 0) tileH = yMax - yMin;
  const [uMin, vMin, uMax, vMax] = inner;
  const bordered = hasBorder(s);
  // the textures are atlases drawn without repeat: tiles are quads of their own (at most 16 250 of them)
  let nw = Math.ceil((xMax - xMin) / tileW);
  let nh = Math.ceil((yMax - yMin) / tileH);
  if (!(nw > 0 && nh > 0 && Number.isFinite(nw) && Number.isFinite(nh))) nw = nh = 0;
  const max = 65000 / 4;
  if ((bordered ? (nw + 2) * (nh + 2) : nw * nh) > max) {
    const ratio = bordered ? (nw + 2) / (nh + 2) : nw / nh;
    let tw = Math.sqrt(max / ratio);
    let th = tw * ratio;
    if (bordered) [tw, th] = [tw - 2, th - 2];
    [nw, nh] = [Math.floor(tw), Math.floor(th)];
    [tileW, tileH] = [(xMax - xMin) / nw, (yMax - yMin) / nh];
  }
  const clipU = (x1: number, x2: number) => (x2 > xMax ? uMin + ((uMax - uMin) * (xMax - x1)) / (x2 - x1) : uMax);
  const clipV = (y1: number, y2: number) => (y2 > yMax ? vMin + ((vMax - vMin) * (yMax - y1)) / (y2 - y1) : vMax);
  if (fillCenter)
    for (let j = 0; j < nh; j++) {
      const y1 = yMin + j * tileH;
      const y2 = yMin + (j + 1) * tileH;
      for (let i = 0; i < nw; i++) {
        const x1 = xMin + i * tileW;
        const x2 = xMin + (i + 1) * tileW;
        mesh.quad(t, x1, y1, Math.min(x2, xMax), Math.min(y2, yMax), color, uMin, vMin, clipU(x1, x2), clipV(y1, y2));
      }
    }
  if (!bordered) return;
  for (let j = 0; j < nh; j++) {
    const y1 = yMin + j * tileH;
    const y2 = yMin + (j + 1) * tileH;
    const cv = clipV(y1, y2);
    mesh.quad(t, 0, y1, xMin, Math.min(y2, yMax), color, outer[0], vMin, uMin, cv);
    mesh.quad(t, xMax, y1, g.w, Math.min(y2, yMax), color, uMax, vMin, outer[2], cv);
  }
  for (let i = 0; i < nw; i++) {
    const x1 = xMin + i * tileW;
    const x2 = xMin + (i + 1) * tileW;
    const cu = clipU(x1, x2);
    mesh.quad(t, x1, 0, Math.min(x2, xMax), yMin, color, uMin, outer[1], cu, vMin);
    mesh.quad(t, x1, yMax, Math.min(x2, xMax), g.h, color, uMin, vMax, cu, outer[3]);
  }
  mesh.quad(t, 0, 0, xMin, yMin, color, outer[0], outer[1], uMin, vMin);
  mesh.quad(t, xMax, 0, g.w, yMin, color, uMax, outer[1], outer[2], vMin);
  mesh.quad(t, 0, yMax, xMin, g.h, color, outer[0], vMax, uMin, outer[3]);
  mesh.quad(t, xMax, yMax, g.w, g.h, color, uMax, vMax, outer[2], outer[3]);
}

// filled: four corners in uGUI's order (bottom-left, top-left, top-right, bottom-right), positions and uvs
const XY = new Float64Array(8);
const UV = new Float64Array(8);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function emit(mesh: UiMesh, t: Xform, color: Rgba): void {
  for (let i = 0; i < 4; i++) mesh.vert(t, XY[i * 2]!, XY[i * 2 + 1]!, color, UV[i * 2]!, UV[i * 2 + 1]!);
}

function cutCorners(p: Float64Array, cos: number, sin: number, invert: boolean, corner: number): void {
  const i0 = corner * 2;
  const i1 = ((corner + 1) % 4) * 2;
  const i2 = ((corner + 2) % 4) * 2;
  const i3 = ((corner + 3) % 4) * 2;
  const X = 0;
  const Y = 1;
  if ((corner & 1) === 1) {
    if (sin > cos) {
      cos /= sin;
      sin = 1;
      if (invert) {
        p[i1 + X] = lerp(p[i0 + X]!, p[i2 + X]!, cos);
        p[i2 + X] = p[i1 + X]!;
      }
    } else if (cos > sin) {
      sin /= cos;
      cos = 1;
      if (!invert) {
        p[i2 + Y] = lerp(p[i0 + Y]!, p[i2 + Y]!, sin);
        p[i3 + Y] = p[i2 + Y]!;
      }
    } else cos = sin = 1;
    if (!invert) p[i3 + X] = lerp(p[i0 + X]!, p[i2 + X]!, cos);
    else p[i1 + Y] = lerp(p[i0 + Y]!, p[i2 + Y]!, sin);
  } else {
    if (cos > sin) {
      sin /= cos;
      cos = 1;
      if (!invert) {
        p[i1 + Y] = lerp(p[i0 + Y]!, p[i2 + Y]!, sin);
        p[i2 + Y] = p[i1 + Y]!;
      }
    } else if (sin > cos) {
      cos /= sin;
      sin = 1;
      if (invert) {
        p[i2 + X] = lerp(p[i0 + X]!, p[i2 + X]!, cos);
        p[i3 + X] = p[i2 + X]!;
      }
    } else cos = sin = 1;
    if (invert) p[i3 + Y] = lerp(p[i0 + Y]!, p[i2 + Y]!, sin);
    else p[i1 + X] = lerp(p[i0 + X]!, p[i2 + X]!, cos);
  }
}

/** cuts the quad in XY / UV to a quarter circle's fill from `corner`; false: nothing of it is shown */
function radialCut(fill: number, invert: boolean, corner: number): boolean {
  if (fill < 0.001) return false;
  if ((corner & 1) === 1) invert = !invert;
  if (!invert && fill > 0.999) return true;
  let angle = Math.max(0, Math.min(1, fill));
  if (invert) angle = 1 - angle;
  angle *= Math.PI / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  cutCorners(XY, cos, sin, invert, corner);
  cutCorners(UV, cos, sin, invert, corner);
  return true;
}

function setQuad(v: readonly number[], tx: readonly number[], fx0: number, fx1: number, fy0: number, fy1: number): void {
  const x0 = lerp(v[0]!, v[2]!, fx0);
  const x1 = lerp(v[0]!, v[2]!, fx1);
  const y0 = lerp(v[1]!, v[3]!, fy0);
  const y1 = lerp(v[1]!, v[3]!, fy1);
  XY.set([x0, y0, x0, y1, x1, y1, x1, y0]);
  const u0 = lerp(tx[0]!, tx[2]!, fx0);
  const u1 = lerp(tx[0]!, tx[2]!, fx1);
  const w0 = lerp(tx[1]!, tx[3]!, fy0);
  const w1 = lerp(tx[1]!, tx[3]!, fy1);
  UV.set([u0, w0, u0, w1, u1, w1, u1, w0]);
}

function filled(mesh: UiMesh, t: Xform, im: UiOf<"Image">, s: SpriteData | null, g: ImageGeometry, color: Rgba): void {
  const amount = im.fillAmount;
  if (amount < 0.001) return;
  const v = drawingDimensions(g.w, g.h, s, im.preserveAspect, g.pivot);
  const tx = s ? [...spriteUvs(s).outer] : [0, 0, 0, 0];
  const method = im.fillMethod;
  if (method === 0) {
    const fill = (tx[2]! - tx[0]!) * amount;
    if (im.fillOrigin === 1) {
      v[0] = v[2] - (v[2] - v[0]) * amount;
      tx[0] = tx[2]! - fill;
    } else {
      v[2] = v[0] + (v[2] - v[0]) * amount;
      tx[2] = tx[0]! + fill;
    }
  } else if (method === 1) {
    const fill = (tx[3]! - tx[1]!) * amount;
    if (im.fillOrigin === 1) {
      v[1] = v[3] - (v[3] - v[1]) * amount;
      tx[1] = tx[3]! - fill;
    } else {
      v[3] = v[1] + (v[3] - v[1]) * amount;
      tx[3] = tx[1]! + fill;
    }
  }
  if (amount >= 1 || method === 0 || method === 1) {
    setQuad(v, tx, 0, 1, 0, 1);
    return emit(mesh, t, color);
  }
  const origin = im.fillOrigin;
  const cw = im.fillClockwise;
  if (method === 2) {
    setQuad(v, tx, 0, 1, 0, 1);
    if (radialCut(amount, cw, origin)) emit(mesh, t, color);
  } else if (method === 3) {
    for (let side = 0; side < 2; side++) {
      const even = origin > 1 ? 1 : 0;
      let fx0 = 0;
      let fx1 = 1;
      let fy0 = 0;
      let fy1 = 1;
      if (origin === 0 || origin === 2) [fx0, fx1] = side === even ? [0, 0.5] : [0.5, 1];
      else [fy0, fy1] = side === even ? [0.5, 1] : [0, 0.5];
      setQuad(v, tx, fx0, fx1, fy0, fy1);
      const val = cw ? amount * 2 - side : amount * 2 - (1 - side);
      if (radialCut(Math.max(0, Math.min(1, val)), cw, (side + origin + 3) % 4)) emit(mesh, t, color);
    }
  } else if (method === 4) {
    for (let corner = 0; corner < 4; corner++) {
      const [fx0, fx1] = corner < 2 ? [0, 0.5] : [0.5, 1];
      const [fy0, fy1] = corner === 0 || corner === 3 ? [0, 0.5] : [0.5, 1];
      setQuad(v, tx, fx0, fx1, fy0, fy1);
      const val = cw ? amount * 4 - ((corner + origin) % 4) : amount * 4 - (3 - ((corner + origin) % 4));
      if (radialCut(Math.max(0, Math.min(1, val)), cw, (corner + 2) % 4)) emit(mesh, t, color);
    }
  }
}

/**
 * A raw image's quad: its uv rectangle (from the bottom left) over its rect. `outer`: where its image lies in the
 * texture (uv, a sprite of an atlas a screen put in), the whole texture by default.
 */
export function rawImageMesh(mesh: UiMesh, t: Xform, uv: { x: number; y: number; w: number; h: number }, w: number, h: number, color: Rgba, outer: readonly number[] = [0, 0, 1, 1]): void {
  const [x0, y0, x1, y1] = outer as [number, number, number, number];
  const u = (k: number) => x0 + (x1 - x0) * k;
  const v = (k: number) => y0 + (y1 - y0) * k;
  mesh.quad(t, 0, 0, w, h, color, u(uv.x), v(uv.y), u(uv.x + uv.w), v(uv.y + uv.h));
}
