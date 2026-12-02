// The battle's camera: the arena's battle camera prefab run by the camera system (src/cine). Its battle camera aims
// with the battle composer at the tracked units' spawn points; the squad units (unit type 0, either side) are also put
// in its transition target group (radius 1, no weight) while they are tracked (a unit whose death played out is released). At the victory the group's members all weigh 1 and the celebration cameras go
// live (a blend list on the group: hold its first camera, then ease into the second), the scene's brain blending to
// them by its default blend. Every battle camera adds the shared shake (low on a critical hit, or a sequence's own).
// Positions come and go in the client's space (three.js, mirrored on x); the rig computes in the engine's.
import * as THREE from "three";
import type { ArenaCamera } from "../content/arena";
import type { CineRig } from "../content/cinematic";
import { CameraRig } from "../cine/rig";
import { BattleComposer, framingBuffer, setPoint, type BattleFraming } from "../cine/battle-composer";
import { BattleShake } from "../cine/shake";
import { applyCameraState } from "../cine/three";
import type { TargetGroup } from "../cine/target-group";
import { Pose } from "../cine/camera";
import { motion } from "../motion/clock";
import type { Lens } from "../unity/lens";

/** the transition group's member radius the battle camera gives each player unit */
const MEMBER_RADIUS = 1;
/** the battle camera prefab's objects the battle code names */
const VICTORY_ROOT = "Celebration";
const TRANSITION_GROUP = "CM Transition Target Group";

export interface FramedUnit {
  /** the battle unit's id */
  id: number;
  /** spawn point (client space) */
  spawn: THREE.Vector3;
  /** its model (where it stands now, client space) and its parts (where an ability camera frames it) */
  model: { object3d: THREE.Object3D; refs?: { abilityCameraPosition(out: THREE.Vector3): boolean; cinematicPosition(out: THREE.Vector3): boolean } };
  team: number;
  tracked: boolean;
  /** the bootstrap unit's type (0: a squad unit; the transition group takes those, an intro hides type 1) */
  unitType?: number;
  /** its animator (a cinematic triggers its moves) */
  animator?: { setTrigger(name: string): void } | null;
}

/** an arena without the battle camera prefab: its battle camera alone, where the arena data puts it */
function loneBattleCamera(cam: ArenaCamera): CineRig {
  const c = cam.composer;
  const [x, y, z] = cam.position;
  const [qx, qy, qz, qw] = cam.quaternion;
  return {
    // the arena data is in the client's space: back to the engine's
    nodes: [
      { name: "battle_cam", parent: -1, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], active: true },
      { name: "CM vcam - Battle", parent: 0, position: [-x, y, z], rotation: [qx, -qy, -qz, qw], scale: [1, 1, 1], active: true },
    ],
    cameras: [
      {
        kind: "vcam",
        node: 1,
        name: "CM vcam - Battle",
        priority: 100,
        lookAt: 0,
        follow: -1,
        shake: true,
        enabled: true,
        lens: { fov: cam.fov, near: 0.1, far: 5000, dutch: 0 },
        body: null,
        noise: null,
        aim: {
          kind: "battle",
          trackedObjectOffset: [0, 0, 0],
          lookaheadTime: 0,
          horizontalDamping: c.horizontalDamping,
          verticalDamping: c.verticalDamping,
          screenX: c.screenX,
          screenY: c.screenY,
          deadZoneWidth: 0,
          deadZoneHeight: 0,
          softZoneWidth: 0.8,
          softZoneHeight: 0.8,
          biasX: 0,
          biasY: 0,
          groupFramingSize: c.framing,
          frameDamping: c.frameDamping,
          minimumFov: c.minFov,
          maximumFov: c.maxFov,
          focusWeight: c.focusWeight,
          unitHeight: c.unitHeight,
          unitRadius: c.unitRadius,
        },
      },
    ],
    groups: [],
    paths: [],
    carts: [],
    brain: null,
  };
}

export class BattleCamera {
  readonly rig: CameraRig;
  readonly shake = new BattleShake(motion);
  private readonly framing: BattleFraming = framingBuffer();
  private composer: BattleComposer | null = null;
  private readonly group: TargetGroup | null = null;
  /** the player units' poses in the transition group, by unit id */
  private readonly members = new Map<number, Pose>();
  private readonly victoryNode: number;
  private time = 0;
  private first = true;
  /** rigs played into this camera's brain (cinematics): prepared each frame before the brain runs */
  readonly guests = new Set<{ prepare(dt: number, aspect: number): void }>();
  private lastUnits: Iterable<[number, FramedUnit]> = [];

