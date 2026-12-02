import { describe, expect, it } from "vitest";
import { BattleMessageQueue, NO_UNIT, pointAtOf, seekerPlace, type BattleMessageDef, type BattleMessageHost } from "../../src/battle/battle-messages";
import { pauseScale, PAUSE_RAMP_S } from "../../src/motion/recipes";

const def = (id: number, over: Partial<BattleMessageDef> = {}): BattleMessageDef => ({ id: BigInt(id), type: "SIMPLE_MESSAGE", body: `B${id}`, view: "", pointAtId: "", tapAnywhere: false, pause: "NONE", ...over });

function setup(defs: BattleMessageDef[], opts: { auto?: boolean; fail?: Set<number> } = {}) {
  const log: string[] = [];
  const host: BattleMessageHost = {
    autoBattle: () => opts.auto ?? false,
    pause: (smooth) => log.push(smooth ? "pause smooth" : "pause"),
    resume: () => log.push("resume"),
    show: (d, unit) => {
      if (opts.fail?.has(Number(d.id))) return false;
      log.push(`show ${d.id}${unit === NO_UNIT ? "" : `@${unit}`}`);
      return true;
    },
    hide: () => log.push("hide"),
  };
  const q = new BattleMessageQueue(new Map(defs.map((d) => [d.id, d])), host);
  return { q, log };
}
const msg = (id: number, unit = NO_UNIT) => ({ contentId: BigInt(id), pointAtUnitId: unit });

describe("battle message queue", () => {
  it("shows one message at a time and the next on going on; none left, the battle runs again", () => {
    const { q, log } = setup([def(1, { pause: "INSTANT" }), def(2)]);
    q.receive(msg(1));
    q.receive(msg(2));
    expect(q.pending).toBe(1);
    q.next();
    q.next();
    expect(log).toEqual(["pause", "show 1", "hide", "resume", "show 2", "hide", "resume"]);
    expect(q.showing).toBeNull();
  });

  it("shows an update's messages once the views are drawn for it, and waits while the hand is about to show", () => {
    const { q, log } = setup([def(1), def(2)]);
    q.arrive([msg(1), msg(2)]);
    expect(log).toEqual([]);
    q.deliver(true); // a turn of the player's started: the hand's cards are not made yet
    expect(log).toEqual([]);
    q.deliver(false);
    expect(log).toEqual(["show 1"]);
    expect(q.pending).toBe(1);
    q.deliver(false); // delivered once
    q.next();
    expect(log).toEqual(["show 1", "hide", "resume", "show 2"]);
  });

  it("drops everything on auto battle", () => {
    const { q, log } = setup([def(1)], { auto: true });
    q.receive(msg(1));
    expect(log).toEqual([]);
    expect(q.showing).toBeNull();
  });

  it("skips a message whose pointer finds no target, and keeps the battle paused as the game does", () => {
    const { q, log } = setup([def(1), def(2, { type: "POINT_AT", pause: "SMOOTH", pointAtId: "*x" }), def(3)], { fail: new Set([2]) });
    q.receive(msg(1));
    q.receive(msg(2));
    q.receive(msg(3));
    q.next();
    expect(log).toEqual(["show 1", "hide", "resume", "pause smooth", "show 3"]);
  });

  it("goes on when the unit a pointer points at leaves", () => {
    const { q, log } = setup([def(1, { type: "POINT_AT" })]);
    q.receive(msg(1, 4));
    q.unitGone(3);
    expect(q.showing?.unit).toBe(4);
    q.unitGone(4);
    expect(q.showing).toBeNull();
    expect(log).toEqual(["show 1@4", "hide", "resume"]);
  });
});

describe("point-at ids", () => {
  it("adds the unit after a control's id, else points at the unit", () => {
    expect(pointAtOf({ view: "V", pointAtId: "*ability:0" }, NO_UNIT)).toEqual({ view: "V", id: "*ability:0" });
    expect(pointAtOf({ view: "V", pointAtId: "*health_bar" }, 3)).toEqual({ view: "V", id: "*health_bar:3" });
    expect(pointAtOf({ view: "V", pointAtId: "*effect_icon:31" }, 3)).toEqual({ view: "V", id: "*effect_icon:31:3" });
    expect(pointAtOf({ view: "", pointAtId: "" }, 5)).toEqual({ unit: 5 });
  });

  it("reads a seeker place", () => {
    expect(seekerPlace({ enabled: false })).toBeUndefined();
    expect(seekerPlace({ enabled: true, anchor: { x: "CENTER", y: "TOP" }, pivot: { x: "LEFT", y: "BOTTOM" }, positionOffset: { x: -189, y: 72 } })).toEqual({
      animation: "",
      view: "",
      pointAtId: "",
      anchor: { x: 0.5, y: 1 },
      pivot: { x: 0, y: 0 },
      offset: { x: -189, y: 72 },
    });
  });
});

describe("pause", () => {
  it("stops at once, or slows down to a stop over the ramp", () => {
    expect(pauseScale(false, 1, 0)).toBe(0);
    expect(pauseScale(true, 1, 0)).toBe(1);
    expect(pauseScale(true, 2, PAUSE_RAMP_S / 2)).toBeCloseTo(2 * 0.25);
    expect(pauseScale(true, 1, PAUSE_RAMP_S + 1)).toBe(0);
  });
});
