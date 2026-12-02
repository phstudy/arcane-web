// The one link between the 2D screens' canvas (view-canvas.ts) and the guide (guide-runner.ts): the canvas tells the
// guide what it drew and asks it about each tap; the guide is set once a session runs. Kept apart so the canvas does
// not import the screens the guide leads to.
import type { LaidOut } from "../ui/layout";
import type { Scene } from "./view-canvas";

/** what the guide needs of a screen's canvas */
export interface GuidedCanvas {
  readonly scene: Scene | undefined;
  readonly laid: readonly (readonly LaidOut[])[];
  invalidate(): void;
}

export interface CanvasGuide {
  /** the canvas drew its scene (its views may have changed) */
  drawn(canvas: GuidedCanvas): void;
  /** a tap at canvas pixel (x, y): true when the guide took it (the screen must not act on it) */
  tap(canvas: GuidedCanvas, x: number, y: number): boolean;
  /** the canvas's screen left */
  left(canvas: GuidedCanvas): void;
}

let current: CanvasGuide | null = null;

/** The session's guide from now on (null: none). */
export function setCanvasGuide(guide: CanvasGuide | null): void {
  current = guide;
}

export const canvasGuide = (): CanvasGuide | null => current;
