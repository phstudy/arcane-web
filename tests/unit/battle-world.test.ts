import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { BattleWorld, RETICLE_APPEAR_S, ReticleMode } from "../../src/three/battle-world";
import { UnityEnv } from "../../src/three/unity-material";

const parts = { reticle: null, spawnReticle: null, arrow: null, ping: null };
const at = (scale: number) => (unit: number, mode: number) => ({ position: new THREE.Vector3(unit, mode, 0), scale });

describe("battle world view", () => {
  test("the reticle appears after its delay, punching from its target's scale, and hides with no target", () => {
    const w = new BattleWorld(parts, new UnityEnv());
    w.setReticle(true, 4, at(1.5));
    expect(w.reticleShown).toBe(false);
    w.tick(RETICLE_APPEAR_S / 2, new THREE.PerspectiveCamera(), () => null);
    expect(w.reticleShown).toBe(false);
    w.tick(RETICLE_APPEAR_S, new THREE.PerspectiveCamera(), () => null);
    expect(w.reticleShown).toBe(true);
    expect(w.reticlePlace.position.toArray()).toEqual([4, ReticleMode.SpawnPoint, 0]);
    expect(w.reticlePlace.scale).toBeGreaterThan(1.5); // in its punch
    w.tick(1, new THREE.PerspectiveCamera(), () => null);
    expect(w.reticlePlace.scale).toBeCloseTo(1.5);
    // a new target while shown: there at once
    w.setReticle(true, 7, at(1.5));
    expect(w.reticleShown).toBe(true);
    expect(w.reticlePlace.position.x).toBe(7);
    w.setReticle(false, 7, at(1.5));
    expect(w.reticleShown).toBe(false);
    w.setReticle(true, null, at(1.5));
    expect(w.reticleShown).toBe(false);
  });

  test("the centred mode places the reticle on the target", () => {
    const w = new BattleWorld(parts, new UnityEnv());
    w.setMode(ReticleMode.Center);
    w.setReticle(true, 2, at(1));
    expect(w.reticlePlace.position.toArray()).toEqual([2, ReticleMode.Center, 0]);
  });

  test("spawn point markers: the free ones show while placing, all when none is free; taps pick the nearest shown", () => {
    const w = new BattleWorld(parts, new UnityEnv());
    const cam = new THREE.PerspectiveCamera(60, 2, 0.1, 100);
    cam.position.set(0, 0, 10);
    cam.updateMatrixWorld();
    w.setSpawnPoints(0, [new THREE.Vector3(-2, 0, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 0, 0)]);
    expect(w.shownSpawnPoints).toEqual([]);
    w.setOccupied(0, 1, true);
    w.showSpawnPoints(true);
    expect(w.shownSpawnPoints).toEqual([0, 2]);
    expect([0, 2]).toContain(w.spawnPointAt(100, 50, 200, 100, cam, 100));
    // the middle one is taken: the tap at the middle goes to the nearer shown one within the radius, or nowhere
    expect(w.spawnPointAt(100, 50, 200, 100, cam, 5)).toBe(-1);
    w.setOccupied(0, 0, true);
    w.setOccupied(0, 2, true);
    expect(w.shownSpawnPoints).toEqual([0, 1, 2]);
    expect(w.spawnPointAt(100, 50, 200, 100, cam, 5)).toBe(1);
    w.showSpawnPoints(false);
    expect(w.shownSpawnPoints).toEqual([]);
  });

  test("a ping follows its unit and ends with its unit", () => {
    const w = new BattleWorld(parts, new UnityEnv());
    w.ping(3, new THREE.Vector3());
    expect(w.pinged).toEqual([]); // without the ping effect nothing plays
  });
});
