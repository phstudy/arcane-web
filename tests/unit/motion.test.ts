import { describe, expect, test } from "vitest";
import { curveEase, Ease, evaluate } from "../../src/motion/ease";
import { LoopType, Motion, tween, type Channel } from "../../src/motion/tween";
import { punch } from "../../src/motion/ui";
import { isPosed, motion, motionClock, onPose, poseMotion, releaseMotion, tickMotion } from "../../src/motion/clock";

// a target with one number, and one with two
const box = (v = 0) => ({ v });
const V: Channel<{ v: number }> = { size: 1, get: (t, o) => void (o[0] = t.v), set: (t, x) => void (t.v = x[0]!) };
const P: Channel<{ x: number; y: number }> = {
  size: 2,
  get: (t, o) => {
    o[0] = t.x;
    o[1] = t.y;
  },
  set: (t, v) => {
    t.x = v[0]!;
    t.y = v[1]!;
  },
};

/** lets `seconds` pass in frames of `step` */
function run(m: Motion, seconds: number, step = 1 / 60): void {
  const n = Math.round(seconds / step);
  for (let i = 0; i < n; i++) m.update(step);
}

describe("eases", () => {
  test("every ease starts at 0 and ends at 1", () => {
    for (let e = 1; e <= 31; e++) {
      expect(evaluate(e, 0, 2), `ease ${e} at 0`).toBeCloseTo(0, 6);
      expect(evaluate(e, 2, 2), `ease ${e} at the end`).toBeCloseTo(1, 6);
    }
  });

  test("values of the standard curves (Penner's equations)", () => {
    expect(evaluate(Ease.Linear, 0.25, 1)).toBe(0.25);
    expect(evaluate(Ease.OutQuad, 0.5, 1)).toBe(0.75);
    expect(evaluate(Ease.InOutSine, 0.25, 1)).toBeCloseTo(0.1464466, 6);
    expect(evaluate(Ease.OutBack, 0.5, 1)).toBeCloseTo(1.0876975, 6);
    expect(evaluate(Ease.InOutCubic, 0.75, 1)).toBeCloseTo(0.9375, 9);
    expect(evaluate(Ease.OutBounce, 0.5, 1)).toBeCloseTo(0.765625, 9);
    expect(evaluate(Ease.InBounce, 0.5, 1)).toBeCloseTo(0.234375, 9);
    // amplitude below 1: amplitude 1, shifted a quarter period
    expect(evaluate(Ease.OutElastic, 0.1, 1, 0.5)).toBeCloseTo(1 + 2 ** -1 * Math.sin(((0.1 - 0.075) * 2 * Math.PI) / 0.3), 9);
    // the period scales with the duration: the same shape over 2 s
    expect(evaluate(Ease.InOutElastic, 0.6, 2)).toBeCloseTo(evaluate(Ease.InOutElastic, 0.3, 1), 9);
  });

  test("unset and unknown eases are the default (out quad); zero is at its end", () => {
    expect(evaluate(Ease.Unset, 0.5, 1)).toBe(0.75);
    expect(evaluate(99, 0.5, 1)).toBe(0.75);
    expect(evaluate(Ease.Zero, 0, 0)).toBe(1);
  });

  test("flash: back and forth steps", () => {
    // 2 flashes over 1 s: up over the first half, back down over the second
    expect(evaluate(Ease.Flash, 0.25, 1, 2, 0)).toBeCloseTo(0.5, 9);
    expect(evaluate(Ease.Flash, 0.75, 1, 2, 0)).toBeCloseTo(0.5, 9);
    expect(evaluate(Ease.Flash, 0.5, 1, 2, 0)).toBeCloseTo(1, 9);
  });

  test("a keyed curve, stretched over the duration", () => {
    // linear 0 → 2 over the curve's 0.5 s
    const c = new Float32Array([0, 0, 4, 4, 0.5, 2, 4, 4]);
    expect(evaluate(Ease.Custom, 1.5, 3, undefined, undefined, curveEase(c))).toBeCloseTo(1, 5);
  });
});

