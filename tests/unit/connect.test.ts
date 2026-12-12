import { describe, expect, test } from "vitest";
import type { Connection } from "../../src/net/connection";
import { RELEASE_NAME, type ReleasePins } from "../../src/content/release";
import { accountId, anonAccount, anonIdKey, checkRelease, connectsAtOnce, enter, restoreAccount, showLanguages, signIn } from "../../src/screens/connect";

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

function fakeConnection(failLogin = false): Pick<Connection, "login"> & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    login: async (anonId: string) => {
      calls.push(`login ${anonId}`);
      if (failLogin) throw new Error("no such account");
      return { publicId: "p1", authToken: "t" };
    },
  };
}

const S1 = "http://server-one:8080";
const S2 = "https://server-two";

describe("connect", () => {
  test("the anon id is made once and kept per server", () => {
    const storage = memoryStorage();
    let n = 0;
    const uuid = () => `id-${++n}`;
    expect(anonAccount(storage, S1, uuid)).toEqual({ anonId: "id-1", isNew: true });
    expect(storage.getItem(anonIdKey(S1))).toBe("id-1");
    expect(accountId(storage, S1)).toBe("id-1");
    expect(anonAccount(storage, S1, uuid)).toEqual({ anonId: "id-1", isNew: false });
  });

  test("a new account only logs in: it plays the tutorial (the first screen decides), nothing is skipped", async () => {
    const storage = memoryStorage();
    const { anonId } = anonAccount(storage, S1, () => "a");
    const conn = fakeConnection();
    await enter(conn, anonId);
    expect(conn.calls).toEqual(["login a"]);
    expect([...Array(storage.length).keys()].map((i) => storage.key(i))).toEqual([anonIdKey(S1)]);
  });

  test("a second server gets its own account", async () => {
    const storage = memoryStorage();
    let n = 0;
    const uuid = () => `id-${++n}`;
    anonAccount(storage, S1, uuid);
    expect(anonAccount(storage, S2, uuid)).toEqual({ anonId: "id-2", isNew: true });
    expect(accountId(storage, S1)).toBe("id-1");
    expect(accountId(storage, "http://never")).toBeUndefined();
  });

  test("an account id entered by the player replaces this browser's", () => {
    const storage = memoryStorage();
    const made = anonAccount(storage, S1, () => "fresh"); // made, then the player restores an older account instead
    restoreAccount(storage, S1, "  restored-id ");
    expect(made.isNew).toBe(true);
    expect(anonAccount(storage, S1, () => "x")).toEqual({ anonId: "restored-id", isNew: false });
  });

  test("signIn with an entered id keeps this browser's id until the login with the entered one succeeds", async () => {
    const storage = memoryStorage();
    anonAccount(storage, S1, () => "fresh"); // made on an earlier visit
    await expect(signIn(fakeConnection(true), storage, S1, " typo ")).rejects.toThrow("no such account");
    expect(accountId(storage, S1)).toBe("fresh");
    const again = fakeConnection();
    expect(await signIn(again, storage, S1, "")).toBe("fresh");
    expect(again.calls).toEqual(["login fresh"]);
  });

  test("signIn with an entered id that logs in: it replaces this browser's id", async () => {
    const storage = memoryStorage();
    anonAccount(storage, S1, () => "fresh");
    const conn = fakeConnection();
    expect(await signIn(conn, storage, S1, "  restored-id ")).toBe("restored-id");
    expect(conn.calls).toEqual(["login restored-id"]);
    expect(accountId(storage, S1)).toBe("restored-id");
    const next = fakeConnection();
    expect(await signIn(next, storage, S1, "restored-id")).toBe("restored-id");
    expect(next.calls).toEqual(["login restored-id"]);
  });

  test("signIn without an entered id makes this browser's account on first use", async () => {
    const storage = memoryStorage();
    const conn = fakeConnection();
    const id = await signIn(conn, storage, S1, "", () => "made");
    expect(id).toBe("made");
    expect(conn.calls).toEqual(["login made"]);
  });
});

describe("the imported set against the server's release, on connect", () => {
  const h = (c: string) => c.repeat(64);
  const pins: ReleasePins = { release: RELEASE_NAME, metadataSha256: h("a"), gamedataSha256: h("b"), gamedataJsonSha256: h("c"), localizationSha256: { English: h("1"), German: h("2") } };
  const hashes = { "asset_bundle_metadata.json": h("a"), "gamedata/gamedata-static.bin": h("b"), "localization/Loc_English.txt": h("1"), "localization/Loc_German.txt": h("9") };

  test("a language the server rebuilt since the import shows in English, and says so", () => {
    const logged: string[] = [];
    expect(checkRelease(hashes, pins, (t) => logged.push(t)).languages).toEqual(new Set(["English"]));
    expect(logged).toEqual([expect.stringMatching(/English.*German/)]);
  });

  test("the content section says, before connecting, which languages show in English (the tests read them from data-english)", () => {
    const el = { dataset: {} as Record<string, string>, textContent: "" } as unknown as HTMLElement;
    showLanguages(el, ["German", "Japanese"]);
    expect(el.dataset.english).toBe("German,Japanese");
    expect(el.textContent).toMatch(/Shown in English.*German, Japanese.*Import the server's content set again/);
    showLanguages(el, []);
    expect([el.dataset.english, el.textContent]).toEqual(["", ""]);
  });

  test("a set of another bundle list cannot connect, and the player is told to import the server's", () => {
    expect(() => checkRelease({ ...hashes, "asset_bundle_metadata.json": h("f") }, pins, () => {})).toThrow(/bundle list.*import the content set of the server's release/);
  });
});

describe("connects by itself as the screen opens", () => {
  const at = (o: Partial<Parameters<typeof connectsAtOnce>[0]>) =>
    connectsAtOnce({ contentReady: true, flag: false, tabServer: undefined, base: S1, keptAccount: undefined, ...o });
  test("the desktop program's connect flag", () => {
    expect(at({ flag: true })).toBe(true);
    expect(at({ flag: true, keptAccount: "a" })).toBe(true);
  });
  test("a reload of a tab playing on this server, with the account this browser keeps for it", () => {
    expect(at({ tabServer: S1, keptAccount: "a" })).toBe(true);
  });
  test("a new tab, another server's tab, or a tab whose account is gone (storage cleared) shows the form", () => {
    expect(at({ keptAccount: "a" })).toBe(false);
    expect(at({ tabServer: S2, keptAccount: "a" })).toBe(false);
    expect(at({ tabServer: S1 })).toBe(false);
  });
  test("never without a usable content set (none, or one with a problem): the form says what to import", () => {
    expect(at({ contentReady: false, flag: true })).toBe(false);
    expect(at({ contentReady: false, tabServer: S1, keptAccount: "a" })).toBe(false);
  });
});
