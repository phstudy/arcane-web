// The battle's world view: the 3D pieces the battle shows in its scene besides the units, built from the view prefab's
// parts (the target reticle, the spawn point marker with its arrow, the unit ping effect).
//
// - The target reticle stands under the target while selection is allowed and there is a target: at the target's spawn
//   point (lying flat), or centred on the target (its hit position plus the unit's reticle offset, turned to face the
//   camera's side) in an environment that asks for it; scaled by the unit's reticle scale. It moves only when shown,
//   hidden or given a new target, not every frame. Shown from hidden it appears after 0.25 s with a scale punch; a new
//   target while shown punches it again at once.
// - A ping (the effect a tap on an enemy that cannot be targeted plays on the enemies to attack instead) follows its
//   unit while its particles play; a unit's ping starts over when pinged again.
// - Spawn point markers stand on the player's spawn points of the current encounter while a summon is placed: the free
//   ones, or all of them when none is free; their arrows face the camera. A tap picks the shown marker nearest to it
//   within the tap radius.
import * as THREE from "three";
import type { ArenaData } from "../content/arena";
import { punch } from "../motion/ui";
import type { Channel, Tweener } from "../motion/tween";
import { buildArena, type Arena } from "./arena";
import type { UnityEnv } from "./unity-material";

/** the view prefab and the paths of its parts */
export const WORLD_VIEW = { bundle: "ui_view_battleworldview", prefab: "BattleWorldView" } as const;
export const WORLD_PARTS = {
  reticle: "World Space/Target Reticle Root/Scaler/TargetReticle",
  spawnReticle: "World Space/SpawnPoint/SpawnPointReticle",
  arrow: "World Space/SpawnPoint/Arrow",
  ping: "World Space/PingUnit/PingUnitVfx",
} as const;
export type WorldParts = { [K in keyof typeof WORLD_PARTS]: ArenaData | null };

/** where the reticle stands: at the target's spawn point, or centred on the target */
export const ReticleMode = { SpawnPoint: 0, Center: 1 } as const;

/** the reticle's appearance: after this long, with a scale punch (by one × 1.15 over 0.33 s, vibrato 5, elasticity 0.5) */
export const RETICLE_APPEAR_S = 0.25;
const PUNCH = { by: 1.15, duration: 0.33, vibrato: 5, elasticity: 0.5 };
/** the tween's ease (an engine punch eases its legs out, quad, whatever is set) */
const PUNCH_EASE = 15;
/** a spawn point marker is picked by a tap this close (pixels of a 1080-pixel-high screen) */
export const SPAWN_TAP_RADIUS = 100;

/** an object's scale as tween numbers */
const scaleChannel: Channel<THREE.Object3D> = {
  size: 3,
  get: (o, out) => {
    out[0] = o.scale.x;
    out[1] = o.scale.y;
    out[2] = o.scale.z;
  },
  set: (o, v) => void o.scale.set(v[0]!, v[1]!, v[2]!),
};

/** the centred reticle's rotation: Euler (90, 90, 0) in the engine's order (z, x, y), mirrored into the scene's space */
const CENTER_ROTATION = (() => {
  const d = Math.PI / 2;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(d, d, 0, "YXZ"));
  return new THREE.Quaternion(q.x, -q.y, -q.z, q.w);
})();

/** what the reticle is put on: where it stands (scene space) and its scale */
export interface ReticleAt {
  position: THREE.Vector3;
  scale: number;
}

interface Ping {
  arena: Arena;
  group: THREE.Group;
  unit: number;
  t: number;
}

interface SpawnMarker {
  group: THREE.Group;
  arrow: THREE.Object3D | null;
  team: number;
  index: number;
  occupied: boolean;
}

/** the parts' arenas built once, disposed with the view */
export class BattleWorld {
  readonly object3d = new THREE.Group();
  private readonly root = new THREE.Group();
  private readonly scaler = new THREE.Group();
  private readonly owned: Arena[] = [];
  private readonly tween: Tweener<THREE.Object3D>;
  private show = false;
  private target: number | null = null;
  private mode: number = ReticleMode.SpawnPoint;
  private readonly pings: Ping[] = [];
  private readonly freePings: Ping[] = [];
  private readonly pingEnds: number;
  private markers: SpawnMarker[] = [];
  private markersShown = false;
  private hidden = false;
  /** seconds until the reticle shows (it shows as its punch starts playing, after the delay); null: not waiting */
  private appearIn: number | null = null;

