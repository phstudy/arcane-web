// A camera that plays its child cameras one after another: each instruction holds its camera for a time, then blends
// to the next by the instruction's blend; the last one stays. It starts over each time it goes live.
import { CameraBlend, BlendSource, StaticPoint, blendCurve, type BlendDefinition } from "./blend";
import { postStage, Stage, type CineCamera, type CineExtension, type Pose } from "./camera";
import { CameraState } from "./state";

export interface BlendListInstruction {
  camera: CineCamera;
  /** seconds */
  hold: number;
  blend: BlendDefinition;
}

export class BlendListCamera implements CineCamera {
  parent: CineCamera | null = null;
  readonly state = new CameraState();
  readonly extensions: CineExtension[] = [];
  instructions: BlendListInstruction[] = [];
  private activationTime = -1;
  private current = -1;
  private live: CineCamera | null = null;
  private blend: CameraBlend | null = null;
  private transitioningFrom: CineCamera | null = null;
  previousStateIsValid = false;

  constructor(
    readonly name: string,
    public priority: number,
    public lookAt: Pose | null = null,
    public follow: Pose | null = null,
  ) {}

  /** the child camera live now */
  get liveChild(): CineCamera | null {
    return this.live;
  }

  transitionFrom(from: CineCamera | null, dt: number, now: number): void {
    this.activationTime = now;
    this.current = -1;
    this.live = null;
    this.blend = null;
    this.transitioningFrom = from;
    this.updatedAt = now;
    this.compute(dt, now);
  }

  private advance(now: number): void {
    const list = this.instructions;
    if (!list.length || this.activationTime < 0) {
      this.activationTime = -1;
      this.current = -1;
      this.blend = null;
    } else if (this.current >= list.length - 1) this.current = list.length - 1;
    else if (this.current < 0) {
      this.activationTime = now;
      this.current = 0;
    } else if (now - this.activationTime > Math.max(0, list[this.current]!.hold)) {
      this.activationTime = now;
      this.current++;
    }
  }

  /** the clock time of the last update (once a frame) */
  private updatedAt = Number.NaN;

  update(dt: number, now: number): void {
    if (this.updatedAt === now) return;
    this.updatedAt = now;
    this.compute(dt, now);
  }

  private compute(dt: number, now: number): void {
    if (!this.previousStateIsValid) dt = -1;
    this.advance(now);
    const best = this.current >= 0 ? (this.instructions[this.current]?.camera ?? null) : null;
    if (best) {
      const previous = this.live;
      this.live = best;
      if (previous !== best) {
        best.transitionFrom(previous, dt, now);
        if (previous && this.current > 0) this.blend = this.createBlend(previous, best, this.instructions[this.current]!.blend);
      }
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

  private createBlend(a: CineCamera | null, b: CineCamera, def: BlendDefinition): CameraBlend | null {
    const curve = blendCurve(def);
    if (!curve || def.time <= 0) return null;
    const active = this.blend;
    if (active) a = active.uses(b) ? new StaticPoint(active.state, "Mid-Blend") : new BlendSource(active);
    else if (!a) a = new StaticPoint(this.state, "(none)");
    return new CameraBlend(a, b, curve, def.time, 0);
  }
}
