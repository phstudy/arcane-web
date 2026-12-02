import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { BattleLib_Bootstrap_PlayerSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyVsBindings, mutatorOf, VS, VS_SIDE, vsSettings, vsSide, vsTexts, VsTransition, type VsSettings } from "../../src/screens/battle-vs";
import type { RosterLook } from "../../src/screens/roster-bindings";
import { punchAt, punchPath } from "../../src/motion/ui";
import type { UiComponent, UiTree } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["PVP_BATTLE_HUD_NO_CLUB", "NO CLUB"],
    ["SQUAD_SELECT_SQUAD_POWER", "power: {0}"],
    ["KOTH_LOBBY_OPPONENT_RANK", "RANK: {0}"],
    ["RANK_GOLD", "GOLD"],
  ]),
);
const look: RosterLook = { gearTierColors: [[1, 1, 1, 1]], healthColor: () => [1, 1, 1, 1] };
const gd = () =>
  Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 50, icon: "icons/stone" }], pvpRank: [{ id: 1, minScore: 0, rankNameKey: "RANK_BRONZE", icon: "icons/bronze" }, { id: 2, minScore: 1000, rankNameKey: "RANK_GOLD", icon: "icons/gold" }] }) }, loc, ["inventoryItem", "pvpRank"]);

const group = (): UiComponent => other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never);
const nums = (n: Record<string, number>): UiComponent => other("Script", { numberRefs: n });

function vsView(): UiTree {
  const spec: Record<string, UiComponent[]> = {
    [VS.bg.slice(0)]: [group()],
    [VS.loadingRoot]: [],
    [VS.loading]: [],
    [VS.versus]: [raw()],
    [VS.coop]: [raw()],
  };
  for (const [side, from, to] of [
    [VS.local, 0, -30],
    [VS.remote, -50, 0],
  ] as const) {
    spec[side] = [nums({ "_spellCardRotation.from": from, "_spellCardRotation.to": to, "_tweenTime.CardTweenInOut": 0.1, "_tweenTime.NextCardWaiting": 0.2, "_tweenTime.SpellCardRotation": 0.3, "_tweenTime.PlayerAvatarTransInOut": 0.25, "_tweenTime.CardScalePunch": 0.5 })];
    for (const u of VS_SIDE.units) for (const p of ["Unit Icon", "BG", "Card Color", "Level Label Number", "Card Color/Color Level Label", "Rarity Widget", "Stone Container", "Stone Container/Stone Image", "Health Bar/Fill", "Dead Icon", "Ineligible Container", "No Longer Eligible Container", "-Leader Icon", "Selected", "Active Bonus"]) {
      const inactive = p.startsWith("-");
      spec[`${inactive ? "-" : ""}${side}/${u}/${inactive ? p.slice(1) : p}`] = p.includes("Label") ? [label()] : p.includes("Icon") || p.includes("Image") ? [raw()] : [image()];
    }
    for (const s of VS_SIDE.spells) for (const p of ["Spell Icon", "Level Label Number (1)", "Selected", "Active Bonus Container", "Ineligible Container", "No Longer Eligible Container", "Required Container"]) spec[`${side}/${s}/${p}`] = p.includes("Label") ? [label()] : [raw()];
    for (const b of VS_SIDE.backs) spec[`${side}/${b}`] = [raw()];
    for (const p of [VS_SIDE.avatar, VS_SIDE.frame, VS_SIDE.rankIcon]) spec[`${side}/${p}`] = [raw()];
    for (const p of [VS_SIDE.name, VS_SIDE.club, VS_SIDE.power, VS_SIDE.rankName, VS_SIDE.score, VS_SIDE.kothRank]) spec[`${side}/${p}`] = [label()];
    spec[`${side}/${VS_SIDE.start}`] = [];
    spec[`${side}/${VS_SIDE.end}`] = [];
  }
  const root = build("RemoteBattleStateTransitionView", spec);
  root.components.push(nums({ "_serializedFields.BackgroundFadeDurationS": 2, "_serializedFields.WaitBeforeShowingCards": 0.7 }));
  const t = view("ui_view_remotebattlestatetransitionview", root);
  for (const side of [VS.local, VS.remote]) {
    t.root.find(`${side}/${VS_SIDE.start}`).rect!.anchoredPosition = { x: -500, y: 0 };
    t.root.find(`${side}/${VS_SIDE.end}`).rect!.anchoredPosition = { x: 0, y: 0 };
  }
  return t;
}

const battlePlayer = (units: number, spells: number) =>
  create(BattleLib_Bootstrap_PlayerSchema, {
    squads: [
      {
        units: Array.from({ length: units }, (_, i) => ({ definitionId: BigInt(100 + i), level: 10 + i, rarity: 3, gearTier: 1, icon: `icons/u${i}`, powerRating: 100, unitSlotType: i === 1 ? 2 : 0, sorcererStoneId: i === 0 ? 50n : 0n })),
      },
    ],
    spells: Array.from({ length: spells }, (_, i) => ({ definitionId: BigInt(700 + i), powerRating: 10, ability: { icon: `icons/s${i}`, level: 4 } })),
  });

