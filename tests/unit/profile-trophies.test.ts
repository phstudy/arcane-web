import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { InventoryDeltaSchema, InventoryItemSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyTrophyBindings, grantedTrophies, ownedTrophies, TROPHIES, TROPHY_ITEM, trophyTurn } from "../../src/screens/profile-trophies";
import { celebrationCloses, CELEBRATION, orderCelebrationCanvases } from "../../src/screens/trophy-celebration";
import { textOf } from "../../src/ui/tree";
import { build, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(parseLoc("PLAYER_PROFILE_TROPHY_TITLE|TROPHIES ({0})\nT_A|ALPHA\nT_B|BETA\nT_C|GAMMA"));
const ROWS = [
  { id: 1, type: "PROFILE_TROPHY", nameKey: "T_A", profileTrophySort: 2, profileTrophy3DIcon: "profile_3d_trophies/a" },
  { id: 2, type: "PROFILE_TROPHY", nameKey: "T_B", profileTrophySort: 1, profileTrophy3DIcon: "" },
  { id: 3, type: "PROFILE_TROPHY", nameKey: "T_C", profileTrophySort: 1, profileTrophy3DIcon: "profile_3d_trophies/c" },
  { id: 13, type: "CURRENCY", nameKey: "GOLD" },
];
const gd = () => Gamedata.load({ tables: async () => ({ inventoryItem: ROWS }) }, loc, ["inventoryItem"]);
const item = (id: number, count: number) => create(InventoryItemSchema, { id: BigInt(id), count: BigInt(count) });

describe("trophy showcase", () => {
  test("owned trophies: trophy items with a count, by the showcase sort, inventory order among equals", async () => {
    const player = create(PlayerSchema, { itemInventory: [item(1, 1), item(13, 500), item(3, 1), item(2, 1), item(4, 0)] });
    expect(ownedTrophies(await gd(), player).map((t) => t.id)).toEqual([3n, 2n, 1n]);
    expect(ownedTrophies(await gd(), create(PlayerSchema, { itemInventory: [item(1, 0)] }))).toEqual([]);
  });

  test("the turn: still for 3 s, then 20° × sin(t)", () => {
    expect(trophyTurn(0)).toBe(0);
    expect(trophyTurn(2.99)).toBe(0);
    expect(trophyTurn(3)).toBeCloseTo(20 * Math.sin(3));
    expect(trophyTurn(Math.PI * 2.5)).toBeCloseTo(20);
  });

  test("the showcase: shown with any trophy, its title with the count, a named list item per trophy", async () => {
    const item0 = `${TROPHIES.content}/TrophyListItem`;
    const tree = view("ui_view_playerprofileview", build("PlayerProfileView", { [TROPHIES.title]: [label()], [TROPHIES.scroll]: [], [`${item0}/${TROPHY_ITEM.icon}`]: [raw()], [`${item0}/${TROPHY_ITEM.name}`]: [label()], [`${item0}/${TROPHY_ITEM.stand}`]: [] }));
    const g = await gd();
    const rows = applyTrophyBindings(tree, ownedTrophies(g, create(PlayerSchema, { itemInventory: [item(1, 1), item(2, 1)] })), loc);
    expect(tree.root.find(TROPHIES.showcase).active).toBe(true);
    expect(textOf(tree.root.find(TROPHIES.title))).toBe("TROPHIES (2)");
    expect(rows.map((r) => textOf(r.find(TROPHY_ITEM.name)))).toEqual(["BETA", "ALPHA"]);
    expect(tree.root.find(TROPHIES.content).children).toEqual(rows);
    applyTrophyBindings(tree, [], loc);
    expect(tree.root.find(TROPHIES.showcase).active).toBe(false);
  });

  test("the trophies a delta grants, in its order", async () => {
    const delta = create(InventoryDeltaSchema, { items: [item(13, 100), item(3, 1), item(1, 1)] });
    expect(grantedTrophies(await gd(), delta).map((t) => [t.id, t.model])).toEqual([
      [3n, "profile_3d_trophies/c"],
      [1n, "profile_3d_trophies/a"],
    ]);
    expect(grantedTrophies(await gd(), undefined)).toEqual([]);
  });
});

describe("trophy celebration", () => {
  const tree = () => {
    const t = view(
      "ui_view_profiletrophycelebrationview",
      build("ProfileTrophyCelebrationView", {
        "Overlay Canvas/Scrim": [other("Button")],
        "Overlay Canvas/Continue Button": [other("LabelButton")],
        [CELEBRATION.filmImage]: [raw()],
        [CELEBRATION.worldCanvas]: [],
      }),
    );
    t.root.find(CELEBRATION.scrim).active = false;
    return t;
  };

  test("the film's canvas draws first (under the popup's own), the 3D world's canvas is not drawn as 2D", () => {
    const t = tree();
    orderCelebrationCanvases(t);
    expect(t.root.children.map((c) => c.name)).toEqual(["Overlay Canvas_TrophyVfx", "Overlay Canvas", "vfx_PlayerTrophy"]);
    expect(t.root.find(CELEBRATION.worldCanvas).active).toBe(false);
  });

  test("CONTINUE closes it; the inactive scrim does not", () => {
    const t = tree();
    expect(celebrationCloses(t, [t.root.find(CELEBRATION.continue)])).toBe(true);
    expect(celebrationCloses(t, [t.root.find(CELEBRATION.scrim)])).toBe(false);
    expect(celebrationCloses(t, [t.root.find(CELEBRATION.filmImage)])).toBe(false);
  });
});
