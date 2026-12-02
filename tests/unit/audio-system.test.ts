import { describe, expect, it } from "vitest";
import { AudioSystem, ClipGroup, curveLength, evalCurve, State, type Placement, type Voice } from "../../src/audio/system";
import type { AudioGroupData } from "../../src/content/audio";

const group = (over: Partial<AudioGroupData> = {}): AudioGroupData => ({
  name: "g",
  clips: [{ clip: "b:1", weight: 0 }],
  type: 0,
  randomRepeatLimit: 0,
  startTimeType: 0,
  startTimes: [],
  priority: 1,
  limitCount: 0,
  limitType: 0,
  maxLoopCount: 0,
  backupLoop: null,
  fadeInFromBackupLoop: [],
  fadeOutToBackupLoop: [],
  delay: [0, 0],
  fadeIn: [],
  fadeOut: [],
  mixerGroup: "m:1",
  mixer: "m:0",
  loop: false,
  volume: [1, 1],
  pitch: [1, 1],
  pan: [0, 0],
  timeScaled: false,
  spatialBlend: 0,
  rolloff: 0,
  distance: [1, 500],
  spread: 0,
  ...over,
});

/** a voice on a shared fake clock: plays its clip for its length (or forever when looping) */
class FakeVoice implements Voice {
  static now = 0;
  volume = 1;
  pitch = 1;
  pan = 0;
  clip: string | null = null;
  started = 0;
  offset = 0;
  loop = false;
  bus: string | null = null;
  length = 0;
  starts = 0;
  start(clip: unknown, offset: number, loop: boolean, mixerGroup: string | null): void {
    this.clip = (clip as { id: string }).id;
    this.length = (clip as { length: number }).length;
    this.started = FakeVoice.now;
    this.offset = offset;
    this.loop = loop;
    this.bus = mixerGroup;
    this.starts++;
  }
  stop(): void {
    this.clip = null;
  }
  placement: Placement | null = null;
  place(p: Placement | null): void {
    this.placement = p;
  }
  get time(): number {
    const t = this.offset + (FakeVoice.now - this.started) * this.pitch;
    return this.loop ? t % this.length : Math.min(t, this.length);
  }
  get playing(): boolean {
    return this.clip !== null && (this.loop || FakeVoice.now - this.started < this.length - this.offset);
  }
}

