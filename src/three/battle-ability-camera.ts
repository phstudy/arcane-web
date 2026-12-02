// Ability cameras: a sequence's ability camera action films a special ability with a camera rig the sequence spawned
// (one for a caster on each side): the rig for the caster's side is used, the other one switched off. The rig's
// virtual camera goes live in the battle camera's brain (blending from the battle camera by the brain's blend) while
// the action plays. Its source and target markers follow the caster and the target: each stands at the unit's ability
// camera point (else the action's position) and faces the other (on the ground plane when the action says flat) or
// keeps its unit's turn. The camera can look at an override object, and can start where the battle camera stands with
// its zoom limits taken from the battle camera's current field of view.
//
// While it plays, the units between the camera and its subject are hidden (its culling mode): a plane through the
// caster and the target (upright), turned so the camera is behind it and moved along it by the culling offset; or a
// plane facing the way the camera looks through a reference point (an object, the target or the caster) moved the same
// way. Units on the camera's side of it hide (the caster and the target never) and stay hidden until the shot ends.
// Every health bar is hidden while a shot plays and every one shown when it ends (`bars` tells the HUD).
import * as THREE from "three";
import type { CinematicData } from "../content/cinematic";
import type { AbilityCameraCue } from "../battle/sequence";
import { CameraRig } from "../cine/rig";
import { Pose } from "../cine/camera";
import { lookRotation, UP } from "../cine/math";
import type { BattleCamera, FramedUnit } from "./battle-camera";

/** the component on an ability camera rig naming its camera and its source and target markers */
const RIG_COMPONENT = "AbilityCameraActionComponent";

/** how the shot hides the units in front of it */
const Culling = { None: 0, ReferenceObject: 1, SourceTargetPlane: 2, Target: 3, Source: 4 } as const;

const v = new THREE.Vector3();
const plane = new THREE.Plane();
const pa = new THREE.Vector3();
const pb = new THREE.Vector3();
const camAt = new THREE.Vector3();
const camRot = new THREE.Quaternion();
const unitAt = new THREE.Vector3();
const w = new THREE.Vector3();
const dir = new THREE.Vector3();

/** a client-space world pose into the engine's space */
function enginePose(o: THREE.Object3D, pos: THREE.Vector3, rot: THREE.Quaternion): void {
  o.updateWorldMatrix(true, false);
  o.matrixWorld.decompose(pos, rot, v);
  pos.x = -pos.x;
  rot.set(rot.x, -rot.y, -rot.z, rot.w);
}

class Shot {
  private readonly src = new THREE.Vector3();
  private readonly tgt = new THREE.Vector3();
  private readonly srcRot = new THREE.Quaternion();
  private readonly tgtRot = new THREE.Quaternion();
  private readonly override: Pose | null;

  /** the unit models this shot hides */
  readonly hidden = new Set<THREE.Object3D>();

  constructor(
    readonly rig: CameraRig,
    private readonly holder: THREE.Object3D,
    private readonly cue: AbilityCameraCue,
    private readonly nodes: { source: number; target: number },
    private readonly units: () => Iterable<FramedUnit>,
    /** where the output camera is and how it is turned (engine space) */
    private readonly view: () => { position: THREE.Vector3; rotation: THREE.Quaternion },
  ) {
    this.override = cue.lookAtOverride ? new Pose("look at") : null;
  }

  /** a unit's ability camera point (engine space) and its turn, else the action's position */
  private place(unit: THREE.Object3D | null, at: THREE.Vector3 | null, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    const u = unit ? [...this.units()].find((x) => x.model.object3d === unit) : undefined;
    if (u?.model.refs?.abilityCameraPosition(v)) pos.set(-v.x, v.y, v.z);
    else if (at) pos.set(-at.x, at.y, at.z);
    else if (unit) {
      unit.updateWorldMatrix(true, false);
      v.setFromMatrixPosition(unit.matrixWorld);
      pos.set(-v.x, v.y, v.z);
    }
    if (unit) {
      unit.updateWorldMatrix(true, false);
      unit.matrixWorld.decompose(w, rot, v);
      rot.set(rot.x, -rot.y, -rot.z, rot.w);
    }
  }

  prepare(dt: number, aspect: number): void {
    const c = this.cue;
    // the rig stands where the sequence put it
    const root = this.rig.nodes[0]!;
    enginePose(this.holder, root.position, root.rotation);
    this.place(c.source, c.sourcePos, this.src, this.srcRot);
    this.place(c.target, c.targetPos, this.tgt, this.tgtRot);
    this.rig.placeNodes();
    const face = (from: THREE.Vector3, to: THREE.Vector3, out: THREE.Quaternion) => {
      dir.subVectors(to, from);
      if (c.flat) dir.y = 0;
      if (dir.lengthSq() > 1e-12) lookRotation(dir, UP as THREE.Vector3, out);
    };
    if (this.nodes.source >= 0) {
      if (c.sourceLooksAtTarget) face(this.src, this.tgt, this.srcRot);
      this.rig.setWorld(this.nodes.source, this.src, this.srcRot);
    }
    if (this.nodes.target >= 0) {
      if (c.targetLooksAtSource) face(this.tgt, this.src, this.tgtRot);
      this.rig.setWorld(this.nodes.target, this.tgt, this.tgtRot);
    }
    if (this.override && c.lookAtOverride) enginePose(c.lookAtOverride, this.override.position, this.override.rotation);
    this.rig.prepare(dt, aspect);
    this.cull();
  }

