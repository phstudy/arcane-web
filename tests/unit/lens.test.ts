// A Unity camera's lens on screens of other shapes (unity/lens.ts): plain cameras keep their height; physical cameras
// fit their sensor to the screen by their gate fit, and their lens shift moves the image.
import * as THREE from "three";
import { expect, test } from "vitest";
import { applyLens, lensOffset, verticalFov } from "../../src/three/lens";
import { cameraLens } from "../../src/unity/lens";

const physical = (gate: number, focal = 30.620393753051758, shift = { x: 0, y: 0 }) => ({ m_projectionMatrixMode: 2, m_FocalLength: focal, m_SensorSize: { x: 36, y: 24 }, m_GateFitMode: gate, m_LensShift: shift, "field of view": 42.8 });

test("a plain camera keeps its vertical field of view on any screen", () => {
  const lens = cameraLens({ m_projectionMatrixMode: 1, "field of view": 50, m_GateFitMode: 2 });
  expect(lens).toEqual({ fov: 50, physical: null });
  expect(verticalFov(lens, 3)).toBe(50);
});

test("horizontal gate fit: the sensor's width fills the screen's, the height follows the screen's shape", () => {
  const lens = cameraLens(physical(2));
  expect(lens.fov).toBeCloseTo(42.8, 1);
  expect(verticalFov(lens, 1.5)).toBeCloseTo(42.8, 1);
  expect(verticalFov(lens, 1)).toBeCloseTo(60.9, 1);
  expect(verticalFov(lens, 2.22)).toBeCloseTo(29.7, 1);
});

test("fill shows only what the sensor holds (a wider screen: less height); overscan shows all of it; vertical keeps the height", () => {
  const fill = cameraLens(physical(3));
  // a virtual camera's 50°: tan(25°) × 1.5 / 2.1
  expect(verticalFov(fill, 2.1, 50)).toBeCloseTo((2 * Math.atan((Math.tan((25 * Math.PI) / 180) * 1.5) / 2.1) * 180) / Math.PI, 6);
  expect(verticalFov(fill, 1, 50)).toBeCloseTo(50, 6);
  const over = cameraLens(physical(4));
  expect(verticalFov(over, 2.1, 50)).toBeCloseTo(50, 6);
  expect(verticalFov(over, 1, 50)).toBeGreaterThan(50);
  expect(verticalFov(cameraLens(physical(1)), 2.1, 50)).toBeCloseTo(50, 6);
});

test("the lens shift moves the image by its fraction of the sensor: twice that across the screen when the widths meet", () => {
  const lens = cameraLens(physical(3, 32.97, { x: 0.25, y: 0 }));
  // fill on a wider screen: the sensor's width is the screen's
  expect(lensOffset(lens, 2.1)[0]).toBeCloseTo(0.5, 6);
  const cam = new THREE.PerspectiveCamera();
  applyLens(cam, lens, 2.1);
  expect(cam.fov).toBeCloseTo(verticalFov(lens, 2.1), 6);
  // the centre of the view lands left of the screen's centre by the shift
  const p = new THREE.Vector3(0, 0, -10).applyMatrix4(cam.projectionMatrix);
  expect(p.x).toBeCloseTo(-0.5, 6);
  expect(lensOffset(cameraLens(physical(3)), 2.1)).toEqual([0, 0]);
});
