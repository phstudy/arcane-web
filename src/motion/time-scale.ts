// The game's time scale, kept as the original keeps it: requests stacked by priority, the highest one setting the
// scale (of equal priorities the earliest); when the last request ends the scale is back to 1. Everything that runs on
// the game's scaled time follows it: the motion clock (tweens, view sequences and animations, time-driven drawing),
// timelines and stages played on it, and the sound groups that follow the game's time (their pitch and fades).

/** who asks for a scale, highest first: the game's own priorities (a battle's speed, the battle menu's stop, a guide
 *  message's pause, the killing blow's slow motion, …; the title's intro and a battle's base scale at the default) */
export const TimeScalePriority = {
  Default: 0,
  AutoBattle: 100,
  Sequencer: 110,
  BattleCatchUp: 125,
  BattleMenu: 150,
  Tutorial: 200,
  KillingBlow: 250,
  BattleQuit: 300,
} as const;
export type TimeScalePriorityId = (typeof TimeScalePriority)[keyof typeof TimeScalePriority];

interface Request {
  id: number;
  scale: number;
  priority: number;
}

export class TimeScale {
  private readonly requests: Request[] = [];
  private nextId = 1;
  private readonly listeners = new Set<(scale: number) => void>();
  private current = 1;

  /** the scale now */
  get value(): number {
    return this.current;
  }

  /** Asks for `scale` at `priority`; returns the request's id (for end / modify). */
  begin(scale: number, priority: TimeScalePriorityId): number {
    const at = this.requests.findIndex((r) => r.priority < priority);
    const r = { id: this.nextId++, scale, priority };
    if (at < 0) this.requests.push(r);
    else this.requests.splice(at, 0, r);
    this.apply();
    return r.id;
  }

  /** Ends request `id` (an unknown id changes nothing). */
  end(id: number): void {
    const i = this.requests.findIndex((r) => r.id === id);
    if (i < 0) return;
    this.requests.splice(i, 1);
    this.apply();
  }

  /** Changes request `id`'s scale. */
  modify(id: number, scale: number): void {
    const r = this.requests.find((x) => x.id === id);
    if (!r) return;
    r.scale = scale;
    this.apply();
  }

  /** `fn(scale)` runs whenever the scale changes; returns the call that stops it */
  onChange(fn: (scale: number) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private apply(): void {
    const scale = this.requests[0]?.scale ?? 1;
    if (scale === this.current) return;
    this.current = scale;
    for (const fn of this.listeners) fn(scale);
  }
}

/** the game's one time scale */
export const gameTime = new TimeScale();
