import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { ExpFloorProgressSchema, ExpRoomTypes, ExpRoomVisibility } from "../../src/gen/serverproto_pb";
import { applyRoomInfo, ROOM_INFO, ROOM_INFO_VIEW, roomInfoSections, roomInfoTexts, roomKinds, sectionAt } from "../../src/screens/expedition-room-info";
import { COLLAPSABLE_WIDGET } from "../../src/ui/custom-layouts";
import { build, image, label, other, view } from "../support/ui-tree";

// The expedition board's room info popup.

const { BATTLE, DEPLOY, BOSS } = ExpRoomTypes;
const { LOCKED, COMPLETED, UNLOCKED } = ExpRoomVisibility;
const loc = new Loc(
  new Map([
    ["EXPEDITION_BATTLE_ROOMS_INFO_HEADER", "BATTLE ROOMS {0}"],
    ["EXPEDITION_DEPLOY_ROOMS_INFO_HEADER", "DEPLOY ROOMS {0}"],
    ["EXPEDITION_BOSS_ROOMS_INFO_HEADER", "BOSS ROOMS {0}"],
    ["EXPEDITION_ROOM_COMPLETION_TALLY", "{0}/{1} COMPLETED"],
    ["EXPEDITION_ROOM_REQUIREMENT_COMPLETION_TALLY", "({0}/{1})"],
    ["EXPEDITION_NO_REQUIREMENT_ROOMS", "NO RESTRICTIONS"],
    ["HEROES_ONLY", "HEROES ONLY"],
  ]),
);
const gd = () => Gamedata.load({ tables: async () => ({ battleRestriction: [{ id: 9, descriptionKey: "HEROES_ONLY" }] }) }, loc, ["battleRestriction"]);
const progress = create(ExpFloorProgressSchema, {
  floor: 0,
  rooms: [
    { roomType: DEPLOY, requirement: 0n, visibility: COMPLETED },
    { roomType: BATTLE, requirement: 0n, visibility: COMPLETED },
    { roomType: BATTLE, requirement: 9n, visibility: UNLOCKED },
    { roomType: BATTLE, requirement: 0n, visibility: LOCKED },
    { roomType: BOSS, requirement: 0n, visibility: LOCKED },
  ],
});

describe("room info", () => {
  test("kinds in the order the progress names them, requirements in theirs, completed rooms counted", async () => {
    const kinds = roomKinds(progress);
    expect(kinds.map((k) => k.type)).toEqual([DEPLOY, BATTLE, BOSS]);
    expect(kinds[1]!.requirements).toEqual([
      { requirement: 0n, tally: { total: 2, completed: 1 } },
      { requirement: 9n, tally: { total: 1, completed: 0 } },
    ]);
    const sections = roomInfoSections(kinds, await gd(), loc);
    expect(sections[1]).toEqual({ type: BATTLE, title: "BATTLE ROOMS 1/3 COMPLETED", lines: ["NO RESTRICTIONS (1/2)", "HEROES ONLY (0/1)"] });
    expect(sections[0]!.title).toBe("DEPLOY ROOMS 1/1 COMPLETED");
  });

  test("bound: a section per kind, open when left open; a title bar tap finds its section", async () => {
    const W = `${ROOM_INFO.widget}`;
    const tree = view(
      ROOM_INFO_VIEW,
      build("ExpeditionFloorRoomInfoView", {
        [ROOM_INFO.scrim]: [image()],
        [W]: [other(COLLAPSABLE_WIDGET)],
        [`${W}/Title Bar`]: [image()],
        [`${W}/Title Bar/Item Title`]: [label()],
        [`${W}/Title Bar/Arrow`]: [image()],
        [`${W}/Content/Collapse Offset/Text`]: [label()],
        [`${W}/Content/Collapse Offset/Item Highlight`]: [other("CollapsableRichElement")],
      }),
    );
    const sections = roomInfoSections(roomKinds(progress), await gd(), loc);
    applyRoomInfo(tree, sections, new Set([BATTLE]));
    const texts = roomInfoTexts(tree);
    expect(texts.map((t) => [t.title, t.shown])).toEqual([
      ["DEPLOY ROOMS 1/1 COMPLETED", false],
      ["BATTLE ROOMS 1/3 COMPLETED", true],
      ["BOSS ROOMS 0/1 COMPLETED", false],
    ]);
    expect(texts[1]!.lines).toEqual(["NO RESTRICTIONS (1/2)", "HEROES ONLY (0/1)"]);
    const second = tree.root.find(ROOM_INFO.content).children[1]!;
    expect(sectionAt(tree, [second.find("Title Bar")])).toBe(1);
  });
});
