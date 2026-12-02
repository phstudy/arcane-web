// The Vorbis setup headers FSB5 Vorbis streams name by CRC-32 (fsb5.ts), loaded once, when the first Vorbis clip is
// converted: the table (vorbis-setups.bin, ~170 kB deflated) is its own chunk, not part of the worker's code.
import { readVorbisSetups, type VorbisSetup } from "./fsb5";

let table: Promise<Map<number, VorbisSetup>> | undefined;

/** The setup headers by CRC-32. */
export function vorbisSetups(): Promise<Map<number, VorbisSetup>> {
  table ??= (async () => {
    const { default: url } = await import("./vorbis-setups.bin?inline");
    const body = (await fetch(url)).body;
    if (!body) throw new Error("the Vorbis setup table is empty");
    const bytes = new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    return readVorbisSetups(bytes);
  })();
  table.catch(() => (table = undefined)); // a failed load is tried again
  return table;
}