describe("tweens", () => {
  test("a tween reads its start when it starts, after its delay, and ends at its end", () => {
    const m = new Motion();
    const t = box(1);
    m.to(t, V, [3], 1, "scaled").setEase(Ease.Linear).setDelay(0.5);
    run(m, 0.25);
    t.v = 2; // moved before the tween starts: it starts from here
    run(m, 0.25 + 0.5);
    expect(t.v).toBeCloseTo(2.5, 5);
    run(m, 1);
    expect(t.v).toBe(3);
    expect(m.busy).toBe(false);
  });

  test("relative: the end is an offset; from: jumps to the given value at once and plays back", () => {
    const m = new Motion();
    const a = box(10);
    m.to(a, V, [-360], 1, "scaled").setRelative().setEase(Ease.Linear);
    run(m, 0.5);
    expect(a.v).toBeCloseTo(-170, 5);
    const b = box(1);
    m.to(b, V, [0], 2, "scaled").from().setEase(Ease.Linear);
    expect(b.v).toBe(0);
    run(m, 1);
    expect(b.v).toBeCloseTo(0.5, 5);
  });

  test("loops: restart, yoyo (the ease runs backwards) and incremental; the delay is before the first loop only", () => {
    const m = new Motion();
    const r = box(0);
    const y = box(0);
    const inc = box(0);
    m.to(r, V, [1], 1, "scaled").setEase(Ease.InQuad).setLoops(-1, LoopType.Restart).setDelay(1);
    m.to(y, V, [1], 1, "scaled").setEase(Ease.InQuad).setLoops(-1, LoopType.Yoyo);
    m.to(inc, V, [1], 1, "scaled").setEase(Ease.Linear).setLoops(3, LoopType.Incremental);
    run(m, 1.5, 0.25);
    expect(r.v).toBeCloseTo(0.25, 9);
    expect(y.v).toBeCloseTo(0.25, 9); // on the way back the ease runs from the end: InQuad at 1 - 0.5
    expect(inc.v).toBeCloseTo(1.5, 9);
    run(m, 1, 0.25);
    expect(r.v).toBeCloseTo(0.25, 9); // the next loop: no second delay
    expect(y.v).toBeCloseTo(0.25, 9); // forward again, 0.5 into the loop
    run(m, 10, 0.25);
    expect(inc.v).toBe(3);
  });

  test("complete callbacks, auto-kill, kill by target and id", () => {
    const m = new Motion();
    const a = box();
    let done = 0;
    m.to(a, V, [1], 0.5, "scaled").onCompleted(() => done++);
    const keep = m.to(box(), V, [1], 0.5, "scaled").setAutoKill(false).setId("k");
    run(m, 1);
    expect(done).toBe(1);
    expect(m.of(a)).toEqual([]);
    expect(m.of("k")).toEqual([keep]);
    m.kill("k");
    expect(m.of("k")).toEqual([]);
  });

  test("a big frame passes several loops at once and lands where small frames would", () => {
    const m1 = new Motion();
    const m2 = new Motion();
    const a = box();
    const b = box();
    m1.to(a, V, [1], 0.3, "scaled").setLoops(-1, LoopType.Yoyo).setEase(Ease.OutCubic);
    m2.to(b, V, [1], 0.3, "scaled").setLoops(-1, LoopType.Yoyo).setEase(Ease.OutCubic);
    m1.update(1.0);
    run(m2, 1.0, 0.1);
    expect(a.v).toBeCloseTo(b.v, 9);
  });
});

describe("punch", () => {
  test("swings past the start and settles back on it, as the engine's punch path", () => {
    const m = new Motion();
    const s = { x: 1, y: 1 };
    const t = m.add(punch(s, P, [0.15, 0.15], 0.15, 20, 1), "scaled");
    // 20 × 0.15 = 3 legs: out to the full punch, back past the start, rest
    m.update(0.025);
    expect(s.x).toBeGreaterThan(1);
    run(m, 0.2, 0.01);
    expect(s).toEqual({ x: 1, y: 1 });
    expect(t.killed).toBe(true);
  });

  test("the first leg reaches the punch at the end of its share of the time", () => {
    const m = new Motion();
    const s = { x: 0, y: 0 };
    m.add(punch(s, P, [10, 0], 1, 2, 0.5), "scaled");
    // 2 legs: 1/3 s out to 10, 2/3 s back to 0
    m.update(1 / 3);
    expect(s.x).toBeCloseTo(10, 6);
    m.update(1 / 3);
    expect(s.x).toBeCloseTo(10 - 10 * 0.75, 6);
  });
});

