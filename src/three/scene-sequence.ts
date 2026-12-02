// A scene's own sequence (an object of the scene with a director, e.g. the expedition entrance's door opening): its
// timeline played over the objects below it as a cinematic is (cine/timeline.ts on a camera rig of its tree: its
// particles and activations through CinematicVisuals), and its skinned models drawn as units whose bones follow the
// rig's tree. The sequence stands where the scene puts it (its parent's world matrix); before it plays it shows its
// objects as the scene holds them.
import * as THREE from "three";
import type { CinematicData } from "../content/cinematic";
import type { UnitData } from "../content/unit";
import { CameraRig } from "../cine/rig";
import { TimelinePlayer } from "../cine/timeline";
import { CinematicVisuals } from "./cinematic-visuals";
import { buildUnit, type Unit } from "./unit";
import type { UnityEnv } from "./unity-material";

/** Unity space ↔ three.js space (x mirrored) */
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const m = new THREE.Matrix4();
const local = new THREE.Matrix4();

export interface SceneSequenceData {
  cinematic: CinematicData;
  /** the sequence object's parent's world matrix (Unity space, column-major) */
  parent: Float64Array;
  /** its skinned models: unit data and the rig node of the model's root */
  models: { data: UnitData; node: number }[];
}

interface Model {
  unit: Unit;
  holder: THREE.Group;
  /** the rig node of the model's root */
  root: number;
  /** each unit object posed by a rig node: the object and that node */
  bones: { object: THREE.Object3D; node: number }[];
}

export class SceneSequence {
  readonly object3d = new THREE.Group();
  private readonly rig: CameraRig;
  private readonly player: TimelinePlayer | null;
  private readonly visuals: CinematicVisuals | null;
  private readonly models: Model[] = [];
  private time = 0;
  private onEnd: (() => void) | null = null;

  constructor(data: SceneSequenceData, env: UnityEnv) {
    const c = data.cinematic;
    this.rig = new CameraRig(c.rig);
    // the sequence's root where the scene puts it: its parent's world placement on its own local one
    const root = this.rig.nodes[0];
    if (root) {
      local.compose(root.position, root.rotation, root.scale);
      m.fromArray(data.parent).multiply(local).decompose(root.position, root.rotation, root.scale);
    }
    const director = c.directors.find((d) => d.timeline);
    this.player = director ? new TimelinePlayer(director, this.rig, c.clips) : null;
    this.visuals = c.scene ? new CinematicVisuals(c, this.rig, env) : null;
    if (this.visuals) this.object3d.add(this.visuals.arena.object3d);
    const byKey = new Map(c.rig.nodes.map((n, i) => [n.key ?? "", i]));
    for (const { data: d, node } of data.models) {
      const unit = buildUnit(d, env);
      const holder = new THREE.Group();
      holder.matrixAutoUpdate = false;
      holder.add(unit.object3d);
      this.object3d.add(holder);
      const bones = d.nodes.flatMap((n, i) => {
        const k = n.key === undefined ? undefined : byKey.get(n.key);
        const object = unit.object3d.getObjectByName(`n${i}`) ?? (i === 0 ? unit.object3d : undefined);
        return k === undefined || !object ? [] : [{ object, node: k }];
      });
      this.models.push({ unit, holder, root: node, bones });
    }
    this.pose();
  }

  /** the sequence's length (seconds; 0 without a timeline) */
  get duration(): number {
    return this.player?.duration ?? 0;
  }

  /** plays it from its start; `onEnd` once its timeline has run to its end */
  play(onEnd: () => void): void {
    this.time = 0;
    this.onEnd = onEnd;
    this.player?.play();
    this.pose();
    if (!this.player) this.finish();
  }

  /** lets `dt` seconds of its timeline pass (nothing while it does not play) */
  update(dt: number): void {
    const p = this.player;
    if (!p?.playing) return;
    this.time = Math.min(p.duration, this.time + Math.max(0, dt));
    p.evaluate(this.time, dt);
    this.pose();
    if (this.time >= p.duration) this.finish();
  }

  private finish(): void {
    const end = this.onEnd;
    this.onEnd = null;
    end?.();
  }

  /** the rig's tree placed, the particles and meshes on it, the models' bones as its nodes stand */
  private pose(): void {
    this.rig.placeNodes();
    this.visuals?.update(this.time);
    for (const md of this.models) {
      const parent = this.rig.nodes[md.root]?.parent ?? -1;
      // the model's root in its parent's world place (client space); below it each bone as its node stands
      if (parent >= 0) md.holder.matrix.copy(MIRROR).multiply(this.rig.worldMatrix(parent, m)).multiply(MIRROR);
      else md.holder.matrix.identity();
      md.holder.matrixWorldNeedsUpdate = true;
      md.holder.visible = this.rig.activeInHierarchy(md.root);
      for (const b of md.bones) {
        const n = this.rig.nodes[b.node]!;
        b.object.position.set(-n.position.x, n.position.y, n.position.z);
        b.object.quaternion.set(n.rotation.x, -n.rotation.y, -n.rotation.z, n.rotation.w);
        b.object.scale.copy(n.scale);
        b.object.visible = n.active;
      }
    }
  }

  dispose(): void {
    this.player?.stop();
    this.visuals?.dispose();
    for (const md of this.models) md.unit.dispose();
    this.object3d.removeFromParent();
  }
}
