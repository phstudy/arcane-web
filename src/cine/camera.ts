// Virtual cameras: each computes a camera state every frame through a pipeline of components (a body that places
// it, an aim that turns it, noise), each stage followed by the extensions' hooks (e.g. the battle shake). The state
// starts from the camera's own transform and lens; with a look-at target its point is what the aim frames. A camera
// whose target moves it writes its position / rotation back to its transform, as the engine does.
import * as THREE from "three";
import { CameraState, BlendHint, type LensSettings } from "./state";

/** a transform in the engine's world space, kept current by whoever moves it (a scene, a timeline, a dolly) */
export class Pose {
  readonly position = new THREE.Vector3();
  readonly rotation = new THREE.Quaternion();
  /** off: the object is inactive (a target group skips it; a camera on it is not live) */
  active = true;
  constructor(readonly name = "") {}
}

/** what the brain and blends see of a camera */
export interface CineCamera {
  readonly name: string;
  readonly priority: number;
  /** the manager camera (blend list…) it is a child of: only cameras without one queue for the brain */
  parent: CineCamera | null;
  readonly state: CameraState;
  /** compute this frame's state; dt < 0: no damping (first frame / a cut) */
  update(dt: number, now: number): void;
  /** told when it goes live (from the camera that was live) */
  transitionFrom(from: CineCamera | null, dt: number, now: number): void;
  /** the look-at target a child inherits */
  lookAt?: Pose | TargetGroupLike | null;
  follow?: Pose | null;
}

/** what a group composer needs of a target group */
export interface TargetGroupLike extends Pose {
  readonly isGroup: true;
}

export const Stage = { Body: 0, Aim: 1, Noise: 2, Finalize: 3 } as const;
export type StageId = (typeof Stage)[keyof typeof Stage];

export interface CineComponent {
  readonly stage: StageId;
  /** before any stage (the composers set the look-at point here) */
  prePipeline?(vcam: VirtualCamera, state: CameraState): void;
  mutate(vcam: VirtualCamera, state: CameraState, dt: number): void;
}

export interface CineExtension {
  /** after each stage of a camera's pipeline (also its children's: a parent's extensions apply to them) */
  postStage(vcam: CineCamera, stage: StageId, state: CameraState, dt: number): void;
}

/** A camera placed by its transform (and its body), turned by its aim. */
export class VirtualCamera implements CineCamera {
  parent: CineCamera | null = null;
  readonly state = new CameraState();
  readonly lens: LensSettings;
  readonly components: CineComponent[] = [];
  readonly extensions: CineExtension[] = [];
  /** the previous frame's state is good to damp from */
  previousStateIsValid = false;
  private hasAim = false;
  /** the clock time of the last update: a camera computes its state once a frame however many blends use it */
  private updatedAt = Number.NaN;

  constructor(
    readonly name: string,
    public priority: number,
    /** the camera's own transform (world) */
    readonly transform: Pose,
    lens: Partial<LensSettings> = {},
    private ownLookAt: Pose | null = null,
    private ownFollow: Pose | null = null,
  ) {
    this.lens = { fov: 60, near: 0.1, far: 5000, dutch: 0, aspect: 16 / 9, ...lens };
  }

  /** the look-at target: its own, else its parent's */
  get lookAt(): Pose | null {
    return this.ownLookAt ?? ((this.parent?.lookAt as Pose | null | undefined) ?? null);
  }
  set lookAt(p: Pose | null) {
    this.ownLookAt = p;
  }
  get follow(): Pose | null {
    return this.ownFollow ?? this.parent?.follow ?? null;
  }
  set follow(p: Pose | null) {
    this.ownFollow = p;
  }

  add(c: CineComponent): this {
    this.components.push(c);
    this.components.sort((a, b) => a.stage - b.stage);
    this.hasAim = this.components.some((x) => x.stage === Stage.Aim);
    return this;
  }

  /** the output screen's shape (the lens's aspect) */
  set aspect(a: number) {
    this.lens.aspect = a;
  }

  update(dt: number, now: number): void {
    if (this.updatedAt === now) return;
    this.updatedAt = now;
    this.compute(dt, now);
  }

  /** computes the state now (once-a-frame guard aside) */
  compute(dt: number, _now: number): void {
    if (!this.previousStateIsValid) dt = -1;
    const s = this.state.reset();
    s.rawPosition.copy(this.transform.position);
    s.rawOrientation.copy(this.transform.rotation);
    Object.assign(s.lens, this.lens);
    const target = this.lookAt;
    if (target) s.referenceLookAt.copy(target.position);
    let stage: number = Stage.Body;
    for (const c of this.components) c.prePipeline?.(this, s);
    for (const c of this.components) {
      stage = this.advance(s, dt, stage, c.stage);
      c.mutate(this, s, dt);
    }
    this.advance(s, dt, stage, Stage.Finalize + 1);
    // a target moves the camera: its transform follows
    if (this.follow) this.transform.position.copy(s.rawPosition);
    if (target) this.transform.rotation.copy(s.rawOrientation);
    this.previousStateIsValid = true;
  }

  private advance(s: CameraState, dt: number, stage: number, upTo: number): number {
    while (stage < upTo) {
      if (!this.hasAim && stage === Stage.Aim) s.blendHint |= BlendHint.IgnoreLookAtTarget;
      postStage(this, this, stage as StageId, s, dt);
      stage++;
    }
    return stage;
  }

  transitionFrom(_from: CineCamera | null, dt: number, now: number): void {
    this.update(dt, now);
  }

  /** forget the last frame: the next one starts without damping */
  invalidate(): void {
    this.previousStateIsValid = false;
  }
}

/** runs `cam`'s extensions for a stage of `vcam`'s pipeline, then its parents' */
export function postStage(cam: CineCamera, vcam: CineCamera, stage: StageId, s: CameraState, dt: number): void {
  for (let c: CineCamera | null = cam; c; c = c.parent) {
    const ext = (c as { extensions?: CineExtension[] }).extensions;
    if (ext) for (const e of ext) e.postStage(vcam, stage, s, dt);
  }
}
