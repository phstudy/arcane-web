// The wipe between a battle and the screens around it, as the transition view runs it: shown, its band starts left
// of the screen (its travel: the band's width plus 1050 canvas units) and slides in over 0.4 s while its images run
// along the view's show gradient, and the loading spinner fades in over 0.2 s after 0.2 s; told to go once it covers
// (or as soon as it covers, when told while sliding in), it waits 0.5 s and slides out to the right over 0.4 s while
// its images run along the hide gradient, and the spinner fades out over 0.2 s. The slides keep the engine's default
// ease (out quad).
import { Ease } from "./ease";
import { Sequence, tween, type Channel, type Motion, type Tween, type Tweener } from "./tween";

const SLIDE_S = 0.4;
const HOLD_S = 0.5;
const SPINNER_S = 0.2;
const SPINNER_DELAY_S = 0.2;
/** canvas units the band travels beyond its own width */
export const WIPE_TRAVEL_EXTRA = 1050;

export type WipePhase = "in" | "covered" | "out" | "gone";

interface Value {
  v: number;
}
const VALUE: Channel<Value> = {
  size: 1,
  get: (t, o) => {
    o[0] = t.v;
  },
  set: (t, v) => {
    t.v = v[0]!;
  },
};

/** The wipe's motion: the band's offset in units of its travel (-1 left of the screen, 0 covering it, 1 right of it),
 *  the spinner's opacity, and the slides' progress (0..1) the gradient colours follow. */
export class WipeMotion {
  readonly band: Value = { v: 1 };
  readonly spinner: Value = { v: 0 };
  /** how far the colours have run along the show (or hide) gradient */
  readonly colors: Value = { v: 0 };
  private phase: WipePhase = "gone";
  private readyToHide = false;
  private readonly showSeq: Sequence;
  private readonly hideSeq: Sequence;
  private readonly spinIn: Tweener<Value>;
  private readonly spinOut: Tweener<Value>;
  /** the colours follow the hide gradient (else the show one) */
  hiding = false;

  constructor(motion: Motion) {
    // kept for restarts, waiting to be played
    const keep = <T extends Tween>(t: T): T => {
      t.setAutoKill(false).pause();
      // the wipe's tweens run on real time (they move while a battle's time is stopped)
      return motion.add(t, "unscaled");
    };
    this.showSeq = keep(new Sequence().append(tween(this.band, VALUE, [0], SLIDE_S)).insert(0, tween(this.colors, VALUE, [1], SLIDE_S).setEase(Ease.Linear)));
    this.showSeq.onCompleted(() => this.showFinished());
    this.hideSeq = keep(new Sequence().appendInterval(HOLD_S).append(tween(this.band, VALUE, [1], SLIDE_S)).insert(0, tween(this.colors, VALUE, [1], SLIDE_S).setEase(Ease.Linear)));
    this.hideSeq.onCompleted(() => (this.phase = "gone"));
    this.spinIn = keep(tween(this.spinner, VALUE, [1], SPINNER_S).setDelay(SPINNER_DELAY_S));
    this.spinOut = keep(tween(this.spinner, VALUE, [0], SPINNER_S));
  }

  get state(): WipePhase {
    return this.phase;
  }

  /** the band covers the whole screen */
  get covers(): boolean {
    return this.phase === "covered" || (this.phase === "out" && this.hideSeq.elapsed < HOLD_S);
  }

  /** slides in from the left */
  show(): void {
    this.phase = "in";
    this.readyToHide = false;
    this.hiding = false;
    this.band.v = -1;
    this.spinner.v = 0;
    this.colors.v = 0;
    this.hideSeq.pause();
    this.spinOut.pause();
    this.showSeq.restart();
    this.spinIn.restart();
  }

  /** covers at once (a battle that opens under the wipe) */
  cover(): void {
    if (this.phase === "in") this.showSeq.complete();
  }

  /** goes: 0.5 s more, then slides out (once it covers, when it is still sliding in) */
  hide(): void {
    if (this.phase === "in") this.readyToHide = true;
    else if (this.phase === "covered") {
      this.phase = "out";
      this.hiding = true;
      this.colors.v = 0;
      this.spinIn.pause();
      this.hideSeq.restart();
      this.spinOut.restart();
    }
  }

  private showFinished(): void {
    this.phase = "covered";
    if (this.readyToHide) this.hide();
  }
}