describe("the VS view's sides", () => {
  test("a side: every squad unit, the leader by its slot, spells, power, the arena league, the stone icon", async () => {
    const side = vsSide(create(PlayerSchema, { username: "ME", clubName: "", pvpScore: { currentSeasonScore: 1200n } }), battlePlayer(3, 2), await gd(), loc, 7n);
    expect(side.name).toBe("ME");
    expect(side.club).toBe("NO CLUB");
    expect(side.units.map((u) => u.leader)).toEqual([false, true, false]);
    expect(side.units[0]!.stone).toBe("icons/stone");
    expect(side.power).toBe(320n);
    expect(side.rank).toEqual({ nameKey: "RANK_GOLD", icon: "icons/gold" });
    expect(side.kothRank).toBe(7n);
    expect(side.spells).toEqual([
      { icon: "icons/s0", level: 4 },
      { icon: "icons/s1", level: 4 },
    ]);
  });

  test("the summoner showdown: a card is marked with the first bonus naming its unit (its icon, or the plain mark)", async () => {
    const lta = { mutators: [{ icon: "icons/fire", descKey: "", units: [101n, 102n] }, { icon: "", descKey: "", units: [100n] }, { icon: "icons/ice", descKey: "", units: [102n] }] } as never;
    expect(mutatorOf(lta, 102n)).toBe("icons/fire");
    expect(mutatorOf(lta, 100n)).toBe("");
    expect(mutatorOf(lta, 999n)).toBeNull();
    const side = vsSide(create(PlayerSchema, { username: "ME" }), battlePlayer(4, 0), await gd(), loc, 0n, lta);
    expect(side.units.map((u) => u.mutator)).toEqual(["", "icons/fire", "icons/fire", null]);
    expect(vsSide(create(PlayerSchema, { username: "ME" }), battlePlayer(1, 0), await gd(), loc).units[0]!.mutator).toBeUndefined();
  });

  test("the arena: card backs, league and score; the tournament: spell faces and ranks; club wars: neither", async () => {
    const g = await gd();
    const me = vsSide(create(PlayerSchema, { username: "ME", clubName: "C", pvpScore: { currentSeasonScore: 1200n } }), battlePlayer(3, 1), g, loc, 4n);
    const them = vsSide(create(PlayerSchema, { username: "THEM", clubName: "D" }), battlePlayer(5, 2), g, loc, 9n);
    const v = vsView();
    applyVsBindings(v, "pvp", me, them, loc, look, new Map());
    let t = vsTexts(v);
    expect(t.sides.map((s) => [s.name, s.club, s.spells, s.pvpStats, s.kothStats])).toEqual([
      ["ME", "C", 1, true, false],
      ["THEM", "D", 2, true, false],
    ]);
    expect(t.sides[0]!.rank).toBe("GOLD");
    // the cards wait hidden until they fly in
    expect(t.sides[0]!.cards).toBe(0);
    expect(v.root.find(`${VS.local}/${VS_SIDE.cardBacks}`).active).toBe(true);
    expect(v.root.find(`${VS.local}/${VS_SIDE.cardFronts}`).active).toBe(false);
    expect(v.root.find(`${VS.local}/${VS_SIDE.units[1]}/Leader Icon`).active).toBe(true);
    expect(v.root.find(`${VS.local}/${VS_SIDE.units[0]}/Dead Icon`).active).toBe(false);

    applyVsBindings(v, "koth", me, them, loc, look, new Map());
    t = vsTexts(v);
    expect(v.root.find(`${VS.local}/${VS_SIDE.cardFronts}`).active).toBe(true);
    expect(v.root.find(`${VS.remote}/${VS_SIDE.spells[1]}`).active).toBe(true);
    expect(v.root.find(`${VS.local}/${VS_SIDE.spells[1]}`).active).toBe(false);
    expect(t.sides.map((s) => [s.kothStats, s.pvpStats, s.kothRank])).toEqual([
      [true, false, "RANK: 4"],
      [true, false, "RANK: 9"],
    ]);

    applyVsBindings(v, "clubWar", me, null, loc, look, new Map());
    t = vsTexts(v);
    expect(t.sides).toHaveLength(1);
    expect(t.sides[0]!.pvpStats || t.sides[0]!.kothStats).toBe(false);
  });
});

