// Rewards flying to their counters (the views' particle fly-up): a UI particle system that sets off from where the item
// was shown, its particles pulled by a force field standing at the counter and killed by the trigger box around it.
// A fly-up of `count` items emits a number of particles that grows with the count (one each up to 100, then slowly),
// in bursts spread over a short time; the system is turned so that its up axis points at the counter. Its particles
// show the flying item's icon (`texture`; none: the material's own). The header (`hudFlyTo`) sends an item to its
// counter (its icon flying), or to the generic inventory when the header shows none for it; the pack opening sends
// its revealed items to its own counters or to the card's shard bar.
import type { ArenaParticles, ParticleBurst, ParticleRun } from "../content/particles";
import type { LaidOut } from "../ui/layout";
import { motionNow } from "../motion/clock";
import { refNode, type ImageRef, type UiNode, type UiOf } from "../ui/tree";

/** seconds a fly-up's particles are emitted over */
export const PARTICLE_DURATION = 0.3;
/** at most this many fly-ups at once in the header */
export const MAX_FLYUPS = 8;
/** the fly-up script's field naming its force field's object */
const FIELD_REF = "_forceFieldRectTransform";

/**
 * The emission of a fly-up of `count` items: `n` particles (the count up to 100, beyond it 100 plus log base 1.1 of the
 * excess), in `b` bursts (the rounded log base 5 of n, at least 1) evenly over PARTICLE_DURATION, each burst one
 * particle at a time at even intervals over its share (the first takes the remainder too).
 */
export function flyupBursts(count: number): { n: number; bursts: ParticleBurst[] } {
  if (count < 1) return { n: 0, bursts: [] };
  const n = count > 100 ? Math.trunc(Math.log(count - 100) / Math.log(1.1)) + 100 : count;
  const b = Math.max(1, Math.trunc(Math.log(n) / Math.log(5) + 0.5));
  const per = Math.trunc(n / b);
  const share = PARTICLE_DURATION / b;
  const rem = n - Math.trunc(n / per) * per;
  const bursts: ParticleBurst[] = [];
  for (let i = 0; i < b; i++) bursts.push({ time: share * i, count: 1, cycles: i === 0 ? per + rem : per, interval: share / per });
  return { n, bursts };
}

/** the system as the fly-up configures it for `count` items */
export function flyupSystem(base: ArenaParticles, count: number): ArenaParticles {
  const { n, bursts } = flyupBursts(count);
  return { ...base, bursts, maxParticles: n, duration: PARTICLE_DURATION, delay: 0, looping: false, prewarm: false };
}

type Point = { x: number; y: number };
type Particles = UiOf<"Particles">;

/**
 * The rotation (degrees, counter-clockwise) that turns a system at `from` so that its up axis points at `to` (screen
 * pixels, y down): the angle of the way there, wrapped to [0, 360), less a quarter turn.
 */
export function towards(from: Point, to: Point): number {
  let a = Math.atan2(-(to.y - from.y), to.x - from.x);
  if (a < 0) a += 2 * Math.PI;
  return ((a - Math.PI / 2) * 180) / Math.PI;
}

/** where a node's pivot is drawn (screen pixels) */
export function pivotOf(l: LaidOut): Point {
  const r = l.node.rect;
  const [a, b, c, d, e, f] = l.matrix;
  const px = (r?.pivot.x ?? 0.5) * l.size.w;
  const py = (1 - (r?.pivot.y ?? 0.5)) * l.size.h;
  return { x: a * px + c * py + e, y: b * px + d * py + f };
}

/** moves a node so its pivot is drawn at `to`, as its parent was last drawn */
function moveTo(node: UiNode, laid: ReadonlyMap<UiNode, LaidOut>, parent: UiNode | undefined, to: Point): void {
  const now = laid.get(node);
  const pl = parent && laid.get(parent);
  const rect = node.rect;
  if (!now || !pl || !rect) return;
  const at = pivotOf(now);
  const [a, b, c, d] = pl.matrix;
  const det = a * d - b * c;
  if (!det) return;
  const dx = to.x - at.x;
  const dy = to.y - at.y;
  rect.anchoredPosition = { x: rect.anchoredPosition.x + (d * dx - c * dy) / det, y: rect.anchoredPosition.y - (-b * dx + a * dy) / det };
}

/** One fly-up: its particle system's node (with the fly-up script) and its force field's object below the same root. */
export class ParticleFlyup {
  readonly particles: Particles;
  private readonly base: ArenaParticles;
  readonly field: UiNode | undefined;

  constructor(
    /** the system's node */
    readonly node: UiNode,
    /** the copy or view its field reference is looked up in */
    readonly root: UiNode,
  ) {
    const p = node.components.find((c): c is Particles => c.kind === "Particles");
    if (!p) throw new Error(`${node.name}: no particle system`);
    this.particles = p;
    this.base = p.system;
    this.field = refNode(root, node, FIELD_REF);
  }

