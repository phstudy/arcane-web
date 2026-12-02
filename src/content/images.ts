// Sprite images for the main thread. A sprite is a rectangle of its texture (an atlas most of the time): the worker
// answers where (`sprite`: the texture's key, the rectangle, border, pixels per unit) and, once per texture, the whole
// texture as an ImageBitmap (`texture`), which the main thread keeps while any sprite of it is in use (assets.ts) and
// draws from by the sprite's rectangle. A texture with a separate alpha texture (ETC1 has no alpha of its own) comes
// with that alpha merged in; a sprite the packer turned or flipped comes as a texture of its own, upright.
import { decodedTexture, spriteImage, spriteSize } from "../unity/sprite";
import { ownImage, textureImage as textureData, type GpuImage, type RgbaImage } from "../unity/texture";
import type { PPtr, World } from "./world";

/** Where a sprite's pixels are: in the texture `texture` (a key the worker's `texture` method takes), at `rect`. */
export interface SpriteRecord {
  texture: string;
  /** x, y (from the top left), width, height in the texture's pixels */
  rect: [number, number, number, number];
  /** 9-slice border in pixels: left, bottom, right, top (of the whole sprite, padding included) */
  border: [number, number, number, number];
  /**
   * transparent margins the packer trimmed off the sprite, in pixels: left, bottom, right, top. The sprite is `rect`'s
   * size plus these; its pixels are drawn inset by them (as uGUI draws a tight sprite), and its border counts from
   * the whole sprite's edges.
   */
  pad: [number, number, number, number];
  /** pixels per unit */
  ppu: number;
}

/**
 * A sprite as the main thread draws it: its texture (shared with the texture's other sprites) and where in it. The
 * texture is a bitmap (rows top first), or its GPU data as stored where the GPU samples its blocks (rows bottom first).
 */
export interface SpriteBitmap extends SpriteRecord {
  bitmap: ImageBitmap | GpuImage;
  /** done with it: the texture's bitmap is closed once no sprite of it is in use (call once; later calls do nothing) */
  close(): void;
}