describe("sequences", () => {
  test("append, join, insert and intervals place tweens on one timeline", () => {
    const m = new Motion();
    const a = box();
    const b = box();
    const c = box();
    const s = m.sequence("scaled");
    s.append(tween(a, V, [1], 1).setEase(Ease.Linear))
      .join(tween(b, V, [1], 0.5).setEase(Ease.Linear))
      .appendInterval(0.5)
      .append(tween(c, V, [1], 1).setEase(Ease.Linear).setDelay(0.5));
    expect(s.duration).toBe(3);
    run(m, 0.25, 0.25);
    expect([a.v, b.v, c.v]).toEqual([0.25, 0.5, 0]);
    run(m, 2.25, 0.25);
    expect(a.v).toBe(1);
    expect(b.v).toBe(1);
    expect(c.v).toBeCloseTo(0.5, 9);
    run(m, 1, 0.25);
    expect(c.v).toBe(1);
    expect(s.killed).toBe(true);
  });

  test("callbacks fire once as the timeline passes them; a looping sequence restarts its tweens", () => {
    const m = new Motion();
    const a = box();
    let calls = 0;
    const s = m.sequence("scaled");
    s.append(tween(a, V, [1], 1).setEase(Ease.Linear)).insertCallback(0.5, () => calls++).setLoops(2, LoopType.Restart);
    run(m, 0.6, 0.3);
    expect(calls).toBe(1);
    run(m, 0.6, 0.3);
    expect(calls).toBe(1);
    expect(a.v).toBeCloseTo(0.2, 9);
    run(m, 0.9, 0.3);
    expect(calls).toBe(2);
    expect(a.v).toBe(1);
  });

  test("played backwards a sequence goes back to its start and stops there; forward again it plays to its end", () => {
    const m = new Motion();
    const a = box(10);
    // the battle views' opening: put off by 300 at once, then back over 1 s
    const s = m.sequence("scaled").setAutoKill(false).pause();
    s.insert(0, tween(a, V, [-290], 0)).insert(0, tween(a, V, [10], 1).setEase(Ease.Linear));
    // never played: going backwards does nothing (it stands at its start)
    s.playBackwards();
    run(m, 0.5, 0.25);
    expect(a.v).toBe(10);
    s.playForward();
    run(m, 0.5, 0.25);
    expect(a.v).toBeCloseTo(-140, 9);
    run(m, 1, 0.25);
    expect(a.v).toBe(10);
    expect(s.isComplete).toBe(true);
    s.playBackwards();
    run(m, 0.25, 0.25);
    expect(a.v).toBeCloseTo(-65, 9);
    run(m, 2, 0.25);
    expect(a.v).toBe(-290);
    expect(s.isPlaying).toBe(false);
    expect(s.killed).toBe(false);
    // forward from its start: the opening again
    s.playForward();
    run(m, 0.25, 0.25);
    expect(a.v).toBeCloseTo(-215, 9);
    // turned back halfway: back from where it is
    s.playBackwards();
    run(m, 0.125, 0.125);
    expect(a.v).toBeCloseTo(-252.5, 9);
  });

  test("a tween posed while it plays backwards stands where it is that long after it turned back", () => {
    const m = new Motion();
    const a = box();
    const t = m.add(tween(a, V, [1], 1).setEase(Ease.Linear).setAutoKill(false), "scaled");
    run(m, 1, 0.25);
    t.playBackwards();
    m.pose(0.25);
    expect(a.v).toBeCloseTo(0.75, 9);
    m.pose(5);
    expect(a.v).toBe(0);
  });

  test("a yoyo sequence plays its tweens backwards on the way back", () => {
    const m = new Motion();
    const a = box();
    const s = m.sequence("scaled");
    s.append(tween(a, V, [1], 1).setEase(Ease.Linear)).setLoops(2, LoopType.Yoyo);
    run(m, 1.25, 0.25);
    expect(a.v).toBeCloseTo(0.75, 9);
    run(m, 1, 0.25);
    expect(a.v).toBe(0);
  });
});

describe("posed for a screenshot", () => {
  test("every playing tween is put where it is the given seconds after it started, whenever it started", () => {
    const poseAfter = (runFirst: number) => {
      const m = new Motion();
      const spin = box(0);
      const pulse = box(1);
      const late = box(0);
      const done = box(0);
      run(m, runFirst); // tweens made at different moments of the screen's life
      m.to(spin, V, [-360], 2, "scaled").setRelative().setEase(Ease.Linear).setLoops(-1);
      m.to(pulse, V, [1.2], 1, "scaled").setEase(Ease.Linear).setLoops(-1, LoopType.Yoyo);
      m.to(late, V, [1], 1, "scaled").setEase(Ease.Linear).setDelay(5);
      m.to(done, V, [1], 0.5, "scaled").setEase(Ease.Linear);
      run(m, runFirst * 0.7 + 0.3);
      m.pose(2.5);
      return [spin.v, pulse.v, late.v, done.v];
    };
    const a = poseAfter(0.4);
    expect(poseAfter(1.9)).toEqual(a);
    expect(a[0]).toBeCloseTo(-90, 5); // 2.5 s of 2 s loops: a quarter turn into the second
    expect(a[1]).toBeCloseTo(1.1, 5); // half way back on the second (yoyo) loop
    expect(a[2]).toBe(0); // still in its 5 s delay
    expect(a[3]).toBe(1); // done
  });
});

describe("the app clock", () => {
  test("slow frames move the tweens by their length, a longer gap by a third of a second (the engine's longest step)", () => {
    const saved = motionClock.now;
    let now = 100;
    motionClock.now = () => now;
    try {
      const b = box(0);
      const t = motion.to(b, V, [1], 1, "scaled").setEase(Ease.Linear);
      tickMotion();
      for (let i = 0; i < 2; i++) {
        now += 0.25;
        tickMotion();
      }
      expect(b.v).toBeCloseTo(0.5, 6);
      now += 5; // a frame that took long, or nothing drew for a while
      tickMotion();
      expect(b.v).toBeCloseTo(0.5 + 1 / 3, 6);
      t.kill();
    } finally {
      motionClock.now = saved;
    }
  });
});

describe("things that move by themselves are posed through the clock", () => {
  test("a poser is told the seconds, the clock reads posed until released, and a stopped poser hears nothing", () => {
    const heard: number[] = [];
    const stop = onPose((s) => heard.push(s));
    expect(isPosed()).toBe(false);
    poseMotion(2.5);
    expect(isPosed()).toBe(true);
    expect(heard).toEqual([2.5]);
    releaseMotion();
    expect(isPosed()).toBe(false);
    stop();
    poseMotion(1);
    expect(heard).toEqual([2.5]);
    releaseMotion();
  });
});