  constructor(
    cam: ArenaCamera,
    private readonly lens: Lens,
  ) {
    this.framing.heightModifier = cam.composer.heightModifier;
    this.rig = new CameraRig(cam.rig?.rig ?? loneBattleCamera(cam), {
          shake: this.shake,
          battleComposer: (c) => {
            if (c.aim?.kind !== "battle") return null;
            this.composer = new BattleComposer(c.aim, () => this.framing);
            return this.composer;
          },
        });
    if (cam.brainBlend) this.rig.brain.defaultBlend = { style: cam.brainBlend.style, time: cam.brainBlend.time, curve: cam.brainBlend.curve };
    const gi = this.rig.nodes.findIndex((n) => n.name === TRANSITION_GROUP);
    this.group = gi >= 0 && cam.rig ? (this.rig.poses[gi] as TargetGroup) : null;
    this.victoryNode = this.rig.nodes.findIndex((n) => n.name === VICTORY_ROOT);
    // the victory cameras wait at the origin, switched off
    if (this.victoryNode >= 0) this.rig.nodes[this.victoryNode]!.active = false;
  }

  /** the field of view the battle composer set last (an ability camera zooms relative to it) */
  get currentFov(): number {
    return this.composer?.currentFov ?? 0;
  }

  /**
   * One frame: the units framed (spawn points of the tracked ones, the focus unit's, the open spawn points), `dt`
   * seconds since the last; puts `camera` where the brain says.
   */
  frame(units: Iterable<[number, FramedUnit]>, open: readonly THREE.Vector3[], focus: FramedUnit | null, dt: number, camera: THREE.PerspectiveCamera, aspect: number): void {
    const f = this.framing;
    let n = 0;
    for (const [id, u] of units) {
      if (u.tracked) setPoint(f.units, n++, -u.spawn.x, u.spawn.y, u.spawn.z);
      if (u.tracked && (u.unitType ?? 0) === 0 && this.group) this.member(id).position.set(-u.model.object3d.position.x, u.model.object3d.position.y, u.model.object3d.position.z);
    }
    f.unitCount = n;
    f.extraCount = open.length;
    for (let i = 0; i < open.length; i++) setPoint(f.extra, i, -open[i]!.x, open[i]!.y, open[i]!.z);
    f.focus = focus ? (f.focus ?? new THREE.Vector3()).set(-focus.spawn.x, focus.spawn.y, focus.spawn.z) : null;
    this.lastUnits = units;
    this.time += Math.max(0, dt);
    for (const g of this.guests) g.prepare(dt, aspect);
    const state = this.rig.update(this.first ? -1 : dt, this.time, aspect);
    this.first = false;
    applyCameraState(state, camera, this.lens, aspect);
  }

  /** the battle camera's own transform (engine space) */
  battleCameraPose(): Pose | null {
    const i = this.rig.data.cameras.findIndex((c) => c.kind === "vcam" && c.aim?.kind === "battle");
    return i >= 0 ? this.rig.poses[this.rig.data.cameras[i]!.node]! : null;
  }

  /** the units framed last */
  *units(): Iterable<FramedUnit> {
    for (const [, u] of this.lastUnits) yield u;
  }

  /** a player unit in the transition group (no weight until the victory) */
  private member(id: number): Pose {
    let p = this.members.get(id);
    if (!p) {
      p = new Pose(`unit ${id}`);
      this.members.set(id, p);
      this.group!.members.push({ target: p, weight: 0, radius: MEMBER_RADIUS });
    }
    return p;
  }

  /** a unit left the battle: out of the group */
  release(id: number): void {
    const p = this.members.get(id);
    if (!p || !this.group) return;
    this.members.delete(id);
    this.group.members = this.group.members.filter((m) => m.target !== p);
  }

  /** the units the victory cameras frame now (the group's members with weight; none before the victory) */
  victoryMembers(): number[] {
    if (!this.group) return [];
    const weighed = new Set(this.group.members.filter((m) => m.weight > 0).map((m) => m.target));
    return [...this.members].filter(([, p]) => weighed.has(p)).map(([id]) => id);
  }

  /** The victory: every group member weighs 1 and the celebration cameras go live. */
  victory(): void {
    if (this.group) for (const m of this.group.members) m.weight = 1;
    if (this.victoryNode >= 0) {
      const n = this.rig.nodes[this.victoryNode]!;
      n.active = true;
    }
  }

  dispose(): void {
    this.shake.dispose();
  }
}
