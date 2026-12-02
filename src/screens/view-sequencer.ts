// A view's sequencers (reveals, a promotion's celebration, a raid chest opening, a pack's cards, a dungeon door): the
// sequences their components carry (content/visuals.ts viewSequence) played by the battle's sequence engine with the
// view as its host. Each node a binding names is handed to the engine as an object it can place, switch, colour and
// count:
//
// - place: where the node's pivot was last drawn (the canvas's space; its anchored position before it was drawn),
//   its scale and turn about z stand in for its transform; a move is written back as the same move in its parent's
//   space (so a copy or move between nodes of different parents lands where it is drawn);
// - switch: the node's active flag;
// - materials: its graphic's run-time material values (UiComponent.materialProps) through a stack of entries, the
//   newest shown, as the 3D models' (three/material-stack.ts);
// - count: a tally label counts from the value the screen gave it to its target (out circ, whole steps toward the end)
//   over the action's duration;
// - play / stop: its particle graphics start over, or stop emitting while those alive live out (a vfx action);
// - animate: a trigger reaches the node's Animator, an animation clip action plays its legacy Animation's clip (the
//   view's animation components run with its sequences: motion/ui-animator.ts);
// - sounds play through the sound system; the alert text goes to the screen.
//
// Sequences step on the app's motion clock (the screen calls `update` with its frame's seconds).
import * as THREE from "three";
import { SequencePlayer, sequenceLength, type EffectObject, type SequenceNode } from "../battle/sequence";
import type { MaterialAccess } from "../three/material-stack";
import { Ease, evaluate } from "../motion/ease";
import { tallyValue } from "../motion/hud-tally";
import { refNode, setActive, setText, type Rgba, type UiComponent, type UiNode } from "../ui/tree";
import { motionNow } from "../motion/clock";
import type { LaidOut } from "../ui/layout";
import { uiAnimators, type UiAnimator } from "../motion/ui-animator";

/** what a view's sequences hand to its screen */
export interface PlayOptions {
  /** seconds before it starts (the view's sequencer controller holds it back) */
  delay?: number;
  /** where its node bindings are looked up: a list item's copy for the sequencer of that copy (the view by default) */
  scope?: UiNode;
  /** seconds it stands still once started: its first actions have played, the rest waits (a pack's card waiting its
   *  turn in the deal) */
  hold?: number;
}

export interface ViewSequenceHost {
  /** the alert text shows the localized key's text */
  alertText?(locKey: string): void;
}

/**
 * The view's 3D stage as its sequences see it (three/view-stage.ts): the objects of its world space stand in for their
 * nodes (placed in the stage's space, switched on the stage, their animators the stage's models), and the effect
 * objects a sequence makes are spawned on the stage.
 */
export interface ViewStageBinding {
  /** the stage's object for a node of the view (or of a prefab copy the stage holds), null for a 2D node */
  node(n: UiNode): SequenceNode | null;
  /** the objects handed out take the stage's placements (before the sequences step) */
  read(): void;
  /** what the sequences moved goes back onto the stage */
  write(): void;
  /** spawns an effect prefab for one play ("<bundle>:<path id>"; null when not loaded) */
  spawn?(key: string): EffectObject | null;
}

interface Proxy extends SequenceNode {
  /** its place is the canvas's space (it was drawn), else its anchored position */
  world: boolean;
  play(): void;
  stop(): void;
  node: UiNode;
  /** the values last written, to tell what an action moved */
  x: number;
  y: number;
  sx: number;
  sy: number;
  rz: number;
}

interface Tally {
  label: UiNode;
  from: number;
  to: number;
  format: (v: number) => string;
  seconds: number;
  t: number;
  running: boolean;
}

/** every particle graphic of a node and below */
function particlesOf(n: UiNode, each: (c: Extract<UiComponent, { kind: "Particles" }>) => void): void {
  for (const c of n.components) if (c.kind === "Particles") each(c);
  for (const ch of n.children) particlesOf(ch, each);
}

const graphicOf = (n: UiNode): UiComponent | undefined => n.components.find((c) => c.enabled && (c.kind === "Image" || c.kind === "RawImage" || c.kind === "Text"));

