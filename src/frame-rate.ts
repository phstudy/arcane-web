// The app's frames at the graphics level's frame rate, as the game sets its target frame rate per level: 60 frames a
// second on the high and medium levels, 30 on the low one. Every animation frame of the app comes through `nextFrame`
// (a lint rule keeps raw requestAnimationFrame out of src): the browser's display frames are thinned to the target
// rate (a 120 Hz display draws every other one at 60, a 60 Hz display every other one at 30), and every callback
// waiting runs in the same frame, so the canvases drawing together still move together.
import { onPrefsChange, readPrefs, type Graphics } from "./prefs";

/** frames a second per graphics level */
export const FRAME_RATE: Readonly<Record<Graphics, number>> = { high: 60, medium: 60, low: 30 };

/** a display frame this much early (milliseconds) still counts: the display's frame times jitter */
const SLACK_MS = 2;

type Callback = (time: number) => void;

/** The frame gate: decides which display frames are the app's and runs the callbacks waiting for one. */
export class FramePacer {
  private interval: number;
  private last = Number.NEGATIVE_INFINITY;
  private pending = new Map<number, Callback>();
  private nextId = 1;
  private requested = false;

  constructor(
    fps: number,
    /** the display's frame request (the browser's, or a test's) */
    private readonly display: (tick: (time: number) => void) => void,
  ) {
    this.interval = 1000 / fps;
  }

  /** the target rate changes (the next frame keeps to it) */
  setRate(fps: number): void {
    this.interval = 1000 / fps;
  }

  /** `fn(time)` runs on the app's next frame; returns its id for `cancel` */
  request(fn: Callback): number {
    const id = this.nextId++;
    this.pending.set(id, fn);
    if (!this.requested) {
      this.requested = true;
      this.display((t) => this.tick(t));
    }
    return id;
  }

  cancel(id: number): void {
    this.pending.delete(id);
  }

  private tick(time: number): void {
    this.requested = false;
    if (!this.pending.size) return;
    if (time - this.last < this.interval - SLACK_MS) {
      // not the app's frame yet: wait for the next display frame
      this.requested = true;
      this.display((t) => this.tick(t));
      return;
    }
    this.last = time;
    // callbacks asked for during this frame wait for the next one
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const fn of due) fn(time);
  }
}

const pacer = new FramePacer(FRAME_RATE[readPrefs().graphics], (tick) => void globalThis.requestAnimationFrame(tick));
onPrefsChange((p) => pacer.setRate(FRAME_RATE[p.graphics]));

/** `fn(time)` runs on the app's next frame (at the graphics level's frame rate); returns its id for `cancelFrame` */
export const nextFrame = (fn: Callback): number => pacer.request(fn);

/** a frame asked for with `nextFrame` does not run */
export const cancelFrame = (id: number): void => pacer.cancel(id);
