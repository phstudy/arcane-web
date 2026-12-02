// A camera state onto a three.js camera: the engine's space mirrored on x like the rest of the client
// (unity/skeleton.ts), a half turn about y (an engine camera looks along +z, a three.js one along −z), the lens's
// field of view through the output camera's lens (physical sensor, gate fit), near and far planes.
import * as THREE from "three";
import type { CameraState } from "./state";
import type { Lens } from "../unity/lens";
import { applyLens } from "../three/lens";

const q = new THREE.Quaternion();
const half = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** an engine-space point into the client's three.js space */
export const toThree = (v: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 => out.set(-v.x, v.y, v.z);
/** a client three.js point into the engine's space */
export const fromThree = toThree;

/** Puts `camera` where `state` says; `lens` the output camera's own lens (its sensor), the state's field of view drives it. */
export function applyCameraState(state: CameraState, camera: THREE.PerspectiveCamera, lens: Lens, aspect: number): void {
  state.correctedPosition(camera.position);
  camera.position.x = -camera.position.x;
  state.finalOrientation(q);
  camera.quaternion.set(q.x, -q.y, -q.z, q.w).multiply(half);
  const near = state.lens.near;
  const far = state.lens.far;
  if (camera.near !== near || camera.far !== far) {
    camera.near = near;
    camera.far = far;
  }
  applyLens(camera, lens, aspect, state.lens.fov);
}
