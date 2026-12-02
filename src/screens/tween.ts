// The screens' animation frames: a ticker on the browser's animation frames (the motion engine is src/motion).
import { frameStep } from "../motion/clock";
import { cancelFrame, nextFrame } from "../frame-rate";

/** Calls `frame` on every animation frame with the seconds since the last one (frameStep); returns a stop function. */
export const rafTicker = (frame: (dt: number) => void): (() => void) => {
  let id = 0;
  let last = performance.now();
  const loop = (t: number) => {
    frame(frameStep((t - last) / 1000));
    last = t;
    id = nextFrame(loop);
  };
  id = nextFrame(loop);
  return () => cancelFrame(id);
};
