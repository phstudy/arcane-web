// The app's frames at the graphics level's frame rate (src/frame-rate.ts), on a fake display.
import { describe, expect, it } from "vitest";
import { FRAME_RATE, FramePacer } from "../../src/frame-rate";

/** a display at `hz` whose frames the test steps */
function display(hz: number) {
  let waiting: ((t: number) => void)[] = [];
  let time = 0;
  return {
    request: (tick: (t: number) => void) => void waiting.push(tick),
    /** the display's next frame */
    step() {
      time += 1000 / hz;
      const due = waiting;
      waiting = [];
      for (const t of due) t(time);
    },
  };
}

/** how many of `frames` display frames ran a loop that asks again each frame */
function count(pacer: FramePacer, d: ReturnType<typeof display>, frames: number): number {
  let ran = 0;
  const loop = () => {
    ran++;
    pacer.request(loop);
  };
  pacer.request(loop);
  for (let i = 0; i < frames; i++) d.step();
  return ran;
}

describe("frame rate", () => {
  it("is the game's per level: 60 on high and medium, 30 on low", () => {
    expect(FRAME_RATE).toEqual({ high: 60, medium: 60, low: 30 });
  });

  it("thins the display's frames to the target rate", () => {
    const d120 = display(120);
    expect(count(new FramePacer(60, d120.request), d120, 120)).toBe(60);
    const d60 = display(60);
    expect(count(new FramePacer(30, d60.request), d60, 60)).toBe(30);
    const same = display(60);
    expect(count(new FramePacer(60, same.request), same, 60)).toBe(60);
  });

  it("runs every waiting callback in one frame, a cancelled one not, and follows a change of rate", () => {
    const d = display(60);
    const pacer = new FramePacer(60, d.request);
    const ran: string[] = [];
    pacer.request(() => ran.push("a"));
    const b = pacer.request(() => ran.push("b"));
    pacer.request(() => ran.push("c"));
    pacer.cancel(b);
    d.step();
    expect(ran).toEqual(["a", "c"]);
    pacer.setRate(30);
    expect(count(pacer, d, 60)).toBe(30);
  });
});
