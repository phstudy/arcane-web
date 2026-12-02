// Block decoding (ETC1, ETC2 RGBA8, ASTC, Crunch) for GPUs without those formats, by texture2ddecoder compiled to
// WebAssembly (texture2ddecoder-wasm, MIT). Its module loads once: in Node from the package itself, in a browser from
// the package's files the bundler emits beside the client (their URLs below).
import { decode_astc, decode_etc1, decode_etc2a8, initialize, unpack_unity_crunch } from "texture2ddecoder-wasm";

let ready: Promise<void> | undefined;

const inNode = typeof process !== "undefined" && !!process.versions?.node && typeof window === "undefined" && typeof WorkerGlobalScope === "undefined";
declare const WorkerGlobalScope: unknown;

function load(): Promise<void> {
  return (ready ??= (
    inNode
      ? initialize()
      : initialize({
          // the module's script and its binary, as the bundler emits them
          wasmPath: new URL("../../node_modules/texture2ddecoder-wasm/wasm/texture2ddecoder.js", import.meta.url).href,
          locateFile: () => new URL("../../node_modules/texture2ddecoder-wasm/wasm/texture2ddecoder.wasm", import.meta.url).href,
        })
  ).catch((e: unknown) => {
    ready = undefined;
    throw e;
  }));
}

/** BGRA (the decoder's order) as RGBA, in place. */
function toRgba(bgra: Uint8Array): Uint8Array {
  for (let i = 0; i < bgra.length; i += 4) {
    const b = bgra[i]!;
    bgra[i] = bgra[i + 2]!;
    bgra[i + 2] = b;
  }
  return bgra;
}

/**
 * One level of blocks (`format`; a Crunch stream when `crunched`) as RGBA, rows in the data's order (bottom first for
 * the engine's textures), w × h.
 */
export async function decodeBlocks(format: "etc1" | "etc2-rgba8" | "astc-4x4", data: Uint8Array, width: number, height: number, crunched = false): Promise<Uint8Array> {
  await load();
  let blocks = data;
  if (crunched) {
    const unpacked = await unpack_unity_crunch(data);
    if (!unpacked) throw new Error(`a crunched ${format} texture of ${width}x${height} did not unpack`);
    blocks = unpacked;
  }
  const out = format === "etc1" ? await decode_etc1(blocks, width, height) : format === "etc2-rgba8" ? await decode_etc2a8(blocks, width, height) : await decode_astc(blocks, width, height, 4, 4);
  if (!out || out.length !== width * height * 4) throw new Error(`a ${format} texture of ${width}x${height} did not decode`);
  return toRgba(out);
}