export type ToBitmap = (rgba: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => Promise<ImageBitmap>;

/** RGBA pixels as an ImageBitmap, in a browser or worker. */
export const createBitmap: ToBitmap = (rgba, width, height) => createImageBitmap(new ImageData(rgba, width, height));

const TEXTURE_2D = 28;
/** m_RD.settingsRaw: bit 0 packed, bits 2..5 packing rotation (none: 0) */
const PACKED = 1;

/** Python's round(): halves to even, as the crop box of the reference export is rounded */
function roundHalfEven(v: number): number {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/**
 * Texture keys: "t/<bundle>/<pathId>" a Texture2D, "t/<bundle>/<pathId>/<alpha bundle>/<alpha pathId>" one with its
 * alpha texture merged in, "s/<bundle>/<pathId>" the upright pixels of a turned sprite. Bundle names hold no "/".
 */
const textureKey = (bundle: string, pathId: bigint, alpha?: { bundle: string; pathId: bigint }) =>
  alpha ? `t/${bundle}/${pathId}/${alpha.bundle}/${alpha.pathId}` : `t/${bundle}/${pathId}`;

/**
 * Where the Sprite (or Texture2D: whole, without border, as a RawImage draws it) `pathId` of a loaded bundle is; its
 * texture's bundle must be loaded too (a dependency).
 */
export function spriteRecord(world: World, bundle: string, pathId: bigint): SpriteRecord {
  const at = world.locate(bundle, pathId);
  const obj = world.read(at.sf, at.pathId);
  if (at.sf.objects.get(at.pathId)!.classId === TEXTURE_2D) {
    const [w, h] = [obj.m_Width as number, obj.m_Height as number];
    if (!w || !h) throw new Error(`${bundle}: image ${pathId} is empty`);
    return { texture: textureKey(bundle, pathId), rect: [0, 0, w, h], border: [0, 0, 0, 0], pad: [0, 0, 0, 0], ppu: 100 };
  }
  const rd = obj.m_RD as {
    texture: PPtr;
    alphaTexture: PPtr;
    textureRect: { x: number; y: number; width: number; height: number };
    textureRectOffset?: { x: number; y: number };
    settingsRaw: number;
  };
  const b = obj.m_Border as { x: number; y: number; z: number; w: number };
  const border: SpriteRecord["border"] = [b.x, b.y, b.z, b.w];
  const ppu = obj.m_PixelsToUnits as number;
  // a tight sprite: its stored pixels (textureRect) lie at textureRectOffset inside the whole sprite (m_Rect)
  const whole = obj.m_Rect as { width: number; height: number } | undefined;
  const off = rd.textureRectOffset ?? { x: 0, y: 0 };
  const padOf = (w: number, h: number): SpriteRecord["pad"] =>
    whole ? [off.x, off.y, Math.max(0, whole.width - off.x - w), Math.max(0, whole.height - off.y - h)].map((v) => Math.max(0, v)) as SpriteRecord["pad"] : [0, 0, 0, 0];
  const rotation = rd.settingsRaw & PACKED ? (rd.settingsRaw >> 2) & 0xf : 0;
  if (rotation) {
    // turned or flipped in its atlas: the upright pixels as a texture of their own
    const img = spriteSize(world, at);
    if (!img.width || !img.height) throw new Error(`${bundle}: image ${pathId} is empty`);
    return { texture: `s/${bundle}/${pathId}`, rect: [0, 0, img.width, img.height], border, pad: padOf(img.width, img.height), ppu };
  }
  const tex = world.resolve(at.sf, rd.texture);
  if (!tex) throw new Error(`sprite ${String(obj.m_Name)}: texture ${rd.texture.fileId}:${rd.texture.pathId} is not loaded`);
  const alpha = rd.alphaTexture.pathId === 0n ? null : world.resolve(at.sf, rd.alphaTexture);
  if (rd.alphaTexture.pathId !== 0n && !alpha) throw new Error(`sprite ${String(obj.m_Name)}: alpha texture is not loaded`);
  const t = world.read(tex.sf, tex.pathId);
  const [tw, th] = [t.m_Width as number, t.m_Height as number];
  // the rect counts y from the bottom; textures are drawn top row first
  const r = rd.textureRect;
  const clampX = (v: number) => Math.min(tw, Math.max(0, v));
  const clampY = (v: number) => Math.min(th, Math.max(0, v));
  const x0 = clampX(roundHalfEven(r.x));
  const x1 = clampX(roundHalfEven(r.x + r.width));
  const top = clampY(th - roundHalfEven(r.y + r.height));
  const bottom = clampY(th - roundHalfEven(r.y));
  if (x1 <= x0 || bottom <= top) throw new Error(`${bundle}: image ${pathId} is empty`);
  const key = textureKey(world.bundleOf(tex.sf), tex.pathId, alpha ? { bundle: world.bundleOf(alpha.sf), pathId: alpha.pathId } : undefined);
  return { texture: key, rect: [x0, top, x1 - x0, bottom - top], border, pad: padOf(x1 - x0, bottom - top), ppu };
}

/** The texture of key `key` (see spriteRecord) as RGBA pixels, top row first; loads the bundles it needs. */
export function textureImage(world: World, key: string): Promise<RgbaImage> {
  const [kind, bundle, id, alphaBundle, alphaId] = key.split("/");
  if (!bundle || !id || (kind !== "t" && kind !== "s")) throw new Error(`not a texture key: ${key}`);
  if (kind === "s") return world.withBundle(bundle, () => spriteImage(world, world.locate(bundle, BigInt(id))));
  return world.withBundle(bundle, async () => {
    const color = await decoded(world, bundle, BigInt(id));
    if (!alphaBundle || !alphaId) return color;
    const alpha = await world.withBundle(alphaBundle, () => decoded(world, alphaBundle, BigInt(alphaId)));
    // the alpha texture's red channel, sampled at the nearest pixel when its size differs
    const out = new Uint8ClampedArray(color.rgba);
    for (let y = 0; y < color.height; y++) {
      const ay = Math.floor((y * alpha.height) / color.height);
      for (let x = 0; x < color.width; x++) {
        const ax = Math.floor((x * alpha.width) / color.width);
        out[(y * color.width + x) * 4 + 3] = alpha.rgba[(ay * alpha.width + ax) * 4]!;
      }
    }
    return { width: color.width, height: color.height, rgba: out };
  });
}

/** a Texture2D of a loaded bundle, decoded once while the bundle stays loaded (atlases serve many sprites) */
function decoded(world: World, bundle: string, pathId: bigint): Promise<RgbaImage> {
  return decodedTexture(world, world.locate(bundle, pathId));
}

/**
 * The texture of key `key` as its GPU data, when it is one drawn whole from a block format (an atlas without a
 * separate alpha texture); null when it is drawn from decoded pixels (textureImage).
 */
export function textureBlocks(world: World, key: string): Promise<GpuImage | null> {
  const [kind, bundle, id, alphaBundle] = key.split("/");
  if (kind !== "t" || !bundle || !id || alphaBundle) return Promise.resolve(null);
  return world.withBundle(bundle, () => {
    const at = world.locate(bundle, BigInt(id));
    const img = textureData(world.read(at.sf, at.pathId), (name) => world.resource(name));
    return img.format === "rgba8" || img.crunched ? null : ownImage({ ...img, levels: img.levels.slice(0, 1) });
  });
}

/** What a texture is baked as (and made as on use): its GPU data when it is an atlas of blocks, else its pixels. */
export async function textureToKeep(world: World, key: string): Promise<GpuImage | RgbaImage> {
  return (await textureBlocks(world, key)) ?? (await textureImage(world, key));
}
