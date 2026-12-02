import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { entryStream, listEntries } from "../../src/content/zip";
import { ZipWriter, type ZipInput } from "../../tools/web-pack/zip-writer";

async function zipOf(entries: ZipInput[], forceZip64: boolean): Promise<Blob> {
  const parts: Uint8Array[] = [];
  const w = new ZipWriter(async (c) => void parts.push(c.slice()), forceZip64);
  for (const e of entries) await w.add(e);
  await w.finish();
  return new Blob(parts as Uint8Array<ArrayBuffer>[]);
}

const entry = (name: string, data: Uint8Array, method: 0 | 8): ZipInput => ({ name, size: data.length, crc32: crc32(data), method, body: method ? new Uint8Array(deflateRawSync(data)) : data });

describe("the web pack's zip writer", () => {
  for (const zip64 of [false, true]) {
    test(`writes what the importer's zip reader reads back${zip64 ? " (Zip64 form)" : ""}`, async () => {
      const big = new Uint8Array(70_000).map((_, i) => (i * 7) & 0xff);
      const data: [string, Uint8Array, 0 | 8][] = [["web-pack.json", new TextEncoder().encode("{}"), 8], ["baked/v/t/ab.png", big, 0], ["baked/v/r/unit/cd", big, 8], ["empty", new Uint8Array(0), 0]];
      const blob = await zipOf(data.map(([n, d, m]) => entry(n, d, m)), zip64);
      const listed = await listEntries(blob);
      expect(listed.map((e) => [e.name, e.method, e.size])).toEqual(data.map(([n, d, m]) => [n, m, d.length]));
      for (const [i, e] of listed.entries()) expect(new Uint8Array(await new Response(entryStream(blob, e)).arrayBuffer())).toEqual(data[i]![1]);
    });
  }

  test("more entries than a plain zip can count take the Zip64 end records", async () => {
    const files = Array.from({ length: 0xffff + 2 }, (_, i) => entry(`f${i}`, new Uint8Array([i & 0xff]), 0));
    const listed = await listEntries(await zipOf(files, false));
    expect(listed.length).toBe(0xffff + 2);
    expect(listed.at(-1)!.name).toBe(`f${0xffff + 1}`);
  });
});
