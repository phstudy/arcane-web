// Camera blends: how one camera hands over to another over time, by a blend definition (a style's curve and a time)
// or a curve of its own. A blend is itself a camera (a blend source) so a new blend can start from a blend in progress.
import { clamp01 } from "./math";
import { EASE_IN_OUT, evalKeys, LINEAR, unitCurve, type CurveKeys } from "./curve";
import { CameraState, lerpState } from "./state";
import type { CineCamera } from "./camera";

export const BlendStyle = { Cut: 0, EaseInOut: 1, EaseIn: 2, EaseOut: 3, HardIn: 4, HardOut: 5, Linear: 6, Custom: 7 } as const;

export interface BlendDefinition {
  style: number;
  /** seconds */
  time: number;
  /** a custom style's curve */
  curve?: CurveKeys | null;
}

/** the styles' curves (from 0 to 1 over the blend), as the camera system builds them */
const STYLE_CURVES: (CurveKeys | null)[] = [null, EASE_IN_OUT, unitCurve(1.4, 0), unitCurve(0, 1.4), unitCurve(0, 3), unitCurve(3, 0), LINEAR];

/** a blend definition's curve: null for a cut */
export function blendCurve(def: BlendDefinition): CurveKeys | null {
  if (def.style === BlendStyle.Custom) return def.curve && def.curve.length >= 8 ? def.curve : EASE_IN_OUT;
  return STYLE_CURVES[def.style] ?? null;
}

/** a definition from its serialized form */
export const blendDefinition = (d: { m_Style?: number; m_Time?: number; m_CustomCurve?: CurveKeys } | undefined): BlendDefinition => ({
  style: Number(d?.m_Style ?? 0),
  time: Number(d?.m_Time ?? 0),
  curve: d?.m_CustomCurve ?? null,
});

/** The blend from camera A to camera B: `timeInBlend` of `duration` seconds along its curve. */
export class CameraBlend {
  constructor(
    public camA: CineCamera | null,
    public camB: CineCamera | null,
    public curve: CurveKeys | null,
    public duration: number,
    public timeInBlend: number,
  ) {}

  private readonly mixed = new CameraState();

  get weight(): number {
    if (!this.curve || this.curve.length < 8 || this.isComplete) return 1;
    return clamp01(evalKeys(this.curve, this.timeInBlend / this.duration));
  }

  get isValid(): boolean {
    return this.camA !== null || this.camB !== null;
  }

  get isComplete(): boolean {
    return this.timeInBlend >= this.duration || !this.isValid;
  }

  uses(cam: CineCamera | null): boolean {
    if (!cam) return false;
    if (cam === this.camA || cam === this.camB) return true;
    if (this.camA instanceof BlendSource && this.camA.blend.uses(cam)) return true;
    return this.camB instanceof BlendSource && this.camB.blend.uses(cam);
  }

  set(a: CineCamera | null, b: CineCamera | null, curve: CurveKeys | null, duration: number, time: number): this {
    this.camA = a;
    this.camB = b;
    this.curve = curve;
    this.duration = duration;
    this.timeInBlend = time;
    return this;
  }

  copyFrom(o: CameraBlend): this {
    return this.set(o.camA, o.camB, o.curve, o.duration, o.timeInBlend);
  }

  update(dt: number, now: number): void {
    this.camA?.update(dt, now);
    this.camB?.update(dt, now);
  }

  get state(): CameraState {
    const a = this.camA;
    const b = this.camB;
    if (!a) return b ? b.state : DEFAULT_STATE;
    if (!b) return a.state;
    return lerpState(a.state, b.state, this.weight, this.mixed);
  }
}

const DEFAULT_STATE = new CameraState();

/** A blend in progress standing in for a camera (a new blend can start from it). */
export class BlendSource implements CineCamera {
  readonly name = "Mid-Blend";
  readonly priority = 0;
  parent = null;
  private readonly own = new CameraState();
  constructor(public blend: CameraBlend) {}
  get state(): CameraState {
    return this.own;
  }
  update(dt: number, now: number): void {
    this.blend.update(dt, now);
    this.own.copy(this.blend.state);
  }
  transitionFrom(): void {}
}

/** A camera that stays where a state put it. */
export class StaticPoint implements CineCamera {
  readonly priority = 0;
  parent = null;
  readonly state = new CameraState();
  constructor(
    s: CameraState,
    readonly name: string,
  ) {
    this.state.copy(s);
  }
  update(): void {}
  transitionFrom(): void {}
}
