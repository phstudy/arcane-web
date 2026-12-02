import { describe, expect, test } from "vitest";
import { FUSE, FuseView, fuseSettings, hasFuses, TurnTimer } from "../../src/screens/battle-fuse";
import { build, image, other, view } from "../support/ui-tree";

// The turn timer's fuses: when they show, whose, how far burnt.

const settings = { activateSecondsLeft: 60, delayShowS: 0.5, minFill: 0.01, fudgeS: 0.33 };

function turnView() {
  const root = build("BattleTurnOrderView", {
    [`${FUSE.player}/Fuse BG`]: [image()],
    [`${FUSE.player}/${FUSE.fuse}/Mask/Fuse Image`]: [],
    [`${FUSE.opponent}/Fuse BG`]: [image()],
    [`${FUSE.opponent}/${FUSE.fuse}/Mask/Fuse Image`]: [],
  });
  root.components.push(other("BattleTurnOrderViewMonoBehaviour", { numberRefs: { "_serializedFields.TurnFuseActivateSecondsLeft": 20, "_serializedFields.TurnFuseDelayShowDurationS": 0.5, "_serializedFields.TurnFuseMinFill": 0.05, "_serializedFields.TurnExpiredVisualFudgeFactorS": 0.25 } } as never));
  return view("ui_view_battleturnorderview", root);
}

describe("battle turn fuse", () => {
  test("settings from the view, the prefab's values when missing", () => {
    expect(fuseSettings(turnView())).toEqual({ activateSecondsLeft: 20, delayShowS: 0.5, minFill: 0.05, fudgeS: 0.25 });
    expect(fuseSettings(view("v", build("V", {})))).toEqual(settings);
    expect(hasFuses(turnView())).toBe(true);
    expect(hasFuses(view("v", build("V", {})))).toBe(false);
  });

  test("a turn shorter than the activation time burns over the whole turn, after a moment, never quite out", () => {
    const t = new TurnTimer(settings);
    t.start(30.33, true);
    expect(t.shown()).toBe(false); // the first moment
    t.advance(0.6);
    expect(t.shown()).toBe(true);
    expect(t.burnt()).toBeCloseTo(0.02);
    t.advance(14.4);
    expect(t.burnt()).toBeCloseTo(0.5);
    t.advance(30);
    expect(t.burnt()).toBeCloseTo(0.99);
  });

  test("a long turn: the fuse shows and burns only over its last seconds; a turn that does not expire shows none", () => {
    const t = new TurnTimer(settings);
    t.start(90.33, false);
    t.advance(20);
    expect(t.shown()).toBe(false);
    expect(t.burnt()).toBe(0);
    t.advance(10);
    expect(t.shown()).toBe(true);
    expect(t.burnt()).toBeCloseTo(0);
    t.advance(30);
    expect(t.burnt()).toBeCloseTo(0.5);
    t.start(0, true);
    t.advance(5);
    expect(t.shown()).toBe(false);
    t.start(10, true);
    t.stop();
    expect(t.shown()).toBe(false);
  });

  test("the player's fuse on its own turns, the opponent's on theirs, slid out by the share burnt", () => {
    const v = turnView();
    const fuses = new FuseView(v);
    const t = new TurnTimer(settings);
    t.start(10.33, true);
    t.advance(5);
    fuses.apply(t, () => 300);
    const r = v.root;
    expect([r.find(FUSE.player).active, r.find(FUSE.opponent).active]).toEqual([true, false]);
    expect(r.find(FUSE.player).find(FUSE.fuse).rect!.anchoredPosition.x).toBeCloseTo(-150);
    t.start(10.33, false);
    t.advance(1);
    fuses.apply(t, () => 300);
    expect([r.find(FUSE.player).active, r.find(FUSE.opponent).active]).toEqual([false, true]);
    expect(r.find(FUSE.opponent).find(FUSE.fuse).rect!.anchoredPosition.x).toBeCloseTo(-30);
  });
});
