// The brain: drives the output camera from the live virtual camera. Cameras without a parent queue by priority (a
// camera enabled later goes ahead of others of the same priority); when the top one changes, the brain blends to it
// by its blend definitions (a custom blend for the pair, else its default). Timelines put override frames on top
// (two cameras and a weight each frame), which win while they last; a frame with only an incoming camera blends from
// what is under it.
import { CameraBlend, BlendSource, blendCurve, type BlendDefinition } from "./blend";
import type { CineCamera } from "./camera";
import { CameraState } from "./state";
import { LINEAR } from "./curve";

export interface CustomBlend {
  from: string;
  to: string;
  blend: BlendDefinition;
}

/** the name a custom blend uses for any camera */
export const ANY_CAMERA = "**ANY CAMERA**";

interface Frame {
  id: number;
  blend: CameraBlend;
  working: CameraBlend;
  workingSource: BlendSource;
  deltaTime: number;
}

const newFrame = (id: number): Frame => {
  const working = new CameraBlend(null, null, null, 0, 0);
  return { id, blend: new CameraBlend(null, null, null, 0, 0), working, workingSource: new BlendSource(working), deltaTime: 0 };
};

/** the camera a frame blends with where it names none: what the frame under it shows */
function under(f: Frame, u: Frame): CineCamera | null {
  if (u.blend.isComplete) return u.blend.camB;
  f.workingSource.blend = u.working;
  return f.workingSource;
}

export class Brain {
  /** enabled cameras without a parent, top priority first */
  private queue: CineCamera[] = [];
  private frames: Frame[] = [newFrame(0)];
  private nextId = 1;
  private readonly live = new CameraBlend(null, null, null, 0, 0);
  private activePrevious: CineCamera | null = null;
  readonly state = new CameraState();
  customBlends: CustomBlend[] = [];

  constructor(public defaultBlend: BlendDefinition = { style: 1, time: 2 }) {}

  /** a camera became enabled (or its priority changed): it goes ahead of the others of its priority */
  enable(cam: CineCamera): void {
    this.disable(cam);
    if (cam.parent) return;
    let i = 0;
    while (i < this.queue.length && cam.priority < this.queue[i]!.priority) i++;
    this.queue.splice(i, 0, cam);
  }

  disable(cam: CineCamera): void {
    const i = this.queue.indexOf(cam);
    if (i >= 0) this.queue.splice(i, 1);
  }

  get top(): CineCamera | null {
    return this.queue[0] ?? null;
  }

  /** the camera live now (the incoming one of a blend) */
  get activeCamera(): CineCamera | null {
    let c = this.live.camB;
    while (c instanceof BlendSource) c = c.blend.camB;
    return c;
  }

  get isBlending(): boolean {
    return this.live.camA !== null && !this.live.isComplete;
  }

  private lookupBlend(from: CineCamera, to: CineCamera): BlendDefinition {
    const find = (f: string, t: string) => this.customBlends.find((b) => b.from === f && b.to === t)?.blend;
    return find(from.name, to.name) ?? find(ANY_CAMERA, to.name) ?? find(from.name, ANY_CAMERA) ?? this.defaultBlend;
  }

  /** A timeline's frame: blend `a` into `b` by `weightB` (returns its id; pass it back each frame). */
  setOverride(id: number, a: CineCamera | null, b: CineCamera | null, weightB: number, dt: number): number {
    if (id < 0) id = this.nextId++;
    let f = this.frames.find((x, i) => i > 0 && x.id === id);
    if (!f) this.frames.push((f = newFrame(id)));
    f.deltaTime = dt;
    f.blend.set(a, b, LINEAR, 1, weightB);
    return id;
  }

  releaseOverride(id: number): void {
    for (let i = this.frames.length - 1; i > 0; i--) if (this.frames[i]!.id === id) this.frames.splice(i, 1);
  }

  private updateFrame0(dt: number): void {
    const f = this.frames[0]!;
    const active = this.top;
    const outgoing = f.blend.camB;
    if (active !== outgoing) {
      if (active && outgoing && dt >= 0) {
        const def = this.lookupBlend(outgoing, active);
        const curve = blendCurve(def);
        if (curve && def.time > 0) {
          if (f.blend.isComplete) f.blend.camA = outgoing;
          else f.blend.camA = new BlendSource(new CameraBlend(f.blend.camA, f.blend.camB, f.blend.curve, f.blend.duration, f.blend.timeInBlend));
          f.blend.curve = curve;
          f.blend.duration = def.time;
          f.blend.timeInBlend = 0;
        }
      }
      f.blend.camB = active;
    }
    if (f.blend.camA) {
      f.blend.timeInBlend += dt >= 0 ? dt : f.blend.duration;
      if (f.blend.isComplete) f.blend.set(null, f.blend.camB, null, 0, 0);
    }
  }

  /** the frames resolved into the blend that is live */
  private computeLive(): void {
    let lastActive = 0;
    for (let i = 0; i < this.frames.length; i++) {
      const f = this.frames[i]!;
      if (i !== 0 && !f.blend.isValid) continue;
      f.working.copyFrom(f.blend);
      if (i > 0 && !f.blend.isComplete) {
        const u = this.frames[lastActive]!;
        if (!f.working.camA) f.working.camA = under(f, u);
        else if (!f.working.camB) f.working.camB = under(f, u);
      }
      lastActive = i;
    }
    this.live.copyFrom(this.frames[lastActive]!.working);
  }

  /** One frame: `dt` seconds since the last (< 0: a cut, no damping), `now` the clock blend lists hold by. */
  update(dt: number, now: number): CameraState {
    this.updateFrame0(dt);
    this.computeLive();
    const active = this.activeCamera;
    if (active && active !== this.activePrevious) active.transitionFrom(this.activePrevious, dt, now);
    // every queued camera and every override's cameras keep their state current
    for (const c of this.queue) if (c !== active) c.update(dt, now);
    for (let i = 1; i < this.frames.length; i++) this.frames[i]!.blend.update(this.frames[i]!.deltaTime, now);
    this.live.update(dt, now);
    this.activePrevious = active;
    this.state.copy(this.live.state);
    return this.state;
  }
}
