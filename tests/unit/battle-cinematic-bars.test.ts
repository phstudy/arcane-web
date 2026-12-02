import { describe, expect, test } from "vitest";
import { CinematicBars } from "../../src/screens/battle-cinematic-bars";

describe("health bars around cinematics", () => {
  test("hidden from a cinematic's start; back (all of them) at its end unless another follows or the battle ended", () => {
    let shown = 0;
    const bars = new CinematicBars(() => void shown++);
    bars.started();
    expect(bars.hidden).toBe(true);
    bars.ended(true, false); // an entry cinematic, its boss cinematic next
    expect([bars.hidden, shown]).toEqual([true, 0]);
    bars.started();
    bars.ended(false, false);
    expect([bars.hidden, shown]).toEqual([false, 1]);
    bars.started();
    bars.ended(false, true); // the battle's end
    expect([bars.hidden, shown]).toEqual([true, 1]);
  });

  test("a cinematic asked for while another plays keeps them hidden until the last one ends", () => {
    let shown = 0;
    const bars = new CinematicBars(() => void shown++);
    bars.started(); // an exit cinematic
    bars.started(); // the next encounter's, asked for meanwhile
    bars.ended(false, false);
    expect([bars.hidden, shown]).toEqual([true, 0]);
    bars.ended(false, false);
    expect([bars.hidden, shown]).toEqual([false, 1]);
  });
});
