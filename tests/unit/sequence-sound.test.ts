import { describe, expect, it, vi } from "vitest";
import { SequencePlayer } from "../../src/battle/sequence";
import { sound } from "../../src/audio/sound";
import type { VisualAction, VisualSequence } from "../../src/content/visuals";

const act = (kind: string, group: string, mode = 0, time = 0): VisualAction => ({ kind, mode, time, fields: { _audioClipGroup: { value: group } } });
const seq = (...actions: VisualAction[]): VisualSequence => ({ name: "s", exitDuration: 0, actions });
const ctx = { caster: null, target: null, targetPos: null, originPos: null, duration: 1 };

describe("sound actions of a sequence", () => {
  it("play their clip group at their moment, stop a looping one when the sequence exits, and stop a group", () => {
    const play = vi.spyOn(sound, "play").mockImplementation(() => {});
    const stop = vi.spyOn(sound, "stop").mockImplementation(() => {});
    const stopLooping = vi.spyOn(sound, "stopLooping").mockImplementation(() => {});
    const p = new SequencePlayer(seq(act("PlayAudioAction", "a:1"), act("PlayAudioAction", "a:2", 1, 0.5), act("StopAudioAction", "a:3", 2)), ctx);
    expect(play.mock.calls).toEqual([["a:1", null]]); // no source object: a flat sound
    p.tick(0.6);
    expect(play.mock.calls).toEqual([["a:1", null], ["a:2", null]]);
    p.tick(0.5);
    expect(stop.mock.calls).toEqual([["a:3"]]);
    expect(stopLooping.mock.calls.map((c) => c[0]).sort()).toEqual(["a:1", "a:2"]);
    vi.restoreAllMocks();
  });
});
