// What reaches the main thread of a 3D texture: its GPU data as stored when the browser's GPU samples that format
// (gpuFormats on the main thread tells the worker which), else its first image decoded to RGBA here (rows top first;
// a cube map's faces stacked). Baked results keep the GPU data; this is done per answer, for the browser at hand.
import { decodeImage, flipRows, type GpuFormat, type GpuImage } from "../unity/texture";
import { Transfer } from "./rpc";

/** the block formats a GPU may sample (RGBA always: it is no block format) */
export type BlockFormat = Exclude<GpuFormat, "rgba8">;

interface TextureLike {
  name: string;
  width: number;
  height: number;
  cube?: boolean;
  gpu?: GpuImage[];
}

const isTexture = (v: unknown): v is TextureLike & { gpu: GpuImage[] } =>
  !!v && typeof v === "object" && Array.isArray((v as TextureLike).gpu) && typeof (v as TextureLike).name === "string" && typeof (v as TextureLike).width === "number";

const usable = (g: GpuImage, formats: ReadonlySet<GpuFormat>) => !g.crunched && (g.format === "rgba8" || formats.has(g.format));

/** A texture's GPU data decoded: RGBA, rows top first (a cube map's six faces stacked, +x first). */
async function decoded(t: TextureLike & { gpu: GpuImage[] }): Promise<Omit<TextureLike, "gpu"> & { rgba: Uint8Array }> {
  const faces = await Promise.all(t.gpu.map(async (g) => flipRows((await decodeImage(g)).rgba, g.width, g.height)));
  const rgba = faces.length === 1 ? faces[0]! : new Uint8Array(faces.reduce((n, f) => n + f.length, 0));
  if (faces.length > 1) faces.reduce((at, f) => (rgba.set(f, at), at + f.length), 0);
  const { gpu: _gpu, ...rest } = t;
  void _gpu;
  return { ...rest, height: t.height * faces.length, rgba };
}

/**
 * `answer` with every texture the GPU cannot sample decoded (see the module comment): unchanged when there is none,
 * else a new value (the parts that changed copied) moving the decoded pixels instead of the replaced data.
 */
export async function forGpu<T>(answer: Transfer<T>, formats: ReadonlySet<GpuFormat>): Promise<Transfer<T>> {
  const dropped = new Set<ArrayBufferLike>();
  const added: ArrayBuffer[] = [];
  const walk = async (v: unknown, depth: number): Promise<unknown> => {
    if (isTexture(v)) {
      if (v.gpu.every((g) => usable(g, formats))) return v;
      for (const g of v.gpu) for (const l of g.levels) dropped.add(l.buffer);
      const d = await decoded(v);
      added.push(d.rgba.buffer as ArrayBuffer);
      return d;
    }
    if (depth > 5 || !v || typeof v !== "object" || ArrayBuffer.isView(v) || v instanceof Map) return v;
    if (Array.isArray(v)) {
      const out = await Promise.all(v.map((x) => walk(x, depth + 1)));
      return out.some((x, i) => x !== v[i]) ? out : v;
    }
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = await walk(x, depth + 1);
      if (out[k] !== x) changed = true;
    }
    return changed ? out : v;
  };
  const value = (await walk(answer.value, 0)) as T;
  if (value === answer.value) return answer;
  return new Transfer(value, [...answer.transfer.filter((b) => !dropped.has(b as ArrayBufferLike)), ...added]);
}