  constructor(
    private readonly parts: WorldParts,
    private readonly env: UnityEnv,
  ) {
    this.object3d.name = "battle world view";
    this.root.name = "Target Reticle Root";
    this.scaler.name = "Scaler";
    this.root.add(this.scaler);
    this.root.visible = false;
    this.object3d.add(this.root);
    if (parts.reticle) this.scaler.add(this.build(parts.reticle).object3d);
    this.tween = punch(this.scaler, scaleChannel, [PUNCH.by, PUNCH.by, PUNCH.by], PUNCH.duration, PUNCH.vibrato, PUNCH.elasticity).setEase(PUNCH_EASE).setAutoKill(false);
    this.tween.pause();
    this.pingEnds = (parts.ping?.particles ?? []).reduce((m, p) => Math.max(m, p.looping ? Infinity : p.delay + p.duration + p.lifetime[1]), 0);
  }

  private build(data: ArenaData): Arena {
    const a = buildArena(data, this.env);
    this.owned.push(a);
    return a;
  }

  /** whether the reticle is shown now (for tests) */
  get reticleShown(): boolean {
    return this.root.visible && !this.hidden;
  }

  /** where the reticle stands and its scale (for tests) */
  get reticlePlace(): { position: THREE.Vector3; scale: number; mode: number } {
    return { position: this.root.position.clone(), scale: this.scaler.scale.x, mode: this.mode };
  }

  setMode(mode: number): void {
    this.mode = mode;
  }

  get reticleMode(): number {
    return this.mode;
  }

  /**
   * Shows or hides the reticle (selection allowed), with the target it is on (null: none). `at` tells where a unit's
   * reticle stands in the current mode. A changed target punches the reticle if it is already shown.
   */
  setReticle(show: boolean, target: number | null, at: (unit: number, mode: number) => ReticleAt | null): void {
    if (show === this.show && target === this.target) return;
    const select = target !== this.target;
    this.show = show;
    this.target = target;
    const place = target === null ? null : at(target, this.mode);
    if (!show || !place) {
      this.tween.goto(0, false);
      this.root.visible = false;
      this.appearIn = null;
      return;
    }
    this.scaler.scale.setScalar(place.scale);
    this.root.position.copy(place.position);
    if (this.mode === ReticleMode.Center) this.root.quaternion.copy(CENTER_ROTATION);
    else this.root.quaternion.identity();
    if (this.root.visible) {
      if (select) {
        this.tween.restart();
        this.tween.goto(0, true); // at once: the delay only counts when it appears
      }
    } else {
      this.tween.setDelay(RETICLE_APPEAR_S);
      this.tween.restart();
      this.appearIn = RETICLE_APPEAR_S;
    }
  }

  /** Hides everything (the battle ended); nothing shows again. */
  hideAll(): void {
    this.hidden = true;
    this.object3d.visible = false;
  }

  /** Plays a unit's ping (again from its start when it is already playing). */
  ping(unit: number, position: THREE.Vector3): void {
    if (!this.parts.ping) return;
    let p = this.pings.find((x) => x.unit === unit);
    if (!p) {
      p = this.freePings.pop() ?? this.newPing();
      p.unit = unit;
      this.pings.push(p);
      this.object3d.add(p.group);
    }
    p.t = 0;
    p.arena.setTime(0);
    p.group.position.copy(position);
  }

  private newPing(): Ping {
    const arena = this.build(this.parts.ping!);
    const group = new THREE.Group();
    group.name = "PingUnit";
    group.add(arena.object3d);
    return { arena, group, unit: -1, t: 0 };
  }

  /** the units whose pings play (for tests) */
  get pinged(): number[] {
    return this.pings.map((p) => p.unit);
  }

  /** Stops a unit's ping (the unit went). */
  stopPing(unit: number): void {
    const i = this.pings.findIndex((p) => p.unit === unit);
    if (i >= 0) this.release(i);
  }

  private release(i: number): void {
    const [p] = this.pings.splice(i, 1);
    p!.group.removeFromParent();
    this.freePings.push(p!);
  }

