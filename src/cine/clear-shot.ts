// A camera that shows the best of its child cameras: the first active child of the highest shot quality, a higher
// priority winning among equals (the live child kept on a tie); a change of child blends by the camera's own blend
// definitions (its default, or a custom blend for the pair). Shot quality only falls when something hides the target
// (the collider extension); none is applied here, so every child is of the same quality.
import { CameraBlend, BlendSource, StaticPoint, blendCurve, type BlendDefinition } from "./blend";
import { postStage, Stage, type CineCamera, type CineExtension, type Pose } from "./camera";
import { CameraState } from "./state";

export class ClearShotCamera implements CineCamera {
  parent: CineCamera | null = null;
  readonly state = new CameraState();
  readonly extensions: CineExtension[] = [];
  /** the child cameras and whether each one's object is active */
  children: { camera: CineCamera; active: () => boolean }[] = [];
  private live: CineCamera | null = null;
  private blend: CameraBlend | null = null;
  private transitioningFrom: CineCamera | null = null;
  private previousStateIsValid = false;
  private updatedAt = Number.NaN;

  constructor(
    readonly name: string,
    public priority: number,
    public defaultBlend: BlendDefinition,
    public lookAt: Pose | null = null,
    public follow: Pose | null = null,
  ) {}

  get liveChild(): CineCamera | null {
    return this.live;
  }

  transitionFrom(from: CineCamera | null, dt: number, now: number): void {
    this.transitioningFrom = from;
    this.updatedAt = now;
    this.compute(dt, now);
  }

  update(dt: number, now: number): void {
    if (this.updatedAt === now) return;
    this.updatedAt = now;
    this.compute(dt, now);
  }

  private choose(): CineCamera | null {
    let best = this.live && this.children.find((c) => c.camera === this.live)?.active() ? this.live : null;
    for (const c of this.children) if (c.active() && (!best || c.camera.priority > best.priority)) best = c.camera;
    return best;
  }

  private compute(dt: number, now: number): void {
    if (!this.previousStateIsValid) dt = -1;
    const previous = this.live;
    this.live = this.choose();
    if (this.live && previous !== this.live) {
      this.live.transitionFrom(previous, dt, now);
      if (previous) this.blend = this.createBlend(previous, this.live);
    }
    if (this.blend) {
      this.blend.timeInBlend += dt >= 0 ? dt : this.blend.duration;
      if (this.blend.isComplete) this.blend = null;
    }
    if (this.blend) {
      this.blend.update(dt, now);
      this.state.copy(this.blend.state);
    } else if (this.live) {
      if (this.transitioningFrom) this.live.transitionFrom(this.transitioningFrom, dt, now);
      else this.live.update(dt, now);
      this.state.copy(this.live.state);
    }
    this.transitioningFrom = null;
    postStage(this, this, Stage.Finalize, this.state, dt);
    this.previousStateIsValid = true;
  }

  private createBlend(a: CineCamera, b: CineCamera): CameraBlend | null {
    const def = this.defaultBlend;
    const curve = blendCurve(def);
    if (!curve || def.time <= 0) return null;
    const active = this.blend;
    const from = active ? (active.uses(b) ? new StaticPoint(active.state, "Mid-Blend") : new BlendSource(active)) : a;
    return new CameraBlend(from, b, curve, def.time, 0);
  }
}
