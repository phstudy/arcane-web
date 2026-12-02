// The pack opening's order and taps (screens/pack-flow.ts), on a fake clock: groups of cards fanned out along the arc
// with their waits, taps revealing them, CONTINUE dealing the next group, SKIP ALL and the summary, the units list and
// the Sorcery Surge lines first, the helping hand after a while without a tap, the exit before leaving.
import { describe, expect, test } from "vitest";
import { LINE_FADE, LINE_STEP, PAGE_DELAY, PackFlow, type PackFlowConfig, type PackFlowPorts, type Playing } from "../../src/screens/pack-flow";

class Fake implements Playing {
  t = 0;
  constructor(
    readonly duration: number,
    readonly hold = 0,
    readonly exit = 0,
  ) {}
  get exiting() {
    return this.t >= this.hold + this.duration;
  }
  get done() {
    return this.t >= this.hold + this.duration + this.exit;
  }
}

function setup(over: Partial<PackFlowConfig> = {}) {
  const log: string[] = [];
  const playing: Fake[] = [];
  const play = (f: Fake) => (playing.push(f), f);
  const ports: PackFlowPorts = {
    showCard: (slot, item, rotation) => log.push(`card ${slot} item ${item} rot ${rotation.toFixed(1)}`),
    hideCard: (slot) => log.push(`hide ${slot}`),
    playCard: (slot, which, hold) => (log.push(`${which} ${slot} hold ${hold.toFixed(2)}`), play(new Fake(which === "intro" ? 2 : 1, hold, which === "reveal" ? 0.5 : 0))),
    playView: (which) => (log.push(`view ${which}`), play(new Fake(1))),
    revealed: (slot) => log.push(`revealed ${slot}`),
    showSummary: (skip) => log.push(`summary ${skip}`),
    showUnitsUpgraded: () => log.push("units"),
    finish: () => log.push("finish"),
  };
  const flow = new PackFlow({ maxCards: 5, maxCardRotation: 20, helpingHandDelay: 3, introDelay: 0.1, initialState: 0, items: 7, unitsUpgraded: 0, hyperdriveLines: 0, ...over }, ports);
  const tick = (dt: number) => {
    for (const p of playing) p.t += dt;
    flow.update(dt);
  };
  return { flow, log, tick };
}

describe("pack opening flow", () => {
  test("a group of cards fans out along the arc, each waiting its place in the deal", () => {
    const { flow, log } = setup();
    flow.start();
    expect(log.filter((l) => l.startsWith("card"))).toEqual(["card 0 item 0 rot -20.0", "card 1 item 1 rot -10.0", "card 2 item 2 rot 0.0", "card 3 item 3 rot 10.0", "card 4 item 4 rot 20.0"]);
    expect(log.filter((l) => l.startsWith("intro"))).toEqual(["intro 0 hold 0.00", "intro 1 hold 0.10", "intro 2 hold 0.20", "intro 3 hold 0.30", "intro 4 hold 0.40"]);
    expect(log).toContain("view handsIntro");
    expect(log).toContain("view nextGroup");
    expect(flow.ui.groupLabel).toEqual({ revealed: 0, total: 7 });
  });

  test("a smaller group is centred; one card stands in the middle without waiting", () => {
    const { flow, log } = setup({ items: 1 });
    flow.start();
    expect(flow.slots).toBe(1);
    expect(log).toContain("card 0 item 0 rot 0.0");
    expect(log).toContain("intro 0 hold 0.00");
    expect(flow.ui.groupLabel).toBeNull();
  });

  test("a card is tapped once its intro ended; its reveal's end shows its front; all shown: CONTINUE deals the rest", () => {
    const { flow, log, tick } = setup();
    flow.start();
    flow.tapCard(4);
    expect(log.some((l) => l.startsWith("reveal"))).toBe(false); // still in its intro
    tick(2.5);
    for (let i = 0; i < 5; i++) flow.tapCard(i);
    expect(flow.ui.groupLabel).toEqual({ revealed: 5, total: 7 });
    tick(1);
    expect(log.filter((l) => l.startsWith("revealed"))).toHaveLength(5);
    expect(flow.ui.continue).toBe(true);
    expect(flow.ui.fastForward).toBe(true); // more to deal
    flow.tapContinue();
    expect(log).toEqual(expect.arrayContaining(["card 0 item 5 rot -5.0", "intro 0 hold 0.15", "card 1 item 6 rot 5.0", "intro 1 hold 0.25", "hide 2", "hide 4"]));
    expect(flow.itemOf(0)).toBe(5);
    expect(flow.itemOf(1)).toBe(6);
    expect(flow.itemOf(2)).toBeNull();
    tick(3);
    flow.tapCard(0);
    flow.tapCard(1);
    tick(1);
    // the last group shown: CONTINUE shows the summary, then leaves after the exit sequence
    flow.tapContinue();
    expect(log).toContain("summary false");
    expect(flow.ui.summary).toBe(true);
    flow.tapContinue();
    expect(log).toContain("view exit");
    expect(log).not.toContain("finish");
    tick(1);
    expect(log.at(-1)).toBe("finish");
  });

  test("cards that reveal by themselves; SKIP ALL waits for the hands' intro, then shows the summary", () => {
    const { flow, log, tick } = setup({ initialState: 1 });
    flow.start();
    flow.tapFastForward();
    expect(flow.ui.summary).toBe(false);
    tick(2.5);
    expect(log.filter((l) => l.startsWith("reveal"))).toHaveLength(5);
    flow.tapFastForward();
    expect(flow.ui.summary).toBe(true);
    expect(log.filter((l) => l.startsWith("hide"))).toHaveLength(5);
  });

  test("the helping hand points at the unrevealed cards after a while without a tap", () => {
    const { flow, tick } = setup();
    flow.start();
    tick(2.9);
    expect(flow.ui.helpingHand.some(Boolean)).toBe(false);
    tick(0.2);
    expect(flow.ui.helpingHand).toEqual([true, true, true, true, true]);
    flow.tapCard(2);
    expect(flow.ui.helpingHand[2]).toBe(false);
  });

  test("upgraded units first, then the Sorcery Surge lines fading in one after another, then the cards", () => {
    const { flow, log, tick } = setup({ unitsUpgraded: 2, hyperdriveLines: 2 });
    flow.start();
    expect(flow.ui.fastForward).toBe(false);
    tick(PAGE_DELAY);
    expect(log).toContain("units");
    expect(flow.ui.units && flow.ui.continue).toBe(true);
    flow.tapContinue();
    expect(flow.ui.hyperdrive).toBe(true);
    expect(flow.ui.continue).toBe(false);
    tick(PAGE_DELAY);
    tick(LINE_FADE / 2);
    expect(flow.ui.lineAlpha[0]).toBeCloseTo(0.5);
    expect(flow.ui.lineAlpha[1]).toBe(0); // its turn comes LINE_STEP after the first's
    tick(LINE_STEP * 2);
    expect(flow.ui.continue).toBe(true);
    flow.tapContinue();
    expect(flow.ui.hyperdrive).toBe(false);
    expect(log.filter((l) => l.startsWith("card"))).toHaveLength(5);
  });

  test("a pack asked to open on its summary, or with nothing to deal, shows the summary at once", () => {
    const a = setup({ initialState: 2 });
    a.flow.start();
    expect(a.log).toContain("summary true");
    const b = setup({ items: 0 });
    b.flow.start();
    expect(b.log).toContain("summary true");
  });
});
