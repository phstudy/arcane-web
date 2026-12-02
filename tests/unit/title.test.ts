import { describe, expect, test } from "vitest";
import { INTRO_TIME_SCALE, prettyPlayerId, TitleFlow } from "../../src/screens/title";

// The title's course as the game runs it: the intro or the case at once, the tap to continue once the first screen is
// ready, the opening clips after the case-open delay, then gone after the case's clip and the hide delay; the intro on
// its own (the settings) opens the case by itself when it ends.

const timing = { caseOpenDelay: 0.8, hideDelay: 0.2, caseClip: 4 };

describe("the title", () => {
  test("a player who saw the intro starts at the case; the tap is offered once the first screen is ready", () => {
    const f = new TitleFlow(timing, "case");
    expect(f.phase).toBe("case");
    expect(f.timeScale).toBe(1);
    expect(f.look).toMatchObject({ introObjs: false, caseObjs: true, loading: true, tap: false });
    expect(f.tap(0)).toBe(false);
    f.ready();
    expect(f.look).toMatchObject({ loading: false, tap: true, key: true, keyVfx: true });
    expect(f.keyHover).toBe(true);
  });

  test("the tap opens the case: the clips after the delay, done after the case's clip and the hide delay", () => {
    const f = new TitleFlow(timing, "case");
    f.ready();
    expect(f.tap(10)).toBe(true);
    expect(f.look).toMatchObject({ tap: false, key: false });
    f.update(10.5);
    expect(f.clipsStarted).toBe(false);
    f.update(10.8);
    expect(f.clipsStarted).toBe(true);
    expect(f.look.key).toBe(true);
    f.update(14.8);
    expect(f.phase).toBe("opened");
    f.update(14.9);
    expect(f.phase).toBe("opened");
    f.update(15.05);
    expect(f.phase).toBe("done");
  });

  test("a first launch plays the intro faster (skip shown, its objects once its director starts); its end shows the case", () => {
    const f = new TitleFlow(timing, "intro");
    expect(f.phase).toBe("intro");
    expect(f.timeScale).toBe(INTRO_TIME_SCALE);
    expect(f.look).toMatchObject({ introObjs: false, caseObjs: false, skip: true });
    f.introPlayed();
    expect(f.look).toMatchObject({ introObjs: true, caseObjs: false });
    // ready while the intro plays: the tap to continue is set, but its case's objects are off
    f.ready();
    expect(f.look.tap).toBe(true);
    expect(f.tap(1)).toBe(false);
    f.introEnded(2);
    expect(f.phase).toBe("case");
    expect(f.timeScale).toBe(1);
    expect(f.look).toMatchObject({ introObjs: false, caseObjs: true, tap: true });
    expect(f.tap(3)).toBe(true);
  });

  test("on its own: no player id, never ready; the intro's end opens the case and it is done once the case is open", () => {
    const f = new TitleFlow(timing, "standalone");
    expect(f.look).toMatchObject({ skip: true, playerId: false });
    f.introPlayed();
    f.ready();
    expect(f.look.tap).toBe(false);
    f.introEnded(5);
    expect(f.phase).toBe("opening");
    f.update(5.85);
    expect(f.clipsStarted).toBe(true);
    f.update(9.9);
    expect(f.phase).toBe("done");
  });

  test("the player's id shows in two halves", () => {
    expect(prettyPlayerId("abcdef1234")).toBe("abcde f1234");
    expect(prettyPlayerId("abc")).toBe("a bc");
  });
});
