// Which unit a tap or a hold on the battlefield is on. Each unit has a touch point: its references' hit position
// (raised by its long-press offset for a hold), in the references' node's space. Its touch area says how far a screen
// point is from it: by default the plain screen distance to the projected touch point; a "point" area moves the point
// by a scene offset; a "capsule" area measures to the nearer of its two ends (scene offsets from the touch point). The
// distance is divided by the area's scale. The nearest unit within the radius wins; the radius is given for a
// 1920-pixel-wide screen and scales with the screen's width (a negative radius takes any distance).

/** the reference width the touch radii are given for */
export const TOUCH_REFERENCE_WIDTH = 1920;
/** the radius of a tap on a unit (casting targets, the guide's "tap this unit") */
export const UNIT_TAP_RADIUS = 100;
/** the radius of a hold on a unit (the unit detail popup) */
export const UNIT_HOLD_RADIUS = 150;

export const enum TouchAreaType {
  Legacy = 0,
  Point = 1,
  Capsule = 2,
}

/** a unit's touch area as its prefab gives it; `center` and `end` are scene offsets (three.js space) */
export interface TouchArea {
  type: number;
  center: readonly [number, number, number];
  end: readonly [number, number, number];
  scale: number;
}

type V3 = readonly [number, number, number];
type At = { x: number; y: number };

/** a touch radius in pixels of a screen `width` pixels wide */
export const touchRadius = (radius: number, width: number): number => (radius / TOUCH_REFERENCE_WIDTH) * width;

/**
 * How far screen point `at` is from a unit whose touch point is `point` (scene space), by its `area`; `project` gives
 * a scene point's screen pixel (null: behind the camera, never touched).
 */
export function touchDistance(at: At, point: V3, area: TouchArea | undefined, project: (p: V3) => At | null): number {
  const dist = (p: V3): number => {
    const s = project(p);
    return s ? Math.hypot(s.x - at.x, s.y - at.y) : Infinity;
  };
  if (!area || area.type === TouchAreaType.Legacy) return dist(point);
  const plus = (o: V3): V3 => [point[0] + o[0], point[1] + o[1], point[2] + o[2]];
  const d = area.type === TouchAreaType.Capsule ? Math.min(dist(plus(area.center)), dist(plus(area.end))) : dist(plus(area.center));
  return d / area.scale;
}

/** The unit nearest by `distance` within `radius` (pixels; negative: any), or null. */
export function nearestTouched<T>(units: Iterable<T>, radius: number, distance: (u: T) => number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const u of units) {
    const d = distance(u);
    if ((radius < 0 || d <= radius) && d < bestD) {
      bestD = d;
      best = u;
    }
  }
  return best;
}