/** a node's graphic material values as a stack of entries (the newest shown, ending one uncovers the next) */
class UiMaterials implements MaterialAccess {
  private readonly stacks = new Map<string, { id: number; value: number | Rgba }[]>();
  private next = 1;
  constructor(private readonly node: UiNode) {}

  getFloat(name: string): number {
    const v = this.stacks.get(name)?.at(-1)?.value ?? graphicOf(this.node)?.materialProps?.[name];
    return typeof v === "number" ? v : 0;
  }
  getColor(name: string, out: THREE.Vector4): THREE.Vector4 {
    const v = this.stacks.get(name)?.at(-1)?.value ?? graphicOf(this.node)?.materialProps?.[name];
    return Array.isArray(v) ? out.set(v[0], v[1], v[2], v[3]) : out.set(0, 0, 0, 0);
  }
  setFloat(id: number, name: string, v: number): number {
    return this.set(id, name, v);
  }
  setColor(id: number, name: string, r: number, g: number, b: number, a: number): number {
    return this.set(id, name, [r, g, b, a]);
  }
  end(id: number, name: string): void {
    const s = this.stacks.get(name);
    const i = s ? s.findIndex((e) => e.id === id) : -1;
    if (!s || i < 0) return;
    s.splice(i, 1);
    this.apply();
  }
  private set(id: number, name: string, value: number | Rgba): number {
    let s = this.stacks.get(name);
    if (!s) this.stacks.set(name, (s = []));
    const e = id > 0 ? s.find((x) => x.id === id) : undefined;
    if (e) e.value = value;
    else s.push({ id: (id = this.next++), value });
    this.apply();
    return id;
  }
  /** the graphic's values object replaced by the stacks' newest values (the drawing keeps a material per object) */
  private apply(): void {
    const g = graphicOf(this.node);
    if (!g) return;
    const props: Record<string, number | Rgba> = {};
    for (const [name, s] of this.stacks) {
      const top = s.at(-1);
      if (top) props[name] = top.value;
    }
    g.materialProps = Object.keys(props).length ? props : undefined;
  }
}

export class ViewSequences {
  private readonly proxies = new Map<UiNode, Proxy>();
  private readonly players: SequencePlayer[] = [];
  /** seconds a started player stands still */
  private readonly holds = new Map<SequencePlayer, number>();
  private readonly tallies = new Map<UiNode, Tally>();
  /** where the nodes were last drawn, and each node's parent (moves convert through the canvas's space) */
  private readonly laid = new Map<UiNode, LaidOut>();
  private readonly parents = new Map<UiNode, UiNode>();
  /** the view's animation components, running on its nodes */
  private readonly animators: UiAnimator[];
  /** sequences waiting for their delay */
  private readonly delayed: { left: number; start: () => void }[] = [];
  /** the view's 3D stage, when the screen draws one */
  private stage: ViewStageBinding | null = null;

  constructor(
    /** the view's root (the sequencers' bindings name its nodes) */
    readonly root: UiNode,
    private readonly host: ViewSequenceHost = {},
  ) {
    this.animators = uiAnimators(root);
  }

  /** The view's 3D stage: its objects stand in for their nodes in the sequences played from now on. */
  attachStage(stage: ViewStageBinding | null): void {
    this.stage = stage;
  }

  /** what a sequence handles for a node: the stage's object, else the node itself */
  private objectFor(n: UiNode): SequenceNode {
    return this.stage?.node(n) ?? this.proxy(n);
  }

  /** the animation component on a node, if it has one */
  animatorOn(node: UiNode): UiAnimator | undefined {
    return this.animators.find((a) => a.node === node);
  }

  /** the nodes holding a sequencer component (in the tree's order), below `under` (the view's root by default) */
  sequencers(name?: string, under: UiNode = this.root): UiNode[] {
    const out: UiNode[] = [];
    const walk = (n: UiNode) => {
      if ((!name || n.name === name) && n.components.some((c) => c.sequence)) out.push(n);
      for (const c of n.children) walk(c);
    };
    walk(under);
    return out;
  }

  /** whether a sequence is playing (a frame is wanted) */
  get busy(): boolean {
    return this.players.length > 0 || this.delayed.length > 0 || this.animators.some((a) => a.busy) || [...this.tallies.values()].some((t) => t.running);
  }

