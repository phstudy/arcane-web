import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { TowerCamera } from "../../src/content/tower-scene";
import { cameraPoseAt, projectPoint } from "../../src/three/tower-world";

// The tower scene's camera climbs along its clip: posed by the clip at the scroll's time, under its parent.

const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const cam = (parent = identity): TowerCamera => ({
  parent,
  position: [0, 0, 0],
  quaternion: [0, 0, 0, 1],
  fov: 50,
  near: 0.3,
  far: 1000,
  duration: 2,
  times: Float32Array.from([0, 1, 2]),
  positions: Float32Array.from([0, 0, 0, 0, 10, 0, 0, 20, 0]),
  quaternions: new Float32Array(0),
});

describe("tower camera", () => {
  test("the pose between samples, clamped to the clip, under its parent", () => {
    expect(cameraPoseAt(cam(), 0.5).position.toArray()).toEqual([0, 5, 0]);
    expect(cameraPoseAt(cam(), 9).position.toArray()).toEqual([0, 20, 0]);
    const lifted = Float32Array.from(identity);
    lifted[13] = 100;
    expect(cameraPoseAt(cam(lifted), 1).position.toArray()).toEqual([0, 110, 0]);
  });

  test("the camera looks the way the scene's camera looks (+z), a point ahead of it lands mid canvas", () => {
    const pose = cameraPoseAt(cam(), 0);
    const c = new THREE.PerspectiveCamera(50, 2, 0.3, 1000);
    c.position.copy(pose.position);
    c.quaternion.copy(pose.quaternion);
    c.updateMatrixWorld(true);
    const p = projectPoint(c, [0, 0, 10], 200, 100)!;
    expect(p.x).toBeCloseTo(100);
    expect(p.y).toBeCloseTo(50);
    expect(projectPoint(c, [0, 0, -10], 200, 100)).toBeNull();
  });
});