  /** its particles are still flying */
  get playing(): boolean {
    const at = this.particles.playedAt;
    if (at === undefined) return false;
    const life = Math.max(this.base.lifetime[0], this.base.lifetime[1]);
    return motionNow() - at < PARTICLE_DURATION + life;
  }

  /**
   * Flies `count` particles from `source` to `target` (screen pixels, y down) as the view was last drawn (`laid`, its
   * nodes' layouts; `parents`, each node's parent): the system set off at the source and turned toward the target, the
   * force field and its trigger box at the target; its particles show `texture` (none: the material's own).
   */
  flyTo(target: Point, source: Point, count: number, laid: ReadonlyMap<UiNode, LaidOut>, parents: ReadonlyMap<UiNode, UiNode>, texture?: ImageRef): void {
    moveTo(this.node, laid, parents.get(this.node), source);
    if (this.field) moveTo(this.field, laid, parents.get(this.field), target);
    const turn = towards(source, target);
    this.node.rotZ = turn;
    const p = this.particles;
    p.system = flyupSystem(this.base, count);
    p.run = this.run(target, source, turn, laid);
    if (texture) p.texture = texture;
    else delete p.texture;
    p.playedAt = motionNow();
    p.stoppedAt = undefined;
  }

  /** The fly-up ends now: no more particles (and back to the material's own texture). */
  stop(): void {
    const p = this.particles;
    p.playedAt = undefined;
    p.stoppedAt = undefined;
    p.run = undefined;
    delete p.texture;
    p.system = { ...this.base, rate: 0, bursts: [] };
  }

  /** the force field and its trigger box in the system's space (its units, y up, turned by `turn`) */
  private run(target: Point, source: Point, turn: number, laid: ReadonlyMap<UiNode, LaidOut>): ParticleRun {
    const own = laid.get(this.node);
    const unit = (own?.scale ?? 1) * this.particles.scale;
    const rad = (-turn * Math.PI) / 180;
    // the way to the target in canvas units (y up), turned into the system's axes
    const wx = (target.x - source.x) / unit;
    const wy = -(target.y - source.y) / unit;
    const position: [number, number, number] = [wx * Math.cos(rad) - wy * Math.sin(rad), wx * Math.sin(rad) + wy * Math.cos(rad), 0];
    // the field's axes are the canvas's: in the system's space they are turned back by the system's turn
    const rotation: [number, number, number, number] = [0, 0, Math.sin(rad / 2), Math.cos(rad / 2)];
    const f = this.field?.components.find((c): c is UiOf<"ForceField"> => c.kind === "ForceField" && c.enabled);
    const scale = this.particles.scale;
    const fields = f ? [{ shape: f.shape, startRange: f.startRange / scale, endRange: f.endRange / scale, length: f.length / scale, gravity: f.gravity, gravityFocus: f.gravityFocus, drag: f.drag, position, rotation }] : [];
    // the trigger: the 2D box below the field, when the system reacts to entering or being inside it (its script kills)
    const trig = this.base.trigger;
    const box = this.field ? colliderBelow(this.field) : undefined;
    const trigger = box && trig && (trig.enter !== 0 || trig.inside !== 0) ? { position, half: [box.size.x / 2 / scale, box.size.y / 2 / scale] as [number, number], rotation } : null;
    return { fields, trigger };
  }
}

function colliderBelow(n: UiNode): UiOf<"Collider2D"> | undefined {
  for (const c of n.components) if (c.kind === "Collider2D" && c.enabled) return c;
  for (const ch of n.children) {
    const hit = colliderBelow(ch);
    if (hit) return hit;
  }
  return undefined;
}

/** each node's layout and parent, from a tree's last layout */
export function layoutMaps(root: UiNode, laid: readonly LaidOut[]): { laid: Map<UiNode, LaidOut>; parents: Map<UiNode, UiNode> } {
  const byNode = new Map(laid.map((l) => [l.node, l] as const));
  const parents = new Map<UiNode, UiNode>();
  const walk = (n: UiNode) => {
    for (const c of n.children) {
      parents.set(c, n);
      walk(c);
    }
  };
  walk(root);
  return { laid: byNode, parents };
}

/**
 * A pool of `size` fly-ups made from one (its holder: the object holding the system and its field), the copies made
 * at once beside it (so the view lays them out before any flies): the first one not flying is used; none free, none
 * flies.
 */
export class FlyupPool {
  private readonly flyups: ParticleFlyup[] = [];

  constructor(holder: UiNode, parent: UiNode, systemName: string, size: number) {
    this.flyups.push(new ParticleFlyup(holder.find(systemName), holder));
    for (let i = 1; i < size; i++) {
      const copy = holder.clone();
      parent.children.push(copy);
      this.flyups.push(new ParticleFlyup(copy.find(systemName), copy));
    }
    for (const f of this.flyups) f.stop();
  }

  /** a fly-up free to fly, or null */
  free(): ParticleFlyup | null {
    return this.flyups.find((f) => !f.playing) ?? null;
  }

  /** every fly-up stops */
  stopAll(): void {
    for (const f of this.flyups) f.stop();
  }

  get playing(): boolean {
    return this.flyups.some((f) => f.playing);
  }
}
