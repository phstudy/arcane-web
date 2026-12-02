// The battle's flying texts, as its flying text view shows them: each a copy of the view's flying text widget, playing
// its animation type's sequence (motion/flying-text.ts) and rising at the type's speed from where it started.
//
// - Damage: the number (a heal's in the heal look, anything else in the default look) over its unit's health bar at the
//   moment of the hit, a random sideways offset within the widget's range; a crit says the crit word above it and
//   animates as a crit, a strong or weak hit says its word and animates as one. With damage numbers turned off only the
//   word shows (crit, strong or weak), in that type's look, following its unit.
// - A text (an effect's flying text): its localized text in its type's look, following its unit or standing at a
//   position.
// - The sequences run on the motion clock; the rise follows their time.
// - Every frame: screen point + the widget's global offset + its own offset (rising), kept below the top of the screen
//   by the widget's distance (times its current scale) and inside the screen's width; hidden while its point is behind
//   the camera. Done when its sequence is.
import type { Loc } from "../content/loc";
import { FlyingAnim, flyingTextSequence, FLYING_RISE, type FlyingAnimId, type FlyingScales } from "../motion/flying-text";
import { motion as appMotion } from "../motion/clock";
import type { Motion, Sequence } from "../motion/tween";
import { setActive, setText, type UiComponent, type UiNode } from "../ui/tree";
import type { At, Place } from "./battle-hud";

/** the flying text types (their looks) */
export const FlyingType = { Default: 0, Heal: 1, Crit: 2, Mana: 3, Alert: 4, StrongDmg: 5, WeakDmg: 6, Proc: 7 } as const;
/** the widget's material field of each type */
const MATERIAL_FIELDS = ["_defaultTextMaterial", "_healTextMaterial", "_critTextMaterial", "_manaTextMaterial", "_alertTextMaterial", "_strongDmgTextMaterial", "_weakDmgTextMaterial", "_procTextMaterial"] as const;
/** the widget's behaviour, its parts */
const BEHAVIOUR = "BattleFlyingText";
const PARTS = { root: "Tween Root", label: "Tween Root/Label", header: "Tween Root/Label/Header Label" } as const;

/** a damage's strength as the battle sends it */
export const Strength = { None: 0, Strong: 1, Weak: 2 } as const;

/** where a flying text's point is on the canvas (pixels, y down), null while it is behind the camera */
export interface FlyingLook {
  unitAt(unit: number): At | null;
  worldAt(pos: unknown): At | null;
  /** the canvas's size in pixels */
  size(): { w: number; h: number };
  /** a label's drawn width in canvas pixels (its laid out rect) */
  widthOf(label: UiNode): number;
}

interface Item {
  node: UiNode;
  label: UiNode;
  header: UiNode;
  root: UiNode;
  sequences: Map<FlyingAnimId, Sequence>;
  current: Sequence | null;
  unit: number | null;
  /** a point fixed in the world (damage keeps its unit's point at the hit) */
  world: unknown;
  /** the point (canvas pixels, y up) for a fixed screen point */
  offsetX: number;
  offsetY: number;
  rise: number;
}

export class FlyingTexts {
  private readonly free: Item[] = [];
  private readonly live: Item[] = [];
  private readonly behaviour: UiComponent | undefined;
  private readonly scales: FlyingScales;
  private readonly globalX: number;
  private readonly globalY: number;
  private readonly range: number;
  private readonly minTop: number;
  private readonly words: { crit: string; strong: string; weak: string };

  constructor(
    private readonly template: UiNode,
    private readonly parent: UiNode,
    loc: Loc,
    private readonly look: FlyingLook,
    /** a random number in 0..1 (tests pass their own) */
    private readonly random: () => number = Math.random,
    /** the clock the texts' sequences run on: the app's motion clock, so a posed screenshot catches them */
    private readonly motion: Motion = appMotion,
  ) {
    this.behaviour = template.components.find((c) => c.type === BEHAVIOUR);
    const n = this.behaviour?.numberRefs ?? {};
    this.scales = { general: n._generalTextScale ?? 1, damage: n._damageScale ?? 1, crit: n._critScale ?? 1, critPunch: n._critPunchScale ?? 1, proc: n._procScale ?? 1 };
    this.globalX = n["_globalOffset.x"] ?? 0;
    this.globalY = n["_globalOffset.y"] ?? 0;
    this.range = n._horizontalOffsetRange ?? 0;
    this.minTop = n._minDistanceToTopOfScreen ?? 0;
    this.words = { crit: loc.t("BATTLE_CRIT"), strong: loc.t("BATTLE_DAMAGE_STRONG"), weak: loc.t("BATTLE_DAMAGE_WEAK") };
    parent.children = [];
  }

