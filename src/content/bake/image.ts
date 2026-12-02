// Images in baked results: the textures the 2D layer draws sprites from ("ui": kept exactly), and the textures of 3D
// models and scenes inside records ("model"). A baked image is a PNG (what a browser baking on use writes, with
// png.ts: exact and needs no encoder of the platform's) or a WebP (what the web pack tool writes: lossless for "ui",
// near-transparent quality for "model", whose pixels were a lossy GPU format already); readers tell them by their
// first bytes. The browser decodes either natively into an ImageBitmap (off the main thread, no pixels through JS).
import { decodePng, encodePng, type Deflate } from "./png";
import type { GpuImage } from "../../unity/texture";

/** what an image is drawn as: a sprite atlas of the 2D layer, or a 3D model's or scene's texture */
export type ImageUse = "ui" | "model";

export interface RgbaPixels {
  width: number;
  height: number;
  rgba: Uint8Array | Uint8ClampedArray;
}

/**
 * A 3D texture's pixels as the renderer uploads them: the GPU data as stored (its levels, rows bottom first; a cube
 * map's six faces), RGBA bytes decoded from it (rows top first) where the GPU cannot sample its blocks, or a baked
 * image decoded by the browser (straight alpha, no colour conversion: the same values).
 */
export type ModelPixels =
  | { gpu: GpuImage[]; rgba?: undefined; bitmap?: undefined }
  | { rgba: Uint8Array; bitmap?: undefined; gpu?: undefined }
  | { bitmap: ImageBitmap; rgba?: undefined; gpu?: undefined };

/** an image file's pixels: RGBA bytes, or a bitmap the browser decoded */
export type FilePixels = { rgba: Uint8Array; bitmap?: undefined } | { bitmap: ImageBitmap; rgba?: undefined };

export interface ImageCodec {
  /** pixels (top row first) as an image file */
  encode(pixels: RgbaPixels, use: ImageUse): Promise<Uint8Array>;
  /** a record's image file as its pixels */
  decode(file: Uint8Array): Promise<FilePixels>;
  /** a sprite atlas's image file as a bitmap to draw */
  bitmap(file: Uint8Array): Promise<ImageBitmap>;
}

export class ImageFormatError extends Error {
  override name = "ImageFormatError";
}

const PNG = [0x89, 0x50, 0x4e, 0x47];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];
const at = (file: Uint8Array, offset: number, magic: number[]) => magic.every((b, i) => file[offset + i] === b);

/** the media type of a baked image file */
export function imageType(file: Uint8Array): "image/png" | "image/webp" {
  if (at(file, 0, PNG)) return "image/png";
  if (at(file, 0, RIFF) && at(file, 8, WEBP)) return "image/webp";
  throw new ImageFormatError("not a PNG or WebP image");
}

/** whether bytes are an image file (a record's chunk that is stored as it is, not compressed again) */
export const isImageFile = (file: Uint8Array): boolean => at(file, 0, PNG) || (at(file, 0, RIFF) && at(file, 8, WEBP));

const asBlob = (file: Uint8Array) => new Blob([file as Uint8Array<ArrayBuffer>], { type: imageType(file) });

/**
 * The browser's: writes PNGs (png.ts, exact), decodes PNG and WebP natively. A model's texture keeps straight alpha
 * and its colour values (no premultiplying, no colour space conversion), as its RGBA bytes would upload.
 */
export function browserImages(z: Deflate): ImageCodec {
  return {
    encode: (p) => encodePng(new Uint8Array(p.rgba.buffer, p.rgba.byteOffset, p.rgba.byteLength), p.width, p.height, z),
    decode: async (file) => ({ bitmap: await createImageBitmap(asBlob(file), { premultiplyAlpha: "none", colorSpaceConversion: "none" }) }),
    bitmap: (file) => createImageBitmap(asBlob(file), { colorSpaceConversion: "none" }),
  };
}

/**
 * PNG only, pixels in JS (where the platform has no image decoder, e.g. Node): records' images come back as RGBA;
 * `toBitmap` makes a sprite atlas's bitmap from its pixels.
 */
export function pngImages(z: Deflate, toBitmap?: (p: RgbaPixels) => Promise<ImageBitmap>): ImageCodec {
  const pixels = (file: Uint8Array) => {
    if (imageType(file) !== "image/png") throw new ImageFormatError("this codec reads PNG only");
    return decodePng(file, z);
  };
  return {
    encode: (p) => encodePng(new Uint8Array(p.rgba.buffer, p.rgba.byteOffset, p.rgba.byteLength), p.width, p.height, z),
    decode: async (file) => ({ rgba: (await pixels(file)).rgba }),
    bitmap: async (file) => {
      if (!toBitmap) throw new ImageFormatError("no bitmaps here");
      return toBitmap(await pixels(file));
    },
  };
}

// ---- GPU data files ------------------------------------------------------------------------------------------------
// A texture kept in its GPU format (a sprite atlas of blocks): "AGT1" | u32 LE header length | header JSON
// { width, height, format, levels: [byte length, ...] } | the levels one after another.

const GPU_MAGIC = [0x41, 0x47, 0x54, 0x31]; // "AGT1"

/** whether bytes are a GPU data file */
export const isGpuFile = (file: Uint8Array): boolean => at(file, 0, GPU_MAGIC);

/** a texture's GPU data as a file */
export function encodeGpu(img: GpuImage): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify({ width: img.width, height: img.height, format: img.format, levels: img.levels.map((l) => l.length) }));
  const out = new Uint8Array(8 + header.length + img.levels.reduce((n, l) => n + l.length, 0));
  out.set(GPU_MAGIC, 0);
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);
  let pos = 8 + header.length;
  for (const l of img.levels) {
    out.set(l, pos);
    pos += l.length;
  }
  return out;
}

/** a GPU data file as the texture's data (its levels copied out of the file) */
export function decodeGpu(file: Uint8Array): GpuImage {
  if (!isGpuFile(file)) throw new ImageFormatError("not a GPU data file");
  const n = new DataView(file.buffer, file.byteOffset, file.byteLength).getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(file.subarray(8, 8 + n))) as { width: number; height: number; format: GpuImage["format"]; levels: number[] };
  let pos = 8 + n;
  const levels = h.levels.map((len) => {
    if (pos + len > file.length) throw new ImageFormatError("GPU data file is truncated");
    const l = file.slice(pos, pos + len);
    pos += len;
    return l;
  });
  return { width: h.width, height: h.height, format: h.format, levels };
}