describe("the VS view's timed sequences", () => {
  const ready = async (units = 3) => {
    const g = await gd();
    const v = vsView();
    const side = vsSide(create(PlayerSchema, { username: "A" }), battlePlayer(units, 2), g, loc);
    applyVsBindings(v, "koth", side, side, loc, look, new Map());
    const s = vsSettings(v);
    return { v, s, vs: new VsTransition(v, s, { local: units, remote: units }) };
  };
  const card = (v: UiTree, i: number) => v.root.find(`${VS.local}/${VS_SIDE.units[i]}`);

  test("the prefab's timings", async () => {
    const { s } = await ready();
    expect(s).toEqual<VsSettings>({ waitBeforeCards: 0.7, backgroundFade: 2, cardMove: 0.1, nextCard: 0.2, spellTurn: 0.3, avatarMove: 0.25, punch: 0.5, spellAngles: { local: { from: 0, to: -30 }, remote: { from: -50, to: 0 } } });
  });

  test("the cards fly in one after another after the wait, punch, and the spells turn in after the last", async () => {
    const { v, vs } = await ready();
    const step = (dt: number) => {
      vs.advance(dt);
      vs.apply();
    };
    expect(card(v, 0).active).toBe(false);
    step(0.75); // 0.05 s into the first card's move
    expect(card(v, 0).active).toBe(true);
    expect(card(v, 1).active).toBe(false);
    const x = card(v, 0).rect!.anchoredPosition.x;
    expect(x).toBeGreaterThan(-500);
    expect(x).toBeLessThan(0);
    step(0.1); // landed, punching
    expect(card(v, 0).rect!.anchoredPosition.x).toBe(0);
    expect(card(v, 0).scale.x).not.toBe(1);
    // the spells: after the last card's move and punch (0.7 + 2·0.2 + 0.1 + 0.5 = 1.7)
    const spells = v.root.find(`${VS.local}/${VS_SIDE.cardFronts}`);
    step(0.8); // 1.65
    expect(spells.active).toBe(false);
    step(0.2); // 1.85: half way through the turn
    expect(spells.active).toBe(true);
    expect(spells.rotZ).toBeLessThan(0);
    expect(spells.rotZ).toBeGreaterThan(-30);
    step(1);
    expect(spells.rotZ).toBe(-30);
    expect(card(v, 2).scale.x).toBe(1);
    // the avatar slid in from the start marker
    expect(v.root.find(`${VS.local}/${VS_SIDE.avatarObject}`).rect!.anchoredPosition.x).toBe(0);
  });

  test("the loading line shows 0.5 s after the wipe goes", async () => {
    const { vs } = await ready();
    vs.advance(3);
    vs.apply();
    expect(vs.loadingShown).toBe(false);
    vs.wipeGone();
    vs.advance(0.4);
    vs.apply();
    expect(vs.loadingShown).toBe(false);
    vs.advance(0.1);
    vs.apply();
    expect(vs.loadingShown).toBe(true);
  });

  test("the battle starts: 1 s later the spells turn away and the cards fly out, 1.2 s after that the background fades over 2 s", async () => {
    const { v, vs } = await ready();
    vs.wipeGone();
    vs.advance(5);
    vs.battleStarts();
    vs.apply();
    expect(vs.phase).toBe("leaving");
    expect(vs.covers).toBe(true);
    vs.advance(1.1);
    vs.apply();
    const spells = v.root.find(`${VS.local}/${VS_SIDE.cardFronts}`);
    expect(spells.active).toBe(true);
    expect(spells.rotZ).toBeGreaterThan(-30);
    expect(card(v, 0).rect!.anchoredPosition.x).toBe(0); // waits for the spells
    vs.advance(0.25); // 0.35 into flying out: the first card moves
    vs.apply();
    expect(spells.active).toBe(false);
    expect(card(v, 0).rect!.anchoredPosition.x).toBeLessThan(0);
    expect(card(v, 1).rect!.anchoredPosition.x).toBe(0);
    vs.advance(0.85); // 2.2 s after the start: the fade begins
    vs.apply();
    expect(card(v, 2).rect!.anchoredPosition.x).toBe(-500);
    expect(vs.covers).toBe(false);
    expect(vs.loadingShown).toBe(false);
    const bg = v.root.find(VS.bg).component("CanvasGroup")!;
    vs.advance(1);
    vs.apply();
    expect(bg.alpha).toBeGreaterThan(0);
    expect(bg.alpha).toBeLessThan(1);
    vs.advance(1);
    vs.apply();
    expect(bg.alpha).toBe(0);
    expect(vs.phase).toBe("gone");
  });
});

test("the scale punch swings back and forth with a shrinking size and rests", () => {
  const p = punchPath([0.1, 0.1, 0.1], 0.5, 10, 1);
  expect(p.legs).toHaveLength(5);
  expect(p.legs.reduce((a, b) => a + b, 0)).toBeCloseTo(0.5);
  expect(p.to.map((x) => Number(x[0]!.toFixed(3)))).toEqual([0.1, -0.08, 0.06, -0.04, 0]);
  expect(punchAt(p, p.legs[0]!)).toBeCloseTo(0.1, 9);
  expect(punchAt(p, 0.5)).toBe(0);
});
