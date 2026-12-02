import { describe, expect, test } from "vitest";
import { prepareStorage, type StorageLike } from "../../src/content/quota";

const MB = 1 << 20;

function storage(quota: number | undefined, usage: number, persist: boolean | "missing" = true) {
  const calls: string[] = [];
  const s: StorageLike = {
    estimate: async () => (calls.push("estimate"), { quota, usage }),
    ...(persist === "missing" ? {} : { persist: async () => (calls.push("persist"), persist) }),
  };
  return { s, calls };
}

describe("prepareStorage", () => {
  test("asks for persistent storage first, then checks the room against the zip with headroom", async () => {
    const { s, calls } = storage(4000 * MB, 1000 * MB);
    expect(await prepareStorage(1600 * MB, s)).toEqual({ persisted: true });
    expect(calls).toEqual(["persist", "estimate"]);
  });

  test("too little room is refused with what is needed and what is free", async () => {
    const { s } = storage(2000 * MB, 300 * MB);
    const got = await prepareStorage(1600 * MB, s);
    expect(got.persisted).toBe(true);
    expect(got.problem).toBe("not enough storage: the import needs about 1824 MB, the browser offers 1700 MB more. Free some space on the device and try again.");
  });

  test("a browser that does not persist, or tells no quota, still imports", async () => {
    expect(await prepareStorage(10 * MB, storage(undefined, 0, false).s)).toEqual({ persisted: false });
    expect(await prepareStorage(10 * MB, storage(100 * MB, 0, "missing").s)).toEqual({ persisted: false });
  });
});
