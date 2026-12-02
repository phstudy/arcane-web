// A synthetic sprite atlas bundle for tests: Texture2Ds (inline or streamed from a .resS) and Sprites over them, in
// one bundle named "atlas", built with make-bundle.ts.
import { World } from "../../src/content/world";
import { makeBundle, makeSerialized, T } from "./make-bundle";

const vec2 = (name: string) => T.struct("Vector2f", name, [T.float("x"), T.float("y")]);
const texture2d = T.struct("Texture2D", "Base", [
  T.string("m_Name"),
  T.int("m_Width"),
  T.int("m_Height"),
  T.int("m_TextureFormat"),
  T.typeless("image data"),
  T.struct("StreamingInfo", "m_StreamData", [T.u64("offset"), T.u32("size"), T.string("path")]),
]);
const sprite = T.struct("Sprite", "Base", [
  T.string("m_Name"),
  T.struct("Rectf", "m_Rect", [T.float("x"), T.float("y"), T.float("width"), T.float("height")]),
  T.struct("Vector4f", "m_Border", [T.float("x"), T.float("y"), T.float("z"), T.float("w")]),
  T.float("m_PixelsToUnits"),
  vec2("m_Pivot"),
  T.struct("SpriteRenderData", "m_RD", [
    T.pptr("texture", "Texture2D"),
    T.pptr("alphaTexture", "Texture2D"),
    T.struct("Rectf", "textureRect", [T.float("x"), T.float("y"), T.float("width"), T.float("height")]),
    vec2("textureRectOffset"),
    T.u32("settingsRaw"),
  ]),
]);
const assetBundle = T.struct("AssetBundle", "Base", [T.string("m_Name"), T.vector("m_Dependencies", T.string("data"))]);
const types = [
  { classId: 28, root: texture2d },
  { classId: 213, root: sprite },
  { classId: 142, root: assetBundle },
];
const none = { fileId: 0, pathId: 0n };
export const noStream = { offset: 0n, size: 0, path: "" };

export interface Tex {
  id: bigint;
  width: number;
  height: number;
  format: number;
  data: Uint8Array;
  /** store the data in the bundle's .resS at this offset instead of inline */
  streamAt?: number;
}
export interface Spr {
  id: bigint;
  texture: bigint;
  alpha?: bigint;
  rect: [number, number, number, number];
  settingsRaw?: number;
  border?: [number, number, number, number];
  /** a tight sprite: its whole size (default: the rect's) and where its stored rect lies in it (default 0, 0) */
  whole?: [number, number];
  offset?: [number, number];
}

const CAB = "CAB-0123456789abcdef0123456789abcdef";
const RESS = `${CAB}.resS`;

export function atlasBundle(textures: Tex[], sprites: Spr[]): Uint8Array {
  const streamed = textures.filter((t) => t.streamAt !== undefined);
  const ress = new Uint8Array(Math.max(0, ...streamed.map((t) => t.streamAt! + t.data.length)));
  for (const t of streamed) ress.set(t.data, t.streamAt);
  const sf = makeSerialized({
    types,
    objects: [
      { pathId: 1n, type: 2, value: { m_Name: "atlas", m_Dependencies: [] } },
      ...textures.map((t) => ({
        pathId: t.id,
        type: 0,
        value: {
          m_Name: `tex${t.id}`,
          m_Width: t.width,
          m_Height: t.height,
          m_TextureFormat: t.format,
          "image data": t.streamAt === undefined ? t.data : new Uint8Array(0),
          m_StreamData: t.streamAt === undefined ? noStream : { offset: BigInt(t.streamAt), size: t.data.length, path: `archive:/${CAB}/${RESS}` },
        },
      })),
      ...sprites.map((s) => {
        const [l, b, r, t] = s.border ?? [0, 0, 0, 0];
        return {
          pathId: s.id,
          type: 1,
          value: {
            m_Name: `sprite${s.id}`,
            m_Rect: { x: 0, y: 0, width: s.whole?.[0] ?? s.rect[2], height: s.whole?.[1] ?? s.rect[3] },
            m_Border: { x: l, y: b, z: r, w: t },
            m_PixelsToUnits: 100,
            m_Pivot: { x: 0.5, y: 0.5 },
            m_RD: {
              texture: { fileId: 0, pathId: s.texture },
              alphaTexture: s.alpha ? { fileId: 0, pathId: s.alpha } : none,
              textureRect: { x: s.rect[0], y: s.rect[1], width: s.rect[2], height: s.rect[3] },
              textureRectOffset: { x: s.offset?.[0] ?? 0, y: s.offset?.[1] ?? 0 },
              settingsRaw: s.settingsRaw ?? 64,
            },
          },
        };
      }),
    ],
  });
  return makeBundle({ files: [{ name: CAB, data: sf }, ...(streamed.length ? [{ name: RESS, data: ress, flags: 0 }] : [])] });
}

export async function load(textures: Tex[], sprites: Spr[]) {
  const bytes = atlasBundle(textures, sprites);
  const world = new World(async (name) => (name === "atlas" ? bytes : null));
  await world.loadBundle("atlas");
  return world;
}

/** Pixels given top row first (as an image is viewed), stored the way Unity stores them: bottom row first. */
export function unityRows(rows: number[][][]): Uint8Array {
  return new Uint8Array([...rows].reverse().flat(2));
}
export const pixels = (img: { rgba: Uint8ClampedArray; width: number; height: number }) => {
  const rows: number[][][] = [];
  for (let y = 0; y < img.height; y++) {
    const row: number[][] = [];
    for (let x = 0; x < img.width; x++) row.push([...img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)]);
    rows.push(row);
  }
  return rows;
};