function setup(groups: Record<string, AudioGroupData>, lengths: Record<string, number> = {}, voices = 30, random = () => 0.5) {
  const made: FakeVoice[] = [];
  FakeVoice.now = 0;
  const sys = new AudioSystem({
    voice: () => {
      const v = new FakeVoice();
      made.push(v);
      return v;
    },
    group: async (k) => {
      const g = groups[k];
      if (!g) throw new Error(`no group ${k}`);
      return g;
    },
    clip: async (k) => ({ clip: { id: k, length: lengths[k] ?? 1 }, length: lengths[k] ?? 1 }),
    random,
    voices,
    warn: () => {},
  });
  const step = async (dt: number) => {
    await flush();
    FakeVoice.now += dt;
    sys.tick(dt);
    await flush();
  };
  return { sys, made, step, sounding: () => made.filter((v) => v.playing).map((v) => v.clip) };
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("clip groups", () => {
  it("pick by weight, skipping the last picks under the repeat limit", () => {
    const clips = [1, 2, 3].map((i) => ({ clip: `b:${i}`, weight: 1 }));
    let r = 0;
    const g = new ClipGroup("k", group({ clips, randomRepeatLimit: 2 }), () => r);
    r = 0.5; // 1.5 of 3: the second
    expect(g.pick()).toBe(1);
    r = 0.5; // the second excluded: 1 of 2 → the first
    expect(g.pick()).toBe(0);
    r = 0.99; // the first excluded now, the second back
    expect(g.pick()).toBe(2);
  });

  it("with no weights play the first clip; in sequence go round", () => {
    const clips = [1, 2].map((i) => ({ clip: `b:${i}`, weight: 0 }));
    expect(new ClipGroup("k", group({ clips }), () => 0.7).pick()).toBe(0);
    const seq = new ClipGroup("k", group({ clips, type: 1 }), () => 0);
    expect([seq.pick(), seq.pick(), seq.pick()]).toEqual([0, 1, 0]);
  });

  it("start at a random time or one of the listed times", () => {
    expect(new ClipGroup("k", group({ startTimeType: 1 }), () => 0.25).startTime(8)).toBe(2);
    expect(new ClipGroup("k", group({ startTimeType: 2, startTimes: [3, 5] }), () => 0.6).startTime(8)).toBe(5);
  });

  it("curves: Hermite between keys, held outside; their length is the last key's time", () => {
    const linear = [0, 0, 1, 1, 2, 2, 1, 1];
    expect(evalCurve(linear, 1)).toBeCloseTo(1);
    expect(evalCurve(linear, -1)).toBe(0);
    expect(evalCurve(linear, 3)).toBe(2);
    expect(curveLength(linear)).toBe(2);
    expect(curveLength([0, 1, 0, 0])).toBe(0);
  });
});

describe("the sound system", () => {
  it("plays a group's clip at a volume, pitch and pan from its ranges into its mixer group, and frees the voice at the end", async () => {
    const { sys, made, step } = setup({ a: group({ volume: [0.2, 0.6], pitch: [1, 1.2], pan: [-1, 1] }) }, { "b:1": 2 });
    await sys.play("a");
    await step(0);
    const v = made.find((x) => x.clip)!;
    expect([v.clip, v.volume, v.pitch, v.pan, v.bus]).toEqual(["b:1", 0.4, 1.1, 0, "m:1"]);
    expect(sys.counts.sounds).toBe(1);
    await step(1);
    expect(sys.counts.sounds).toBe(1);
    await step(1.5);
    expect(sys.counts.sounds).toBe(0);
  });

  it("waits out a delay, fades in by its curve and fades out at the end", async () => {
    const { sys, made, step } = setup({ a: group({ delay: [0.5, 0.5], fadeIn: [0, 0, 0, 0, 1, 1, 0, 0], fadeOut: [0, 1, 0, 0, 1, 0, 0, 0] }) }, { "b:1": 4 });
    await sys.play("a");
    await step(0.25);
    expect(made.some((v) => v.clip)).toBe(false);
    await step(0.5); // the delay is over: starts at the curve's 0
    const v = made.find((x) => x.clip)!;
    expect(v.volume).toBe(0);
    await step(0.5);
    expect(v.volume).toBeCloseTo(0.5);
    await step(0.6); // past the fade in
    await step(2); // 1 s left of the clip: the fade out begins
    expect(sys.playing[0]!.state).toBe(State.FadeOut);
    await step(0.5);
    expect(v.volume).toBeCloseTo(0.5);
    await step(0.6);
    expect(sys.counts.sounds).toBe(0);
  });

  it("over a group's limit: stops the oldest, or drops the new play", async () => {
    const oldest = setup({ a: group({ limitCount: 2, limitType: 1 }) }, { "b:1": 10 });
    for (let i = 0; i < 3; i++) await oldest.sys.play("a");
    await oldest.step(0);
    expect(oldest.sys.counts.sounds).toBe(2);
    expect(oldest.made.reduce((n, v) => n + v.starts, 0)).toBe(3);
    const drop = setup({ a: group({ limitCount: 2, limitType: 0 }) }, { "b:1": 10 });
    for (let i = 0; i < 3; i++) await drop.sys.play("a");
    await drop.step(0);
    expect(drop.made.reduce((n, v) => n + v.starts, 0)).toBe(2);
  });

  it("with no voice free takes the oldest of no higher priority, else drops the play", async () => {
    const { sys, step } = setup({ low: group({ priority: 0, name: "low" }), high: group({ priority: 2, name: "high" }) }, { "b:1": 10 }, 2);
    await sys.play("high");
    await sys.play("high");
    await sys.play("low"); // nothing as low: dropped
    await step(0);
    expect(sys.playing.map((p) => p.name)).toEqual(["high", "high"]);
    await sys.play("high"); // the oldest high
    await step(0);
    expect(sys.counts.sounds).toBe(2);
  });

  it("stop fades out the newest play of the group", async () => {
    const { sys, step } = setup({ a: group({ loop: true }) }, { "b:1": 1 });
    await sys.play("a");
    await sys.play("a");
    await step(0.1);
    await sys.stop("a");
    expect(sys.playing.map((p) => p.state)).toEqual([State.Playing, State.FadeOut]);
  });

  it("music: a new music fades the old one out; the same music again plays on; a music fading out plays again", async () => {
    const { sys, step, sounding } = setup({ m1: group({ loop: true, clips: [{ clip: "c:1", weight: 0 }] }), m2: group({ loop: true, clips: [{ clip: "c:2", weight: 0 }] }) }, { "c:1": 60, "c:2": 60 });
    await sys.playMusic("m1");
    await step(1);
    await sys.playMusic("m1");
    await step(1);
    expect(sounding()).toEqual(["c:1"]);
    await sys.playMusic("m2");
    await step(1);
    expect(sys.counts.music).toBe(1); // no fade out curve: m1 stops at once
    expect(sounding()).toEqual(["c:2"]);
    sys.stopMusic();
    await sys.playMusic("m2");
    await step(1);
    expect(sounding()).toEqual(["c:2"]);
  });

  it("music with a backup loop: after its loops it fades into the backup loop group", async () => {
    const intro = group({ name: "intro", loop: true, maxLoopCount: 2, backupLoop: "loop", clips: [{ clip: "c:1", weight: 0 }], fadeOutToBackupLoop: [0, 1, 0, 0, 1, 0, 0, 0] });
    const loop = group({ name: "loop", loop: true, clips: [{ clip: "c:2", weight: 0 }] });
    const { sys, step } = setup({ intro, loop }, { "c:1": 10, "c:2": 10 });
    await sys.playMusic("intro");
    for (let t = 0; t < 18.5; t += 0.5) await step(0.5);
    expect(sys.playing.map((p) => p.name)).toEqual(["intro"]); // its second loop's last second is not reached yet
    await step(0.5);
    expect(sys.playing.map((p) => [p.name, p.state])).toEqual([
      ["intro", State.FadeOutIntoBackupLoop],
      ["loop", State.Playing],
    ]);
  });
});

describe("placed sounds", () => {
  it("a group with a 3D blend played from an object follows it each tick; flat when it has no blend, no object, or the object is gone", async () => {
    const { sys, made, step } = setup({ placed: group({ spatialBlend: 0.75, rolloff: 1, distance: [2, 20] }), flat: group() }, { "b:1": 5 });
    let at: readonly [number, number, number] | null = [1, 2, 3];
    await sys.play("placed", () => at);
    await sys.play("flat", () => [9, 9, 9]);
    await step(0.1);
    const started = made.filter((v) => v.clip);
    expect(started).toHaveLength(2);
    const placed = started.find((v) => v.placement);
    expect(placed!.placement).toEqual({ blend: 0.75, rolloff: 1, min: 2, max: 20, at: [1, 2, 3] });
    at = [4, 5, 6];
    await step(0.1);
    expect(placed!.placement?.at).toEqual([4, 5, 6]);
    at = null;
    await step(0.1);
    expect(placed!.placement).toBeNull();
  });
});
