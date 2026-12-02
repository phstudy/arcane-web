// A Sprite's pixels: its rectangle cut from its texture, turned upright when the packer rotated it, with the alpha of a
// separate alpha texture (ETC1 has none of its own). Follows the same rules as UnityPy's sprite export, minus tight
// packing masks.
import type { PPtr, Resolved, World } from "../content/world";
import type { SerializedFile } from "./serialized";
import { decodeTexture, type RgbaImage } from "./texture";

export interface SpriteImage extends RgbaImage {
  /** 9-slice border in pixels: left, bottom, right, top */
  border: [number, number, number, number];
  /** pixels per unit */
  ppu: number;
}

/** m_RD.settingsRaw: bit 0 packed, bits 2..5 packing rotation */
const PACKED = 1;
const Rotation = { None: 0, FlipHorizontal: 1, FlipVertical: 2, Rotate180: 3, Rotate90: 4 } as const;
type Rotation = number;

/** A Texture2D of a loaded file as RGBA (top row first), decoded once while its bundle stays loaded (an atlas serves many sprites). */
export function decodedTexture(world: World, at: Resolved): Promise<RgbaImage> {
  const tex = world.read(at.sf, at.pathId);
  const made = world.derive(at.sf, `texture ${at.pathId}`, () => decodeTexture(tex, (name) => world.resource(name)), () => (tex.m_Width as number) * (tex.m_Height as number) * 4);
  // a failed decode is not kept: the next use tries again
  made.catch(() => world.forget(at.sf, `texture ${at.pathId}`));
  return made;
}

function texture(world: World, from: SerializedFile, pptr: PPtr, what: string): Promise<RgbaImage> | null {
  if (pptr.pathId === 0n) return null;
  const at = world.resolve(from, pptr);
  if (!at) throw new Error(`${what} ${pptr.fileId}:${pptr.pathId} is not loaded`);
  return decodedTexture(world, at);
}

/** Python's round(): halves to even, as the crop box of the reference export is rounded */
function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** An image of 32-bit RGBA pixels turned by a packing rotation. */
function transform(src: Uint32Array, w: number, h: number, rotation: Rotation): { px: Uint32Array; width: number; height: number } {
  const out = new Uint32Array(w * h);
  const turned = rotation === Rotation.Rotate90;
  const ow = turned ? h : w;
  for (let y = 0; y < (turned ? w : h); y++)
    for (let x = 0; x < ow; x++) {
      let sx = x;
      let sy = y;
      if (rotation === Rotation.FlipHorizontal) sx = w - 1 - x;
      else if (rotation === Rotation.FlipVertical) sy = h - 1 - y;
      else if (rotation === Rotation.Rotate180) [sx, sy] = [w - 1 - x, h - 1 - y];
      else if (turned) [sx, sy] = [w - 1 - y, x]; // stored turned clockwise: turn it back counter-clockwise
      out[y * ow + x] = src[sy * w + sx]!;
    }
  return { px: out, width: ow, height: turned ? w : h };
}

/** The size of the Sprite at `at` upright (its texture rectangle, turned back when packed turned). */
export function spriteSize(world: World, at: Resolved): { width: number; height: number } {
  const rd = world.read(at.sf, at.pathId).m_RD as { textureRect: { x: number; y: number; width: number; height: number }; settingsRaw: number };
  const r = rd.textureRect;
  const w = Math.max(0, roundHalfEven(r.x + r.width) - roundHalfEven(r.x));
  const h = Math.max(0, roundHalfEven(r.y + r.height) - roundHalfEven(r.y));
  const rotation: Rotation = rd.settingsRaw & PACKED ? (rd.settingsRaw >> 2) & 0xf : Rotation.None;
  return rotation === Rotation.Rotate90 ? { width: h, height: w } : { width: w, height: h };
}

/** The upright pixels of the Sprite at `at`, with its border and pixels per unit. */
export async function spriteImage(world: World, at: Resolved): Promise<SpriteImage> {
  const sprite = world.read(at.sf, at.pathId);
  const name = `sprite ${String(sprite.m_Name)}`;
  const rd = sprite.m_RD as { texture: PPtr; alphaTexture: PPtr; textureRect: { x: number; y: number; width: number; height: number }; settingsRaw: number };
  const texWait = texture(world, at.sf, rd.texture, `${name}: texture`);
  if (!texWait) throw new Error(`${name} has no texture`);
  const tex = await texWait;
  const alpha = await texture(world, at.sf, rd.alphaTexture, `${name}: alpha texture`);

  // the rect counts y from the bottom; the decoded texture is top row first
  const r = rd.textureRect;
  const clampX = (v: number) => Math.min(tex.width, Math.max(0, v));
  const clampY = (v: number) => Math.min(tex.height, Math.max(0, v));
  const x0 = clampX(roundHalfEven(r.x));
  const x1 = clampX(roundHalfEven(r.x + r.width));
  const top = clampY(tex.height - roundHalfEven(r.y + r.height));
  const bottom = clampY(tex.height - roundHalfEven(r.y));
  const w = Math.max(0, x1 - x0);
  const h = Math.max(0, bottom - top);

  const crop = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((top + y) * tex.width + x0) * 4;
    crop.set(tex.rgba.subarray(from, from + w * 4), y * w * 4);
    if (!alpha) continue;
    const ay = Math.floor(((top + y) * alpha.height) / tex.height);
    for (let x = 0; x < w; x++) {
      const ax = Math.floor(((x0 + x) * alpha.width) / tex.width);
      crop[(y * w + x) * 4 + 3] = alpha.rgba[(ay * alpha.width + ax) * 4]!;
    }
  }

  const rotation: Rotation = rd.settingsRaw & PACKED ? (rd.settingsRaw >> 2) & 0xf : Rotation.None;
  const upright = rotation === Rotation.None ? { px: new Uint32Array(crop.buffer), width: w, height: h } : transform(new Uint32Array(crop.buffer), w, h, rotation);
  const b = sprite.m_Border as { x: number; y: number; z: number; w: number };
  return {
    width: upright.width,
    height: upright.height,
    rgba: new Uint8ClampedArray(upright.px.buffer),
    border: [b.x, b.y, b.z, b.w],
    ppu: sprite.m_PixelsToUnits as number,
  };
}

/** a sprite's render data as its mesh is drawn: where its texture rect's centre is and how many pixels a unit takes */
export interface SpriteUvTransform {
  /** pixels per unit across, the texture rect's centre x (pixels), pixels per unit up, its centre y */
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * A sprite mesh's texture coordinates when its render data leaves them empty (every one 0, as a tight mesh's are
 * stored): the engine maps the mesh onto its texture, each vertex at its position in units times the pixels per unit
 * from the texture rect's centre (`uv`: the render data's uv transform). `positions`: the vertices in the engine's
 * space (x not mirrored), 3 per vertex; out: u, v per vertex (v up, from the texture's bottom row).
 */
export function spriteUvs(positions: Float32Array, uv: SpriteUvTransform, width: number, height: number): Float32Array {
  const n = positions.length / 3;
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = (positions[i * 3]! * uv.x + uv.y) / width;
    out[i * 2 + 1] = (positions[i * 3 + 1]! * uv.z + uv.w) / height;
  }
  return out;
}
