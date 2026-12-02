// A counting label (a tally label): set its start and end values, then `tally` counts it from one to the other over
// its duration (1 s unless set), linearly, in whole steps toward the end; until it counts it shows the start value.
// The views' toasts use it for scores and powers that count up (or a difference that counts down to zero).
import { tallyValue } from "./hud-tally";
import { Ease, evaluate } from "./ease";
import { Tween, type Motion } from "./tween";

export const DEFAULT_TALLY_S = 1;

class Count extends Tween {
  from = 0;
  to = 0;
  constructor(private readonly show: (n: number) => void) {
    super();
    this.setEase(Ease.Linear).setAutoKill(false);
    this.duration = DEFAULT_TALLY_S;
  }
  protected apply(): void {
    this.show(tallyValue(this.from, this.to, evaluate(Ease.Linear, this.position, this.duration)));
  }
}

export class LabelTally {
  private readonly count: Count;

  constructor(
    private readonly show: (n: number) => void,
    motion: Motion,
  ) {
    this.count = motion.add(new Count(show).pause(), "scaled");
  }

  /** the values it counts between; it shows the start value (and stops counting) */
  setValues(from: number, to: number): void {
    this.count.from = from;
    this.count.to = to;
    this.count.pause();
    this.show(from);
  }

  setDuration(seconds: number): void {
    this.count.duration = seconds;
  }

  tally(): void {
    this.count.restart();
  }

  /** stops counting where it is */
  stop(): void {
    this.count.pause();
  }

  /** shows the end value at once */
  finish(): void {
    this.count.pause();
    this.show(this.count.to);
  }

  get counting(): boolean {
    return this.count.isPlaying;
  }

  dispose(): void {
    this.count.kill();
  }
}