  /** The values a tally label counts between when a sequence counts it, and how it shows a value. */
  setTally(label: UiNode, from: number, to: number, format: (v: number) => string = (v) => String(v)): void {
    this.tallies.set(label, { label, from, to, format, seconds: 0, t: 0, running: false });
    setText(label, format(from));
  }

  /**
   * Plays the sequence of the sequencer component on `holder`: `runtime` fills the runtime bindings ("view", a pack
   * card's "card", …; nodes as UiNodes, positions as Vector3s), `duration` the sequence's duration (by default what
   * its actions add up to, as a view's sequencer works it out). Returns its player, or null when the node holds none.
   */
  play(holder: UiNode, runtime: Readonly<Record<string, unknown>> = {}, duration?: number, opts: PlayOptions = {}): SequencePlayer | null {
    const comp = holder.components.find((c) => c.sequence);
    const sequence = comp?.sequence;
    if (!comp || !sequence) return null;
    if (opts.delay && opts.delay > 0) {
      this.delayed.push({ left: opts.delay, start: () => this.play(holder, runtime, duration, { ...opts, delay: 0 }) });
      return null;
    }
    const scope = opts.scope ?? this.root;
    const rt: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(runtime)) rt[k] = v && typeof v === "object" && "children" in v ? this.objectFor(v as UiNode) : v;
    if (!("view" in rt)) rt.view = this.proxy(this.root);
    const stage = this.stage;
    stage?.read();
    const player = new SequencePlayer(sequence, {
      host: {
        spawn: (key) => stage?.spawn?.(key) ?? null,
        cameraShake: () => {},
        abilityCamera: () => null,
        flyingText: () => {},
        ...(this.host.alertText ? { alertText: this.host.alertText } : {}),
      },
      node: (path) => {
        const n = refNode(scope, holder, path);
        return n ? this.objectFor(n) : null;
      },
      runtime: rt,
      caster: null,
      target: null,
      targetPos: null,
      originPos: null,
      duration: duration ?? sequenceLength(sequence),
    });
    this.players.push(player);
    if (opts.hold && opts.hold > 0) this.holds.set(player, opts.hold);
    this.writeBack();
    stage?.write();
    return player;
  }

  /**
   * Lets `dt` seconds of the game's time pass for the playing sequences, animators and counting labels (`unscaledDt` of
   * real time for the sequences' delays and the animators that step on it). `laid`: where the view was last drawn, so
   * objects are placed in the canvas's space (a copy or move between nodes of different parents lands where it is
   * drawn); without it, by anchored positions.
   */
  update(dt: number, laid?: readonly (readonly LaidOut[])[], unscaledDt = dt): void {
    if (laid) {
      this.laid.clear();
      for (const tree of laid) for (const l of tree) this.laid.set(l.node, l);
      // the tree as it is now (a screen may have rebuilt a list)
      this.parents.clear();
      const walk = (n: UiNode) => {
        for (const c of n.children) {
          this.parents.set(c, n);
          walk(c);
        }
      };
      walk(this.root);
    }
    for (let i = this.delayed.length - 1; i >= 0; i--) {
      const d = this.delayed[i]!;
      d.left -= unscaledDt;
      if (d.left > 0) continue;
      this.delayed.splice(i, 1);
      d.start();
    }
    for (const p of this.proxies.values()) this.read(p);
    this.stage?.read();
    for (const p of this.players) {
      const hold = this.holds.get(p);
      if (hold === undefined) p.tick(dt);
      else if (hold > dt) this.holds.set(p, hold - dt);
      else {
        this.holds.delete(p);
        p.tick(dt - hold);
      }
    }
    for (const a of this.animators) a.update(a.unscaled ? unscaledDt : dt);
    for (let i = this.players.length - 1; i >= 0; i--) if (this.players[i]!.done) this.holds.delete(this.players.splice(i, 1)[0]!);
    this.writeBack();
    this.stage?.write();
    for (const t of this.tallies.values()) {
      if (!t.running) continue;
      t.t += dt;
      const share = t.seconds > 0 ? Math.min(1, t.t / t.seconds) : 1;
      setText(t.label, t.format(tallyValue(t.from, t.to, share >= 1 ? 1 : evaluate(Ease.OutCirc, share, 1))));
      if (share >= 1) t.running = false;
    }
  }

  /** Ends every sequence now (the view leaves). */
  stop(): void {
    this.delayed.length = 0;
    for (const p of this.players.splice(0)) p.stop();
  }

  private proxy(node: UiNode): Proxy {
    let p = this.proxies.get(node);
    if (p) return p;
    const tallies = this.tallies;
    const anim = this.animatorOn(node);
    p = {
      // a trigger reaches the node's animator; an animation clip action plays its legacy clip
      ...(anim ? { animator: anim, playClip: () => anim.play() } : {}),
      node,
      object3d: new THREE.Object3D(),
      world: false,
      x: 0,
      y: 0,
      sx: 1,
      sy: 1,
      rz: 0,
      setActive: (on) => setActive(node, on),
      // a part its sub-object reference component names by id (a view's tallied labels, its clip's object)
      subNode: (id) => {
        const refs = node.components.find((c) => c.subObjectIds);
        const i = refs?.subObjectIds?.indexOf(id) ?? -1;
        const part = i >= 0 ? refNode(this.root, node, `_references.${i}.Object`) : undefined;
        return part ? this.proxy(part) : null;
      },
      // a vfx action: the node's particle graphics start over, or stop emitting (those alive live out)
      play: () => particlesOf(node, (c) => {
        c.playedAt = motionNow();
        c.stoppedAt = undefined;
      }),
      stop: () => particlesOf(node, (c) => {
        if (c.stoppedAt === undefined) c.stoppedAt = motionNow();
      }),
      materials: new UiMaterials(node),
      tally(seconds) {
        const t = tallies.get(node);
        if (!t) return;
        t.seconds = seconds;
        t.t = 0;
        t.running = true;
      },
    };
    this.read(p);
    this.proxies.set(node, p);
    return p;
  }

  /** the node's place into its stand-in */
  private read(p: Proxy): void {
    const o = p.object3d;
    const at = p.node.rect?.anchoredPosition;
    const laid = this.laid.get(p.node);
    const r = p.node.rect;
    if (laid && r) {
      // the canvas's space (screen pixels, y down): where the node's pivot is drawn
      const [a, b, c, d, e, f] = laid.matrix;
      const px = r.pivot.x * laid.size.w;
      const py = (1 - r.pivot.y) * laid.size.h;
      p.x = a * px + c * py + e;
      p.y = b * px + d * py + f;
      p.world = true;
    } else {
      p.x = at?.x ?? 0;
      p.y = at?.y ?? 0;
      p.world = false;
    }
    p.sx = p.node.scale.x;
    p.sy = p.node.scale.y;
    p.rz = p.node.rotZ ?? 0;
    o.position.set(p.x, p.y, 0);
    o.scale.set(p.sx, p.sy, 1);
    o.rotation.set(0, 0, (p.rz * Math.PI) / 180);
  }

  /** what the actions moved back onto the nodes */
  private writeBack(): void {
    for (const p of this.proxies.values()) {
      const o = p.object3d;
      const rect = p.node.rect;
      if (rect && (o.position.x !== p.x || o.position.y !== p.y)) {
        const parent = p.world ? this.parents.get(p.node) : undefined;
        const pl = parent && this.laid.get(parent);
        if (pl) {
          // moved in the canvas's space: the move in the parent's rect space (y down), the anchored position's (y up)
          const [a, b, c, d] = pl.matrix;
          const det = a * d - b * c;
          const dx = o.position.x - p.x;
          const dy = o.position.y - p.y;
          if (det) rect.anchoredPosition = { x: rect.anchoredPosition.x + (d * dx - c * dy) / det, y: rect.anchoredPosition.y - (-b * dx + a * dy) / det };
        } else if (!p.world) rect.anchoredPosition = { x: o.position.x, y: o.position.y };
      }
      if (o.scale.x !== p.sx || o.scale.y !== p.sy) {
        p.node.scale.x = o.scale.x;
        p.node.scale.y = o.scale.y;
      }
      const rz = (new THREE.Euler().setFromQuaternion(o.quaternion).z * 180) / Math.PI;
      if (Math.abs(rz - p.rz) > 1e-6) p.node.rotZ = rz;
    }
  }
}
