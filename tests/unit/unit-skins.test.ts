import { describe, expect, test } from "vitest";
import { favoriteButton, favoritesUnlocked, readFavorites, toggleFavorite } from "../../src/screens/favorites";
import { skinPreview, skinsOf, stepSkin } from "../../src/screens/unit-skins";
import { HERO_ROW, LOC, gamedata, heroUnit } from "../support/unit-gamedata";

// Favourites kept per account in the browser; the skin preview's states, as the original shows them.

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

describe("favourites", () => {
  test("toggled per account, kept across reads; an unreadable store keeps none", () => {
    const store = memoryStorage();
    expect([...toggleFavorite("acc1", 5, store)]).toEqual([5]);
    expect([...toggleFavorite("acc1", 3, store)].sort()).toEqual([3, 5]);
    expect([...readFavorites("acc2", store)]).toEqual([]);
    expect([...toggleFavorite("acc1", 5, store)]).toEqual([3]);
    store.setItem("arcane.favorites.acc3", "{nonsense");
    expect([...readFavorites("acc3", store)]).toEqual([]);
    const p = (u: bigint[], d: bigint[] = []) => ({ unlockedFeatures: u, disabledFeatures: d });
    expect(favoritesUnlocked(p([1n, 48n]))).toBe(true);
    expect(favoritesUnlocked(p([1n]))).toBe(false);
    expect(favoritesUnlocked(p([48n], [48n]))).toBe(false); // disabled by the server
  });

  test("the details' button stands for any player until the sections' intro, then only with its feature", () => {
    const store = memoryStorage();
    toggleFavorite("acc1", 5, store);
    const locked = { id: "acc1", unlockedFeatures: [1n], disabledFeatures: [] };
    const unlocked = { ...locked, unlockedFeatures: [48n] };
    expect([favoriteButton(locked, 5, false, store), favoriteButton(locked, 6, false, store)]).toEqual([true, false]);
    expect(favoriteButton(locked, 5, true, store)).toBeNull();
    expect(favoriteButton(unlocked, 5, true, store)).toBe(true);
  });
});

describe("skin preview", () => {
  test("not owned: the count; owned: WEAR until worn, then REMOVE; the cycle wraps", async () => {
    const gd = await gamedata();
    const skins = skinsOf(HERO_ROW, gd);
    expect(skins.map((s) => s.skinItemId)).toEqual([8001]);
    const unit = heroUnit();
    expect(skinPreview(skins, 0, unit, () => 0, LOC)).toMatchObject({ name: "SKINNED HERO", owned: false, progress: "0 / 1", worn: false, count: 1 });
    expect(skinPreview(skins, 0, unit, (id) => (id === 8001 ? 1 : 0), LOC)).toMatchObject({ owned: true, worn: false, canEquip: true });
    expect(skinPreview(skins, 0, heroUnit({ skinItemId: 8001n }), (id) => (id === 8001 ? 1 : 0), LOC)).toMatchObject({ owned: true, worn: true });
    expect(skinPreview(skins, 0, undefined, () => 1, LOC)).toMatchObject({ canEquip: false });
    expect([stepSkin(0, -1, 3), stepSkin(2, 1, 3), stepSkin(1, 1, 3)]).toEqual([2, 0, 2]);
  });
});

describe("skin preview binding", () => {
  test("the details' parts the preview hides come back as they were when it closes", async () => {
    const { build, view, label } = await import("../support/ui-tree");
    const { bindSkins, HIDDEN_WHILE_SKINS, SKINS } = await import("../../src/screens/unit-skins");
    const paths = [...Object.values(SKINS), ...HIDDEN_WHILE_SKINS];
    const root = build("UnitDetailsView", { ...Object.fromEntries(paths.map((p) => [p, []])), [SKINS.name]: [label("N")], [SKINS.count]: [label("0")] });
    const v = view("ui_view_unitdetailsview", root);
    root.find(HIDDEN_WHILE_SKINS[3]!).active = false; // a part the prefab keeps off
    const gd = await gamedata();
    bindSkins(v, skinPreview(skinsOf(HERO_ROW, gd), 0, heroUnit(), () => 0, LOC));
    expect(HIDDEN_WHILE_SKINS.map((p) => root.find(p).active)).toEqual(HIDDEN_WHILE_SKINS.map(() => false));
    bindSkins(v, null);
    expect(HIDDEN_WHILE_SKINS.map((p) => root.find(p).active)).toEqual(HIDDEN_WHILE_SKINS.map((_, i) => i !== 3));
    expect(root.find(SKINS.container).active).toBe(false);
  });
});

describe("skins not looked at yet", () => {
  test("a skin item received while the skin was not owned marks its unit; looking at the skins clears it", async () => {
    const { create } = await import("@bufbuild/protobuf");
    const { InventoryDeltaSchema } = await import("../../src/gen/serverproto_pb");
    const { countsBefore, newItemsOf, noteNew, readNew, sawNew } = await import("../../src/screens/new-items");
    const { playerWith } = await import("../support/unit-gamedata");
    const gd = await gamedata();
    const delta = create(InventoryDeltaSchema, { items: [{ id: 8001n, count: 1n }, { id: 13n, count: 5n }] });
    // the counts are the ones before the change (taken when it arrives)
    expect(newItemsOf(delta.items, countsBefore(playerWith([], {}), delta.items), gd).skins).toEqual([HERO_ROW.id]);
    // already owned before (1 held, 1 needed): nothing new
    expect(newItemsOf(delta.items, countsBefore(playerWith([], { 8001: 1 }), delta.items), gd).skins).toEqual([]);
    const store = memoryStorage();
    noteNew("acc", { skins: [HERO_ROW.id] }, store);
    expect([...readNew("skins", "acc", store)]).toEqual([HERO_ROW.id]);
    sawNew("skins", "acc", [HERO_ROW.id], store);
    expect([...readNew("skins", "acc", store)]).toEqual([]);
  });

  test("an emote or a talisman not held before is new; one already held is not", async () => {
    const { create } = await import("@bufbuild/protobuf");
    const { InventoryDeltaSchema } = await import("../../src/gen/serverproto_pb");
    const { countsBefore, newItemsOf } = await import("../../src/screens/new-items");
    const { EMOTE, PIN_ITEM, playerWith } = await import("../support/unit-gamedata");
    const gd = await gamedata();
    const delta = create(InventoryDeltaSchema, { items: [{ id: BigInt(EMOTE), count: 1n }, { id: BigInt(PIN_ITEM), count: 1n }] });
    expect(newItemsOf(delta.items, countsBefore(playerWith([], {}), delta.items), gd)).toMatchObject({ emotes: [EMOTE], pins: [PIN_ITEM] });
    expect(newItemsOf(delta.items, countsBefore(playerWith([], { [EMOTE]: 1, [PIN_ITEM]: 1 }), delta.items), gd)).toMatchObject({ emotes: [], pins: [] });
  });
});
