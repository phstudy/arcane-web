// The mixer's parameter values over time, without any audio output: the snapshot it is in and the transitions
// between snapshots (every parameter moves in a straight line from where it is to the new snapshot's value over the
// transition's time), the exposed volume parameters the game sets by name (they keep their set value whatever the
// snapshot), and each duck effect's volume: the level of the signal its sends feed it, above the duck's threshold,
// turned down by its ratio (a soft knee around the threshold), moving towards that at its attack time when it turns
// down and its release time when it comes back.
import type { AudioMixerData } from "../content/audio";

/** a duck's parameters in the snapshots' values, in this order */
const enum Duck {
  Threshold,
  Ratio,
  Attack,
  Release,
  MakeUp,
  Knee,
  SideChainMix,
}

/** the reduction (dB, ≥ 0) a duck with these settings gives a side chain at `level` dB */
export function duckReduction(level: number, threshold: number, ratio: number, knee: number): number {
  const over = level - threshold;
  const slope = 1 - 1 / Math.max(1, ratio);
  if (knee > 0 && Math.abs(over) <= knee / 2) return (slope * (over + knee / 2) ** 2) / (2 * knee);
  return over > 0 ? over * slope : 0;
}

export class MixerState {
  /** every parameter's value now */
  readonly values: number[];
  private from: number[] = [];
  private to: number[] = [];
  private elapsed = 0;
  private duration = 0;
  /** exposed parameter index → the value set for it */
  private readonly overrides = new Map<number, number>();
  /** each duck effect's reduction now (dB), by its index in the mixer's effects */
  private readonly reductions = new Map<number, number>();

  constructor(readonly data: AudioMixerData) {
    this.values = [...(data.snapshots[data.start]?.values ?? [])];
    data.effects.forEach((e, i) => e.kind === "duck" && this.reductions.set(i, 0));
  }

  /** the parameter index an exposed name sets (the volume of its group) */
  private exposedParam(name: string): number | undefined {
    const g = this.data.exposed[name];
    return g === undefined ? undefined : this.data.groups[g]?.volume;
  }

  /** Sets an exposed parameter (e.g. "music_vol"); it keeps this value through snapshots. */
  setExposed(name: string, value: number): void {
    const p = this.exposedParam(name);
    if (p === undefined) return;
    this.overrides.set(p, value);
    this.values[p] = value;
  }

  /** Moves to the snapshot named `name` over `seconds` (at once for 0); false when the mixer has none of that name. */
  transitionTo(name: string, seconds: number): boolean {
    const snap = this.data.snapshots.find((s) => s.name === name);
    if (!snap) return false;
    this.from = [...this.values];
    this.to = [...snap.values];
    this.elapsed = 0;
    this.duration = Math.max(0, seconds);
    if (this.duration === 0) this.apply(1);
    return true;
  }

  private apply(t: number): void {
    for (let i = 0; i < this.to.length; i++) {
      if (this.overrides.has(i)) continue;
      const a = this.from[i] ?? 0;
      this.values[i] = a + ((this.to[i] ?? a) - a) * t;
    }
    if (t >= 1) this.to = [];
  }

  /**
   * Advances `dt` seconds. `sideChain(duck)`: the level (dB) of what the sends feed duck effect `duck` now (with
   * the duck's side chain mix applied by the caller's sends).
   */
  tick(dt: number, sideChain: (duck: number) => number): void {
    if (this.to.length) {
      this.elapsed += dt;
      this.apply(this.duration > 0 ? Math.min(1, this.elapsed / this.duration) : 1);
    }
    for (const [i, now] of this.reductions) {
      const p = this.data.effects[i]!.params;
      const v = (k: Duck) => this.values[p[k]!] ?? 0;
      const goal = duckReduction(sideChain(i), v(Duck.Threshold), v(Duck.Ratio), v(Duck.Knee));
      const time = goal > now ? v(Duck.Attack) : v(Duck.Release);
      this.reductions.set(i, time > 0 ? now + (goal - now) * Math.min(1, dt / time) : goal);
    }
  }

  /** the gain (dB) duck effect `i` applies now: its make-up gain less its reduction */
  duckGain(i: number): number {
    const p = this.data.effects[i]?.params;
    if (!p) return 0;
    return (this.values[p[Duck.MakeUp]!] ?? 0) - (this.reductions.get(i) ?? 0);
  }

  /** a parameter's value now */
  value(i: number): number {
    return this.values[i] ?? 0;
  }
}
