import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { ArenaData } from "../../src/content/arena";
import type { ArenaParticles } from "../../src/content/particles";
import { BattleEffects } from "../../src/three/battle-effects";
import type { Arena } from "../../src/three/arena";
import { UnityEnv } from "../../src/three/unity-material";

function fakeArena(log: [number, number | undefined][]): Arena {
  const arena: Partial<Arena> = {
    object3d: new THREE.Group(),
    camera: null,
    lineDraws: [],
    materialsOf: () => [],
    setTime: (t, stop) => void log.push([+t.toFixed(3), stop === undefined || stop === Infinity ? undefined : +stop.toFixed(3)]),
    env: new UnityEnv(),
    dispose() {},
  };
  return arena as Arena;
}

const data = (looping: boolean) => ({ name: "fx", particles: [{ looping, delay: 0, duration: 1 } as ArenaParticles], lines: [] }) as unknown as ArenaData;

describe("BattleEffects", () => {
  it("spawns at the origin, stops emitting, plays again from the start, and hands a released object out again", () => {
    const log: [number, number | undefined][] = [];
    let builds = 0;
    const scene = new THREE.Scene();
    const fx = new BattleEffects(scene, new UnityEnv(), {}, () => (builds++, fakeArena(log)));
    expect(fx.spawn("b:1")).toBeNull();
    fx.add("b:1", data(false));
    const o = fx.spawn("b:1")!;
    expect(o.object3d.parent).toBe(scene);
    o.object3d.position.set(1, 2, 3);
    o.tick(0.5);
    o.play(); // already playing: nothing changes
    o.tick(0.25);
    o.stop();
    o.tick(0.25);
    o.play(); // stopped: starts over
    o.tick(0.1);
    expect(log).toEqual([
      [0, undefined],
      [0.5, undefined],
      [0.75, undefined],
      [1, 0.75],
      [0.1, undefined],
    ]);
    o.dispose();
    expect(o.object3d.parent).toBeNull();
    const again = fx.spawn("b:1")!;
    expect(again).toBe(o);
    expect(again.object3d.position.toArray()).toEqual([0, 0, 0]);
    expect(builds).toBe(1);
  });

  it("a finished system plays again from the start", () => {
    const log: [number, number | undefined][] = [];
    const fx = new BattleEffects(new THREE.Scene(), new UnityEnv(), {}, () => fakeArena(log));
    fx.add("k:2", data(false));
    const o = fx.spawn("k:2")!;
    o.tick(1.2);
    o.play();
    o.tick(0.1);
    expect(log.at(-1)).toEqual([0.1, undefined]);
  });
});