  /** texts may show (off while a cinematic hides the HUD: none new) */
  private enabled = true;

  /** Lets texts show or not; turned off, the texts showing go. */
  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.clear();
  }

  /** the texts showing (for tests and the HUD's read back) */
  get count(): number {
    return this.live.length;
  }

  /**
   * A hit of `amount` on `unit` at the unit's point `world` (a heal: a negative amount). `numbers`: the player shows
   * damage numbers.
   */
  damage(unit: number, world: unknown, amount: number, crit: boolean, strength: number, numbers: boolean): void {
    if (!this.enabled) return;
    const [header, anim, type] = crit
      ? [this.words.crit, FlyingAnim.CritDamage, FlyingType.Crit]
      : strength === Strength.Strong
        ? [this.words.strong, FlyingAnim.StrongDamage, FlyingType.StrongDmg]
        : strength === Strength.Weak
          ? [this.words.weak, FlyingAnim.WeakDamage, FlyingType.WeakDmg]
          : ["", FlyingAnim.Damage, FlyingType.Default];
    if (numbers) {
      if (amount === 0) return;
      const it = this.spawn();
      it.unit = null;
      it.world = world;
      it.offsetX = (this.random() * 2 - 1) * this.range;
      it.offsetY = 0;
      this.setType(it, amount < 0 ? FlyingType.Heal : FlyingType.Default);
      setText(it.label, String(Math.abs(amount)));
      setText(it.header, header);
      this.start(it, anim);
    } else if (amount >= 1 && header) this.text(header, unit, null, anim, type);
  }

  /** A text over a unit (or at a world point when `unit` is null), in its type's look. */
  text(text: string, unit: number | null, world: unknown, anim: FlyingAnimId, type: number): void {
    if (!this.enabled) return;
    const it = this.spawn();
    it.unit = unit;
    it.world = world;
    it.offsetX = 0;
    it.offsetY = 0;
    this.setType(it, type);
    setText(it.label, text);
    setText(it.header, " ");
    this.start(it, anim);
  }

  /** Places the texts where their sequences have taken them (into the parent, `place` from canvas pixels). */
  update(place: Place): void {
    const { w, h } = this.look.size();
    for (let i = this.live.length - 1; i >= 0; i--) {
      const it = this.live[i]!;
      if (!it.current || it.current.isComplete) {
        this.live.splice(i, 1);
        this.free.push(it);
        continue;
      }
      // risen at its type's speed for as long as its sequence has run
      it.offsetY = it.rise * it.current.elapsed;
      const at = it.unit !== null ? this.look.unitAt(it.unit) : this.look.worldAt(it.world);
      setActive(it.node, at !== null);
      if (!at) continue;
      // in screen pixels, y up, as the original places it
      let x = at.x + this.globalX + it.offsetX;
      const y = Math.min(h - this.minTop * it.root.scale.y, h - at.y + this.globalY + it.offsetY);
      const half = (this.look.widthOf(it.label) * it.root.scale.x) / 2;
      if (x - half < 0) x -= x - half;
      if (x + half > w) x -= x + half - w;
      const pos = place(this.parent, { x, y: h - y });
      if (pos && it.node.rect) it.node.rect.anchoredPosition = pos;
    }
    this.parent.children = this.live.map((it) => it.node);
  }

  /** Every text goes (a new encounter). */
  clear(): void {
    for (const it of this.live.splice(0)) {
      it.current?.pause();
      this.free.push(it);
    }
    this.parent.children = [];
  }

  private spawn(): Item {
    let it = this.free.pop();
    if (!it) {
      const node = this.template.clone();
      setActive(node, true);
      it = { node, label: node.find(PARTS.label), header: node.find(PARTS.header), root: node.find(PARTS.root), sequences: new Map(), current: null, unit: null, world: null, offsetX: 0, offsetY: 0, rise: 0 };
    }
    // the newest on top
    this.live.push(it);
    return it;
  }

  private setType(it: Item, type: number): void {
    const key = this.behaviour?.materialRefs?.[MATERIAL_FIELDS[type] ?? MATERIAL_FIELDS[0]];
    if (!key) return;
    for (const n of [it.label, it.header]) {
      const t = n.component("Text");
      if (t) t.materialRef = key;
    }
  }

  private start(it: Item, anim: FlyingAnimId): void {
    let seq = it.sequences.get(anim);
    if (!seq) {
      seq = this.motion.add(flyingTextSequence(anim, it.label, it.header, it.root, this.scales), "scaled");
      it.sequences.set(anim, seq);
    }
    for (const s of it.sequences.values()) if (s !== seq) s.pause();
    seq.restart();
    it.current = seq;
    it.rise = FLYING_RISE[anim] ?? 0;
  }
}
