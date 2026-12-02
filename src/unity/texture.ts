// Texture2D data as the GPU takes it: the stored blocks of each mip level (ETC1, ETC2, ASTC as shipped; RGB24 widened
// to RGBA), rows bottom first as the engine keeps them. Where a GPU cannot sample a block format, decodeImage decodes
// a level to RGBA with texture2ddecoder (WebAssembly, MIT). The data is inline (`image data`) or in a resource file of
// the same bundle (`m_StreamData`).
import { decodeBlocks } from "./texture-decoder";

/** RGBA pixels, top row first (what a 2D bitmap holds) */
export interface RgbaImage {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** The texture formats the content set uses (measured: no others in it besides font atlases). */
export const TextureFormat = { Alpha8: 1, RGB24: 3, RGBA32: 4, ETC_RGB4: 34, ETC2_RGBA8: 47, ETC_RGB4Crunched: 64, ETC2_RGBA8Crunched: 65, ASTC_4x4: 48 } as const;

/** A GPU format of a texture's data: RGBA bytes, or compressed blocks. */
export type GpuFormat = "rgba8" | "etc1" | "etc2-rgba8" | "astc-4x4";

/**
 * A texture's data for the GPU: each mip level's bytes (level 0 first), rows bottom first. `crunched`: the levels
 * are one Crunch stream (decodeImage unpacks it; a GPU never samples it as it is).
 */
export interface GpuImage {
  width: number;
  height: number;
  format: GpuFormat;
  levels: Uint8Array[];
  crunched?: true;
}

/** Bytes of a resource file by its name (`archive:/CAB-…/CAB-….resS`), e.g. `World.resource`. */
export type Resources = (name: string) => Uint8Array | undefined;

function imageData(tex: Record<string, unknown>, resources?: Resources): Uint8Array {
  const stream = tex.m_StreamData as { offset: bigint; size: number; path: string } | undefined;
  if (stream && stream.size > 0 && stream.path) {
    const file = resources?.(stream.path);
    if (!file) throw new Error(`texture ${String(tex.m_Name)}: resource file ${stream.path} is not loaded`);
    const at = Number(stream.offset);
    if (at + stream.size > file.length) throw new Error(`texture ${String(tex.m_Name)}: ${stream.path} ends before ${at + stream.size}`);
    return file.subarray(at, at + stream.size);
  }
  return tex["image data"] as Uint8Array;
}

/**
 * An Alpha8 texture's first image (a font atlas: one byte a pixel), its rows as stored: bottom row first, so a glyph
 * rectangle's y (counted from the bottom) indexes its rows.
 */
export function alpha8(tex: Record<string, unknown>, resources?: Resources): { width: number; height: number; alpha: Uint8Array } {
  const width = tex.m_Width as number;
  const height = tex.m_Height as number;
  if (tex.m_TextureFormat !== TextureFormat.Alpha8) throw new Error(`texture ${String(tex.m_Name)}: not an Alpha8 texture (format ${String(tex.m_TextureFormat)})`);
  const data = imageData(tex, resources);
  if (data.length < width * height) throw new Error(`texture ${String(tex.m_Name)}: ${data.length} bytes for ${width} × ${height}`);
  return { width, height, alpha: data.slice(0, width * height) };
}

/** bytes of a level of w × h in a format: 4×4 blocks of 8 (ETC1) or 16 bytes (ETC2 RGBA8, ASTC 4×4), or 4 a pixel */
export function levelBytes(format: GpuFormat, w: number, h: number): number {
  if (format === "rgba8") return w * h * 4;
  const blocks = Math.ceil(w / 4) * Math.ceil(h / 4);
  return blocks * (format === "etc1" ? 8 : 16);
}

const FORMATS: Record<number, GpuFormat> = {
  [TextureFormat.RGBA32]: "rgba8",
  [TextureFormat.ETC_RGB4]: "etc1",
  [TextureFormat.ETC2_RGBA8]: "etc2-rgba8",
  [TextureFormat.ASTC_4x4]: "astc-4x4",
  [TextureFormat.ETC_RGB4Crunched]: "etc1",
  [TextureFormat.ETC2_RGBA8Crunched]: "etc2-rgba8",
};

function widen(data: Uint8Array, n: number): Uint8Array {
  if (data.length < n * 3) throw new RangeError(`RGB24 data of ${data.length} bytes is too short for ${n} pixels`);
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = data[i * 3]!;
    out[i * 4 + 1] = data[i * 3 + 1]!;
    out[i * 4 + 2] = data[i * 3 + 2]!;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** The levels of `data` (w × h at level 0) as stored one after another, as many as are there (up to `count`). */
function splitLevels(data: Uint8Array, format: GpuFormat, width: number, height: number, count: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  let at = 0;
  for (let i = 0, w = width, h = height; i < count; i++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    const n = levelBytes(format, w, h);
    if (at + n > data.length) break;
    out.push(data.subarray(at, at + n));
    at += n;
  }
  if (!out.length) throw new Error(`texture data of ${data.length} bytes is too short for ${width}x${height} (${format})`);
  return out;
}

/** A Texture2D object's data for the GPU: its mip levels as stored (RGB24 widened to RGBA), rows bottom first. */
export function textureImage(tex: Record<string, unknown>, resources?: Resources): GpuImage {
  const width = tex.m_Width as number;
  const height = tex.m_Height as number;
  const code = tex.m_TextureFormat as number;
  const data = imageData(tex, resources);
  const mips = Math.max(1, (tex.m_MipCount as number | undefined) ?? 1);
  if (code === TextureFormat.RGB24) {
    const levels: Uint8Array[] = [];
    let at = 0;
    for (let i = 0, w = width, h = height; i < mips && at + w * h * 3 <= data.length; i++, w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
      levels.push(widen(data.subarray(at, at + w * h * 3), w * h));
      at += w * h * 3;
    }
    if (!levels.length) throw new Error(`texture ${String(tex.m_Name)}: ${data.length} bytes for ${width}x${height} RGB24`);
    return { width, height, format: "rgba8", levels };
  }
  const format = FORMATS[code];
  if (!format) throw new Error(`texture ${String(tex.m_Name)}: texture format ${code} is not supported (only RGB24, RGBA32, ETC_RGB4, ETC2_RGBA8, ASTC 4x4 and crunched ETC)`);
  if (code === TextureFormat.ETC_RGB4Crunched || code === TextureFormat.ETC2_RGBA8Crunched) return { width, height, format, levels: [data], crunched: true };
  return { width, height, format, levels: splitLevels(data, format, width, height, mips) };
}

/**
 * A cube map's data: six faces (+x, -x, +y, -y, +z, -z, as stored), each face's levels as textureImage gives them
 * (rows bottom first, as the GPU samples a cube face the engine uploaded).
 */
export function cubemapImages(tex: Record<string, unknown>, resources?: Resources): GpuImage[] {
  const data = imageData(tex, resources);
  const faceBytes = data.length / 6;
  return Array.from({ length: 6 }, (_, k) => textureImage({ ...tex, m_StreamData: undefined, "image data": data.subarray(k * faceBytes, (k + 1) * faceBytes) }));
}

/** The data with its levels copied out of the file they were read from (so they can move to another thread). */
export const ownImage = (img: GpuImage): GpuImage => ({ ...img, levels: img.levels.map((l) => l.slice()) });

/** Level 0 of a texture's data as RGBA, rows bottom first (decoded for a GPU that cannot sample its blocks). */
export async function decodeImage(img: GpuImage): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const { width, height } = img;
  if (img.format === "rgba8") return { width, height, rgba: img.levels[0]! };
  return { width, height, rgba: await decodeBlocks(img.format, img.levels[0]!, width, height, !!img.crunched) };
}

/** RGBA rows reversed (bottom first ↔ top first). */
export function flipRows<T extends Uint8Array | Uint8ClampedArray>(rgba: T, width: number, height: number): T {
  const out = new (rgba.constructor as new (n: number) => T)(rgba.length);
  const row = width * 4;
  for (let y = 0; y < height; y++) out.set(rgba.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return out;
}

/** A Texture2D object's first image as RGBA, top row first (a 2D bitmap's order). */
export async function decodeTexture(tex: Record<string, unknown>, resources?: Resources): Promise<RgbaImage> {
  const img = await decodeImage(textureImage(tex, resources));
  return { width: img.width, height: img.height, rgba: new Uint8ClampedArray(flipRows(img.rgba, img.width, img.height).buffer) };
}
