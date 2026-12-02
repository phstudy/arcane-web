// A Unity camera's lens and what it shows on a screen of a given shape. A plain camera keeps its vertical field of
// view on every screen. A physical camera has a sensor (film gate) whose shape is fixed (36 × 24 mm by default) and a
// gate fit that says how that sensor meets a screen of another shape:
// - vertical: the sensor's height fills the screen's height (the vertical field of view is kept);
// - horizontal: the sensor's width fills the screen's width (the horizontal field of view is kept);
// - fill: the screen shows only what lies inside the sensor: the screen's longer side relative to the sensor follows
//   the sensor (on a screen wider than the sensor: its width);
// - overscan: the whole sensor shows inside the screen (on a screen wider than the sensor: its height);
// - none: the sensor is stretched to the screen (the vertical field of view is kept).
// Its lens shift moves the image off centre by a fraction of the sensor's size. What a lens shows on a canvas:
// three/lens.ts.

export type GateFit = "none" | "vertical" | "horizontal" | "fill" | "overscan";

export interface Lens {
  /** the vertical field of view over the sensor (a plain camera: over the screen), degrees */
  fov: number;
  /** a physical camera's sensor: its width over its height, its gate fit, its lens shift (x, y: fractions of the sensor) */
  physical: { aspect: number; gate: GateFit; shift: [number, number] } | null;
}

const GATES: GateFit[] = ["none", "vertical", "horizontal", "fill", "overscan"];
const DEG = Math.PI / 180;

/** The lens of a Camera object (its serialized fields). */
export function cameraLens(cam: Record<string, unknown>): Lens {
  const sensor = cam.m_SensorSize as { x: number; y: number } | undefined;
  const focal = Number(cam.m_FocalLength ?? 0);
  if (cam.m_projectionMatrixMode !== 2 || !sensor || !(sensor.y > 0) || !(focal > 0)) return { fov: Number(cam["field of view"] ?? 60), physical: null };
  const shift = cam.m_LensShift as { x: number; y: number } | undefined;
  return {
    fov: (2 * Math.atan(sensor.y / 2 / focal)) / DEG,
    physical: { aspect: sensor.x / sensor.y, gate: GATES[Number(cam.m_GateFitMode ?? 0)] ?? "none", shift: [shift?.x ?? 0, shift?.y ?? 0] },
  };
}
