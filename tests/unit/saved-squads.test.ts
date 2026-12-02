import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSquadSelectionSchema } from "../../src/gen/serverproto_pb";
import { applySavedSquadsBindings, loadedSquad, ROW, SAVED, SAVED_GAME_MODE, savedButtonAt, savedRows, savedTap, savedTexts } from "../../src/screens/saved-squads";
import { build, image, label, raw, view } from "../support/ui-tree";

const loc = new Loc(new Map([["SAVED_SQUADS_POPUP_HEADER", "SAVED TEAMS"], ["SAVED_SQUADS_POPUP_LOAD_BUTTON", "SELECT"], ["SAVED_SQUADS_POPUP_SAVE_BUTTON", "SAVE"]]));
const gamedata = () =>
  Gamedata.load({ tables: async () => ({ constants: [{ savedSquadsFreeCount: 2, savedSquadsVipCount: 1 }], vipPerks: [{ upgradePreviewDeepLinkStoreDefId: 77 }] }) }, loc, ["constants", "vipPerks"]);
const saved = (slot: number, units: number[], spells: number[], leader: number) =>
  create(PlayerSquadSelectionSchema, { gameMode: SAVED_GAME_MODE, slot: BigInt(slot), unitIds: units.map(BigInt), spellIds: spells.map(BigInt), leaderUnitId: BigInt(leader) });

const popup = () => {
  const row: Record<string, ReturnType<typeof label>[]> = { [`${SAVED.content}/Row/${ROW.loadText}`]: [label("*LOAD")], [`${SAVED.content}/Row/${ROW.saveText}`]: [label("*SAVE")], [`${SAVED.content}/Row/${ROW.vipButton}`]: [image()] };
  for (const u of ROW.units)
    for (const p of ["Unit Icon", "Level Label Number", "Restricted Rarity Container/Star Count", "Health Bar/Fill", "Dead Icon", "Selected", "Bonus Indicator", "Affinity", "Leader Icon", "CooldownNode"])
      row[`${SAVED.content}/Row/${u}/${p}`] = [p.includes("Label") || p.includes("Count") ? label("0") : p === "Unit Icon" ? raw() : image()];
  for (const s of ROW.spells) for (const p of ["Spell Icon", "Level Label Number (1)", "Selected", "Active Bonus Container", "No Longer Eligible Container"]) row[`${SAVED.content}/Row/${s}/${p}`] = [p.includes("Label") ? label("0") : p === "Spell Icon" ? raw() : image()];
  return view("ui_view_savedsquadspopupview", build("SavedSquadsPopupView", { [SAVED.header]: [label("*SAVED SQUADS")], [SAVED.close]: [image()], ...row }));
};
const card = (id: number) => ({ definitionId: BigInt(id), level: 5, rarity: 2, gearTier: 1, portrait: `units/${id}`, stone: null });
const look = { gearTierColors: [], healthColor: () => [1, 1, 1, 1] as [number, number, number, number] };

describe("saved teams", () => {
  test("one row per free and VIP slot, the slot's saved squad in it", async () => {
    const gd = await gamedata();
    const rows = savedRows(gd, { squadSelections: [saved(1, [3, 4], [9], 4), create(PlayerSquadSelectionSchema, { gameMode: 2, slot: 0n, unitIds: [5n] })] });
    expect(rows.map((r) => [r.slot, r.vipSlot, r.squad?.unitIds.length ?? null])).toEqual([[0, false, null], [1, false, 2], [2, true, null]]);
  });

  test("SELECT loads, SAVE asks first only over a held slot, a VIP slot without VIP opens the store on the VIP offer", async () => {
    const gd = await gamedata();
    const [empty, held, vip] = savedRows(gd, { squadSelections: [saved(1, [3], [], 3)] });
    expect(savedTap(gd, "load", held!, false)).toEqual({ kind: "load", slot: 1 });
    expect(savedTap(gd, "save", empty!, false)).toEqual({ kind: "save", slot: 0 });
    expect(savedTap(gd, "save", held!, false)).toEqual({ kind: "confirm", slot: 1 });
    expect(savedTap(gd, "load", vip!, false)).toEqual({ kind: "store", item: 77n });
    expect(savedTap(gd, "save", vip!, true)).toEqual({ kind: "save", slot: 2 });
  });

  test("SELECT keeps only what the battle lets in, up to its slots; the leader stays when it came in", () => {
    const s = saved(0, [1, 2, 3, 4], [8, 9], 2);
    expect(loadedSquad(s, new Set([1n, 2n, 4n]), new Set([9n]), 3, 2)).toEqual({ units: [1n, 2n], spells: [9n], leader: 2n });
    expect(loadedSquad(s, new Set([3n, 4n]), new Set(), 5, 2)).toEqual({ units: [3n, 4n], spells: [], leader: 3n });
    expect(loadedSquad(null, new Set([1n]), new Set(), 5, 2)).toEqual({ units: [], spells: [], leader: 0n });
  });

  test("binds a row per slot: the squad's units with the leader, its spells, the VIP mark, the button texts; taps find the row", async () => {
    const gd = await gamedata();
    const v = popup();
    const rows = savedRows(gd, { squadSelections: [saved(0, [3, 4], [9], 4)] });
    applySavedSquadsBindings(v, { rows, cards: new Map([[3n, card(3)], [4n, card(4)]]), spells: new Map([[9n, { icon: "spells/9", level: 2 }]]), excludedSpells: new Set([9n]) }, loc, look, new Map());
    const t = savedTexts(v);
    expect(t.header).toBe("SAVED TEAMS");
    expect(t.rows).toEqual([
      { vip: false, units: 2, spells: 1, leader: 1, load: "SELECT", save: "SAVE" },
      { vip: false, units: 0, spells: 0, leader: -1, load: "SELECT", save: "SAVE" },
      { vip: true, units: 0, spells: 0, leader: -1, load: "SELECT", save: "SAVE" },
    ]);
    const second = v.root.find(SAVED.content).children[1]!;
    expect(savedButtonAt(v, [second.find(ROW.save)])).toEqual({ index: 1, button: "save" });
    expect(v.root.find(SAVED.content).children[0]!.find(`${ROW.spells[0]}/No Longer Eligible Container`).active).toBe(true);
  });
});
