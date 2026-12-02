// What a cinematic draws: its prefab's meshes and particle systems (Assets.cinematic's scene: every object built, each
// mesh with its object) in the battle's scene with its light, each mesh placed by its object as the camera rig's tree
// has it this frame (the timeline's animation tracks move the cards and props) and shown while that object is active
// (its activation tracks). A particle system moves with its object too: from where the prefab puts it, by its object's
// move since then (its world-space particles stay behind where they were born, as the emitter draws them).
import * as THREE from "three";
import type { CinematicData } from "../content/cinematic";
import { prefabRest, type CameraRig } from "../cine/rig";
import { buildArena, type Arena } from "./arena";
import type { UnityEnv } from "./unity-material";
import { WorldText } from "./world-text";
import type { ParticleEmitter } from "./particles";
import type { ClipFloat } from "../unity/clip-floats";
import { ClipMaterialValues, MaterialPropertyStack } from "./material-stack";

/** engine space ↔ the client's (mirrored on x) */
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const m = new THREE.Matrix4();

export class CinematicVisuals {
  readonly arena: Arena;
  /** each mesh part and its object's node */
  private readonly parts: { object: THREE.Object3D; node: number }[] = [];
  /** its 3D labels, by their index in the cinematic's texts */
  readonly texts: WorldText[];
  /** each particle system's objects, its object's node and that object's rest placement inverted (client space) */
  private readonly emitters: { object: THREE.Object3D; node: number; restInverse: THREE.Matrix4 }[] = [];
  /** the node whose renderer draws each mesh part and particle system */
  private readonly drawnBy = new Map<THREE.Object3D, number>();
  /** each node's material property stack (over its renderer's materials), made when first asked for */
  private readonly stacks = new Map<number, MaterialPropertyStack>();
  /**
   * each particle system's node and the scene time it last started playing (null: its object is off): a system plays
   * from its start when its object comes on, as a system that plays on awake does
   */
  private readonly playing = new Map<ParticleEmitter, { node: number; since: number | null }>();
  private readonly clockOf = (e: ParticleEmitter): number | null => {
    const p = this.playing.get(e);
    return p && p.since !== null ? this.time - p.since : p ? null : this.time;
  };
  private time = 0;
  /** each node's clip-driven material values (on its stack), made when a clip first drives one */
  private readonly clipMaterials = new Map<number, ClipMaterialValues>();

  constructor(
    data: CinematicData,
    private readonly rig: CameraRig,
    env: UnityEnv,
  ) {
    if (!data.scene) throw new Error("the cinematic has no scene data");
    this.arena = buildArena(data.scene, env);
    const byKey = new Map<string, number>();
    data.rig.nodes.forEach((n, i) => n.key && byKey.set(n.key, i));
    this.texts = (data.texts ?? []).map((t) => new WorldText(t, env));
    for (const t of this.texts) this.arena.object3d.add(t.object3d);
    rig.placeNodes();
    // the particle systems were built where the prefab puts them (its root at its own placement): their rest is the
    // prefab's, not where the rig stands now (a prefab hung under another object stands elsewhere from the start)
    const rest = prefabRest(data.rig);
    const restWorld = (node: number, out: THREE.Matrix4) => out.copy(MIRROR).multiply(rest[node]!).multiply(MIRROR);
    this.arena.object3d.traverse((o) => {
      const system = o.userData.particles as number | undefined;
      const sKey = system === undefined ? undefined : data.scene!.particles[system]?.node;
      const sNode = sKey === undefined ? undefined : byKey.get(sKey);
      if (sNode !== undefined) {
        o.matrixAutoUpdate = false;
        this.emitters.push({ object: o, node: sNode, restInverse: restWorld(sNode, new THREE.Matrix4()).invert() });
        const emitter = o.userData.emitter as ParticleEmitter | undefined;
        if (emitter) this.playing.set(emitter, { node: sNode, since: null });
      }
      const mesh = o.userData.mesh as number | undefined;
      const key = mesh === undefined ? undefined : data.scene!.meshes[mesh]?.node;
      const node = key === undefined ? undefined : byKey.get(key);
      if (node !== undefined) this.parts.push({ object: o, node });
    });
    for (const p of this.parts) this.drawnBy.set(p.object, p.node);
    for (const e of this.emitters) this.drawnBy.set(e.object, e.node);
  }

