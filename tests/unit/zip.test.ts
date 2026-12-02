import { describe, expect, test } from "vitest";
import { entryStream, listEntries, type ZipEntry } from "../../src/content/zip";
import { bytes, fflateZip, zip64Zip, type TestEntry } from "../support/zip";

const entries: TestEntry[] = [
  { name: "content/v29/asset_bundle_metadata.json", data: new TextEncoder().encode('{"bundleInfo":[]}'), method: "deflate" },
  { name: "content/v29/assets/bundle_a", data: bytes(300_000, 7), method: "store" },
  { name: "content/v29/localization/Loc_English.txt", data: new TextEncoder().encode("key|text\n".repeat(5000)), method: "deflate" },
  { name: "content/v29/assets/empty", data: new Uint8Array(0), method: "store" },
];

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

describe.each([
  ["fflate zip", fflateZip],
  ["Zip64 zip", zip64Zip],
])("%s", (_label, build) => {
  const blob = new Blob([build(entries) as Uint8Array<ArrayBuffer>]);

  test("lists every entry with its method and sizes from the central directory", async () => {
    const list = await listEntries(blob);
    expect(list.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (const [i, e] of list.entries()) {
      const want = entries[i]!;
      expect(e.size).toBe(want.data.length);
      expect(e.method).toBe(want.method === "store" ? 0 : 8);
    }
  });

  test("streams stored and deflated entries back byte-exact", async () => {
    const list = await listEntries(blob);
    for (const [i, e] of list.entries()) {
      expect(await readAll(entryStream(blob, e))).toEqual(entries[i]!.data);
    }
  });

  test("reads only the entry's byte range", async () => {
    const list = await listEntries(blob);
    const sliced: [number, number][] = [];
    const spy = new Proxy(blob, {
      get(target, prop) {
        if (prop === "slice")
          return (start: number, end: number) => {
            sliced.push([start, end]);
            return target.slice(start, end);
          };
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    const e = list[1]!;
    await readAll(entryStream(spy, e));
    expect(sliced.length).toBeGreaterThan(0);
    for (const [s, end] of sliced) {
      expect(s).toBeGreaterThanOrEqual(e.localHeaderOffset);
      expect(end - s).toBeLessThanOrEqual(e.compressedSize + 30 + 1024);
    }
  });
});

test("a corrupted entry fails its CRC check instead of streaming wrong bytes", async () => {
  const zip = fflateZip([{ name: "a.bin", data: bytes(1000, 3), method: "store" }]);
  zip[100] = zip[100]! ^ 0xff; // inside the stored data
  const blob = new Blob([zip as Uint8Array<ArrayBuffer>]);
  const [e] = (await listEntries(blob)) as [ZipEntry];
  await expect(readAll(entryStream(blob, e))).rejects.toThrow(/CRC/);
});

test("a truncated zip is refused", async () => {
  const zip = fflateZip(entries);
  await expect(listEntries(new Blob([zip.slice(0, zip.length - 40) as Uint8Array<ArrayBuffer>]))).rejects.toThrow(/zip/i);
});