  /** hides the units on the camera's side of the shot's culling plane (engine space) */
  private cull(): void {
    const c = this.cue;
    const { position, rotation } = this.view();
    if (c.cullingMode === Culling.SourceTargetPlane) {
      plane.setFromCoplanarPoints(this.src, this.tgt, pa.copy(this.tgt).add(UP));
      if (plane.distanceToPoint(position) > 0) plane.negate();
      pb.copy(this.src).addScaledVector(plane.normal, c.cullingOffset);
      plane.setFromNormalAndCoplanarPoint(pa.copy(plane.normal), pb);
    } else if (c.cullingMode === Culling.ReferenceObject || c.cullingMode === Culling.Target || c.cullingMode === Culling.Source) {
      if (c.cullingMode === Culling.ReferenceObject) {
        if (!c.cullingReference) return;
        c.cullingReference.updateWorldMatrix(true, false);
        pb.setFromMatrixPosition(c.cullingReference.matrixWorld);
        pb.x = -pb.x;
      } else pb.copy(c.cullingMode === Culling.Target ? this.tgt : this.src);
      pa.set(0, 0, 1).applyQuaternion(rotation);
      pb.addScaledVector(pa, c.cullingOffset);
      plane.setFromNormalAndCoplanarPoint(pa, pb);
    } else return;
    for (const u of this.units()) {
      const o = u.model.object3d;
      if (o === c.source || o === c.target || this.hidden.has(o)) continue;
      unitAt.set(-o.position.x, o.position.y, o.position.z);
      if (plane.distanceToPoint(unitAt) > 0) continue;
      this.hidden.add(o);
      o.visible = false;
    }
  }

  /** the hidden units show again */
  restore(): void {
    for (const o of this.hidden) o.visible = true;
    this.hidden.clear();
  }

  get lookAt(): Pose | null {
    return this.override;
  }
}

export class AbilityCameras {
  private readonly shots = new Set<Shot>();

  /** whether an ability camera hides this unit model now (the battle's own visibility must not show it) */
  hides(model: THREE.Object3D): boolean {
    for (const s of this.shots) if (s.hidden.has(model)) return true;
    return false;
  }

  constructor(
    private readonly camera: BattleCamera,
    /** whether the caster stands on the local player's side (its travel direction is positive) */
    private readonly onLocalSide: (unit: THREE.Object3D | null) => boolean,
    /** all health bars hide (a shot starts) or show (the current shot ends) */
    private readonly bars: (hidden: boolean) => void = () => {},
  ) {}

  /** Plays an ability camera cue; null when its rig has no camera. */
  play(cue: AbilityCameraCue): { exit(): void } | null {
    const left = this.onLocalSide(cue.source);
    const chosen = left ? cue.leftCamera : cue.rightCamera;
    const other = left ? cue.rightCamera : cue.leftCamera;
    if (other) other.visible = false;
    const data = chosen?.userData.cinematic as CinematicData | undefined;
    const comp = data?.components.find((c) => c.script === RIG_COMPONENT);
    const vcamNode = (comp?.fields.VirtualCamera as { node?: number } | null | undefined)?.node ?? -1;
    if (!chosen || !data || !comp || vcamNode < 0) return null;
    chosen.visible = true;
    const zoom = cue.applyBattleCameraTransform && cue.fovZoomPercent < 1 && this.camera.currentFov > 0 ? cue.fovZoomPercent : null;
    // the battle camera's zoom limits for the rig's group composer (its current field of view)
    const rigData = zoom === null ? data.rig : { ...data.rig, cameras: data.rig.cameras.map((c) => (c.node === vcamNode && c.kind === "vcam" && c.aim?.kind === "group" ? { ...c, aim: { ...c.aim, minimumFov: (1 - zoom) * this.camera.currentFov, maximumFov: (zoom * -0.25 + 1) * this.camera.currentFov } } : c)) };
    const rig = new CameraRig(rigData, { brain: this.camera.rig.brain, shake: this.camera.shake });
    const node = (k: string) => (comp.fields[k] as { node?: number } | null | undefined)?.node ?? -1;
    const shot = new Shot(rig, chosen, cue, { source: node("Source"), target: node("Target") }, () => this.camera.units(), () => {
      const s = this.camera.rig.brain.state;
      return { position: s.correctedPosition(camAt), rotation: s.finalOrientation(camRot) };
    });
    // one ability camera at a time: a new one ends the last
    for (const s of this.shots) s.restore();
    this.shots.clear();
    this.shots.add(shot);
    this.bars(true);
    const vcam = rig.cameras[data.rig.cameras.findIndex((c) => c.node === vcamNode)];
    if (vcam && shot.lookAt) vcam.lookAt = shot.lookAt;
    if (cue.applyBattleCameraTransform) {
      // the camera starts where the battle camera stands
      shot.prepare(0, 1);
      const battle = this.camera.battleCameraPose();
      if (battle) rig.setWorld(vcamNode, battle.position, battle.rotation);
    }
    this.camera.guests.add(shot);
    return {
      exit: () => {
        this.camera.guests.delete(shot);
        rig.release();
        shot.restore();
        // the current shot's end shows the bars again (one a newer shot replaced does not)
        if (this.shots.delete(shot)) this.bars(false);
      },
    };
  }
}
