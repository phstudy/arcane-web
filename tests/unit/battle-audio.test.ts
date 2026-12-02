import { describe, expect, test } from "vitest";
import { BattleAudio, type BattleSoundOut } from "../../src/audio/battle-audio";

const out = () => {
  const log: string[] = [];
  const o: BattleSoundOut = {
    playMusic: (k) => log.push(`music ${k}`),
    stopMusic: () => log.push("stop music"),
    play: (k) => log.push(`play ${k}`),
    stop: (k) => log.push(`stop ${k}`),
    transitionTo: (s, t) => log.push(`snapshot ${s} ${t}`),
  };
  return { o, log };
};

describe("battle audio", () => {
  test("the arena's music and ambience start once and stop when the battle goes", () => {
    const { o, log } = out();
    const a = new BattleAudio(o);
    a.start({ music: "e:1", ambience: ["e:2", "e:3"] });
    a.start({ music: "e:9", ambience: [] });
    a.stop();
    expect(log).toEqual(["music e:1", "play e:2", "play e:3", "stop music", "stop e:2", "stop e:3", "snapshot Main 0.4"]);
  });
  test("a pausing menu is the Paused snapshot; the end is PostEnv over 3 s", () => {
    const { o, log } = out();
    const a = new BattleAudio(o);
    a.update(false, false);
    a.update(true, false);
    a.update(true, false);
    a.update(false, false);
    a.update(false, true);
    a.update(false, true);
    expect(log).toEqual(["snapshot Paused 0.4", "snapshot Main 0.4", "snapshot PostEnv 3"]);
  });
  test("an environment without sound plays nothing", () => {
    const { o, log } = out();
    const a = new BattleAudio(o);
    a.start(undefined);
    a.stop();
    expect(log).toEqual(["snapshot Main 0.4"]);
  });
});
