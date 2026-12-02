// A three.js camera filming through a Unity lens (unity/lens.ts): the vertical field of view and the lens shift a lens
// shows on a canvas of a given shape.
import type * as THREE from "three";
import type { Lens } from "../unity/lens";

const DEG = Math.PI / 180;

/** the screen's half height over the sensor's (tangents of the half fields of view) on a screen of shape `aspect` */
function heightScale(lens: Lens, aspect: number): number {
  const p = lens.physical;
  if (!p) return 1;
  const wide = p.aspect / Math.max(aspect, 1e-6); // < 1 when the screen is wider than the sensor
  switch (p.gate) {
    case "horizontal":
      return wide;
    case "fill":
      return Math.min(1, wide);
    case "overscan":
      return Math.max(1, wide);
    default:
      return 1;
  }
}

/**
 * The vertical field of view (degrees) the lens shows on a screen of shape `aspect` (width over height); `fov` in place
 * of the lens's own (a virtual camera's lens drives the camera's).
 */
export function verticalFov(lens: Lens, aspect: number, fov = lens.fov): number {
  return (2 * Math.atan(Math.tan((fov * DEG) / 2) * heightScale(lens, aspect))) / DEG;
}

/**
 * Where the lens shift moves the image's centre on a screen of shape `aspect`, in normalized device units (x, y: −1..1
 * across the screen), to add to the projection's third column.
 */
export function lensOffset(lens: Lens, aspect: number): [number, number] {
  const p = lens.physical;
  if (!p || (!p.shift[0] && !p.shift[1])) return [0, 0];
  const k = heightScale(lens, aspect); // screen half height over the sensor's
  // the sensor's half width over the screen's: (sensor aspect × sensor half height) / (aspect × screen half height)
  return [(2 * p.shift[0] * p.aspect) / (Math.max(aspect, 1e-6) * k), (2 * p.shift[1]) / k];
}

/** Sets `camera`'s projection for `lens` (`fov` in place of its own) on a canvas of shape `aspect` (width over height). */
export function applyLens(camera: THREE.PerspectiveCamera, lens: Lens, aspect: number, fov = lens.fov): void {
  camera.aspect = aspect;
  camera.fov = verticalFov(lens, aspect, fov);
  camera.updateProjectionMatrix();
  const [x, y] = lensOffset(lens, aspect);
  if (!x && !y) return;
  camera.projectionMatrix.elements[8]! += x;
  camera.projectionMatrix.elements[9]! += y;
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}