  /**
   * The material property stack of the renderer at `node` (its meshes and particle systems): what its clips set and
   * what a sequence's material actions set stack on its materials' own values.
   */
  materialsOf(node: number): MaterialPropertyStack {
    let s = this.stacks.get(node);
    if (!s)
      this.stacks.set(
        node,
        (s = new MaterialPropertyStack(this.arena.object3d, (o) => {
          for (let p: THREE.Object3D | null = o; p; p = p.parent) {
            const n = this.drawnBy.get(p);
            if (n !== undefined) return n === node;
          }
          return false;
        })),
      );
    return s;
  }

  /** a node's world placement in the client's space */
  private clientWorld(node: number, out: THREE.Matrix4): THREE.Matrix4 {
    this.rig.worldMatrix(node, m);
    return out.copy(MIRROR).multiply(m).multiply(MIRROR);
  }

  /**
   * Leaves the meshes of the nodes `nodes` to another drawer (an animated model built with its skinning draws them);
   * their particle systems still follow the nodes.
   */
  exclude(nodes: ReadonlySet<number>): void {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i]!;
      if (!nodes.has(p.node)) continue;
      p.object.visible = false;
      this.parts.splice(i, 1);
    }
  }

  /**
   * A float an animation clip drives on the object at `node` (seconds `now` on the scene's clock): its particle
   * systems' emission switch, start colour channel, start speed or a burst's count, or a material property of its
   * renderers (a float or a colour's channel; through the node's material property stack, one entry per property).
   */
  drive(node: number, f: ClipFloat, value: number, now: number): void {
    if (f.kind === "material") return this.driveMaterial(node, f.hash, f.channel, value);
    for (const e of this.emitters) {
      if (e.node !== node) continue;
      const emitter = e.object.userData.emitter as ParticleEmitter | undefined;
      if (!emitter) continue;
      if (f.kind === "emission") emitter.setEmitting(value !== 0, now);
      else if (f.kind === "startColor") emitter.setStartColor(f.which, f.channel, value);
      else if (f.kind === "trailAlpha") emitter.setTrailAlpha(f.which, value);
      else if (f.kind === "startSpeed") emitter.setStartSpeed(value, now);
      else if (f.kind === "burstCount") emitter.setBurstCount(f.index, value, now);
    }
  }

  private driveMaterial(node: number, hash: number, channel: number, value: number): void {
    let values = this.clipMaterials.get(node);
    if (!values)
      this.clipMaterials.set(node, (values = new ClipMaterialValues(this.materialsOf(node), () => [...this.parts, ...this.emitters].flatMap((p) => (p.node === node ? [p.object] : [])))));
    values.set(hash, channel, value);
  }

  /** places and shows the meshes as the rig's tree stands (after its placement this frame); `time` the scene's clock */
  update(time: number): void {
    for (const p of this.parts) {
      const pose = this.rig.poses[p.node]!;
      p.object.visible = pose.active;
      if (!pose.active) continue;
      this.clientWorld(p.node, p.object.matrix);
    }
    for (const t of this.texts) t.update(this.rig.worldMatrix(t.data.node, m), this.rig.poses[t.data.node]!.active);
    for (const e of this.emitters) {
      e.object.visible = this.rig.poses[e.node]!.active;
      this.clientWorld(e.node, e.object.matrix).multiply(e.restInverse);
    }
    for (const p of this.playing.values()) {
      const on = this.rig.poses[p.node]!.active;
      if (!on) p.since = null;
      else p.since ??= time;
    }
    this.time = time;
    this.arena.setTime(time, undefined, this.clockOf);
  }

  dispose(): void {
    for (const t of this.texts) t.dispose();
    this.arena.object3d.removeFromParent();
    this.arena.dispose();
  }
}