  /** The player's spawn points of the encounter (scene space, in spawn index order): their markers, hidden. */
  setSpawnPoints(team: number, points: readonly THREE.Vector3[]): void {
    for (const m of this.markers) m.group.removeFromParent();
    this.markers = points.map((p, index) => {
      const group = new THREE.Group();
      group.name = "SpawnPoint";
      group.position.copy(p);
      group.visible = false;
      if (this.parts.spawnReticle) group.add(this.build(this.parts.spawnReticle).object3d);
      let arrow: THREE.Object3D | null = null;
      if (this.parts.arrow) {
        arrow = this.build(this.parts.arrow).object3d;
        group.add(arrow);
        // its meshes face the camera about the arrow's own place (billboard), each keeping its offset and scale
        for (const c of arrow.children) {
          const pos = new THREE.Vector3();
          const scale = new THREE.Vector3();
          c.matrix.decompose(pos, new THREE.Quaternion(), scale);
          c.userData.billboard = { pos, scale };
        }
      }
      this.object3d.add(group);
      return { group, arrow, team, index, occupied: false };
    });
    this.applyMarkers();
  }

  /** Marks the spawn point a unit of `team` stands on (its spawn index) taken or free. */
  setOccupied(team: number, index: number, occupied: boolean): void {
    const m = this.markers.find((x) => x.team === team && x.index === index);
    if (!m || m.occupied === occupied) return;
    m.occupied = occupied;
    this.applyMarkers();
  }

  /** Shows the spawn point markers (a summon is being placed) or hides them. */
  showSpawnPoints(show: boolean): void {
    if (show === this.markersShown) return;
    this.markersShown = show;
    this.applyMarkers();
  }

  private applyMarkers(): void {
    const anyFree = this.markers.some((m) => !m.occupied);
    for (const m of this.markers) m.group.visible = this.markersShown && (!m.occupied || !anyFree);
  }

  /** the spawn indexes whose markers show (for tests) */
  get shownSpawnPoints(): number[] {
    return this.markers.filter((m) => m.group.visible).map((m) => m.index);
  }

  /** The spawn index of the shown marker nearest a canvas pixel within `radius` pixels (in front of the camera), or -1. */
  spawnPointAt(x: number, y: number, width: number, height: number, camera: THREE.Camera, radius: number): number {
    let best = -1;
    let bestD = Infinity;
    const v = new THREE.Vector3();
    for (const m of this.markers) {
      if (!m.group.visible) continue;
      v.copy(m.group.position).project(camera);
      if (v.z > 1) continue;
      const d = Math.hypot(((v.x + 1) / 2) * width - x, ((1 - v.y) / 2) * height - y);
      if (d <= radius && d < bestD) {
        bestD = d;
        best = m.index;
      }
    }
    return best;
  }

  /** Lets `dt` seconds of battle time pass: the punch, the pings (following `positionOf` their units), the arrows. */
  tick(dt: number, camera: THREE.Camera, positionOf: (unit: number) => THREE.Vector3 | null): void {
    this.tween.update(dt);
    if (this.appearIn !== null) {
      this.appearIn -= dt;
      if (this.appearIn <= 0) {
        this.appearIn = null;
        this.root.visible = true;
      }
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i]!;
      p.t += dt;
      const at = positionOf(p.unit);
      if (p.t >= this.pingEnds || !at) {
        this.release(i);
        continue;
      }
      p.group.position.copy(at);
      p.arena.setTime(p.t);
    }
    if (this.markersShown) this.faceCamera(camera);
  }

  private faceCamera(camera: THREE.Camera): void {
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
    for (const marker of this.markers) {
      if (!marker.group.visible || !marker.arrow) continue;
      for (const c of marker.arrow.children) {
        const b = c.userData.billboard as { pos: THREE.Vector3; scale: THREE.Vector3 } | undefined;
        if (!b) continue;
        const world = b.pos.clone().add(marker.group.position);
        // +z toward the camera with the camera's up, then turned half round its own z
        m.lookAt(eye, world, up);
        q.setFromRotationMatrix(m).multiply(flip);
        c.matrix.compose(b.pos, q, b.scale);
      }
    }
  }

  dispose(): void {
    for (const a of this.owned) a.dispose();
    this.object3d.removeFromParent();
  }
}
