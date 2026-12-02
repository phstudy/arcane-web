// The level-up popup (the unit training view) for a unit: a level slider from the unit's level to the player's, the
// potions and gold the chosen level costs (red when more than owned), offense / defense / health now and at that level,
// the "MAX n" marker where what is owned runs out; after a level up, the celebration (power before and after, the new
// level). Paths start below the view's root and were read from the v29 prefab (the opt-in real render applies them).
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { grouped } from "../ui/number-format";
import { setActive, setText, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { gemConvertible, LEVEL_STATS, trainingCost, trainingPreview, trainingRange, trainingTable, type LevelStat, type Owned } from "./unit-upgrades";

export const TRAINING_VIEW = "ui_view_unittrainingview";

const R = "Overlay Canvas/Right Container";
const S = `${R}/Slider Container`;
const SLIDER = `${S}/Slider/Slider`;
export const TRAINING = {
  stats: `${R}/Stats Window`,
  sliderContainer: S,
  slider: SLIDER,
  /** the area the handle moves in: a tap or drag here picks a level */
  slideArea: `${SLIDER}/Handle Slide Area`,
  handle: `${SLIDER}/Handle Slide Area/Handle`,
  fill: `${SLIDER}/Fill Area/Fill`,
  value: `${SLIDER}/Handle Slide Area/Handle/Slider value`,
  min: `${SLIDER}/Min value label`,
  max: `${SLIDER}/Max value label`,
  capped: `${SLIDER}/Capped Container Slide Area/Capped Container`,
  cappedLabel: `${SLIDER}/Capped Container Slide Area/Capped Container/max label`,
  increment: `${S}/Slider/Increment button`,
  decrement: `${S}/Slider/Decrement button`,
  goldIcon: `${S}/Currency Cost Container/Icon`,
  gold: `${S}/Currency Cost Container/Currency Cost`,
  potionIcon: `${S}/Mat Cost Container/Icon`,
  potions: `${S}/Mat Cost Container/Mat Cost`,
  train: `${S}/Train Button`,
  current: `${S}/Current Level Container`,
  celebration: `${R}/Celebration Container`,
  oldPower: `${R}/Celebration Container/Power Parent/Unit Power (Old)`,
  newPower: `${R}/Celebration Container/Power Parent/Unit Power`,
  powerCaret: `${R}/Celebration Container/Power Parent/Carat`,
  celebrationLevel: `${R}/Celebration Container/Level Celebration Label`,
  continue: `${R}/Celebration Container/Continue Button`,
} as const;

const STAT_ROW: Record<LevelStat, string> = { offense: `${R}/Stats Window/Offense Row`, defense: `${R}/Stats Window/Defense Row`, health: `${R}/Stats Window/Health Row` };

export interface TrainingModel {
  level: number;
  min: number;
  max: number;
  value: number;
  /** the level what is owned reaches, below the player's level (the marker); null: none */
  capped: number | null;
  /** where the marker sits on the slider, 0..1 */
  cappedAt: number;
  potions: { cost: number; short: boolean };
  gold: { cost: number; short: boolean };
  stats: Record<LevelStat, { now: number; then: number }>;
  /** the LEVEL UP button works */
  canTrain: boolean;
  potionIcon: string;
  goldIcon: string;
}

/** the marker is kept this far (a fraction of the slider) off its ends: the view's value */
const MARKER_INSET = 1 / 12;

/** The popup's state for a unit with the slider at `value` (default: where it starts). */
export function trainingModel(def: Row, unit: Unit, playerLevel: number, owned: Owned, gd: Gamedata, value?: number): TrainingModel {
  const t = trainingTable(gd);
  const range = trainingRange(unit, playerLevel, owned, t);
  const level = Number(unit.level);
  const v = Math.min(range.max, Math.max(range.min, value ?? range.initial));
  const cost = trainingCost(level, v, t);
  const potionsShort = cost.xp > owned(t.material);
  const goldShort = cost.gold > owned(t.currency);
  const conv = gemConvertible(gd);
  const preview = trainingPreview(def, unit, v, gd);
  const stats = {} as TrainingModel["stats"];
  for (const k of LEVEL_STATS) stats[k] = { now: Number(unit[k]), then: preview[k] };
  const span = playerLevel - level;
  const items = gd.byId("inventoryItem");
  return {
    level,
    min: range.min,
    max: range.max,
    value: v,
    capped: range.capped,
    cappedAt: range.capped === null || span <= 0 ? 0 : Math.min(Math.max((range.capped - level) / span, MARKER_INSET), 1 - MARKER_INSET),
    potions: { cost: cost.xp, short: potionsShort },
    gold: { cost: cost.gold, short: goldShort },
    stats,
    canTrain: v !== level && (!goldShort || conv.has(t.currency)) && (!potionsShort || conv.has(t.material)),
    potionIcon: String(items.get(t.material)?.icon ?? ""),
    goldIcon: String(items.get(t.currency)?.icon ?? ""),
  };
}

/** The level a point on the slide area picks (0..1 across it), whole levels. */
export function levelAt(m: Pick<TrainingModel, "min" | "max">, fraction: number): number {
  return Math.round(m.min + Math.min(1, Math.max(0, fraction)) * (m.max - m.min));
}

/** The view's own colours the binding changes back and forth (taken from a fresh view). */
export interface TrainingLook {
  insufficient: Rgba;
  potions: Rgba;
  gold: Rgba;
}

export function trainingLook(view: UiTree): TrainingLook {
  const c = view.root.components.find((c) => c.colorRefs)?.colorRefs ?? {};
  const color = (p: string): Rgba => [...(view.root.find(p).component("Text")?.color ?? [1, 1, 1, 1])] as Rgba;
  return { insufficient: c["_serializedFields.InsufficientCurrencyLabelColor"] ?? [1, 0.26, 0.45, 1], potions: color(TRAINING.potions), gold: color(TRAINING.gold) };
}

/** the slider's end labels hide while the handle is this close to them (fractions of the slider) */
const HIDE_MIN_BELOW = 0.1;
const HIDE_MAX_ABOVE = 0.9;

/** A marker placed along the slider at `at` (0..1), keeping its own vertical anchors. */
function placeAlong(node: UiNode, at: number): void {
  if (!node.rect) return;
  node.rect.anchorMin = { x: at, y: node.rect.anchorMin.y };
  node.rect.anchorMax = { x: at, y: node.rect.anchorMax.y };
}

/**
 * A horizontal slider's fill and handle at `norm` (0..1), as the slider drives them: both span their area vertically;
 * the fill from the left edge to the value, the handle at the value (their driven anchors are stored as 0).
 */
export function placeSlider(fill: UiNode, handle: UiNode, norm: number): void {
  if (fill.rect) {
    fill.rect.anchorMin = { x: 0, y: 0 };
    fill.rect.anchorMax = { x: norm, y: 1 };
  }
  if (handle.rect) {
    handle.rect.anchorMin = { x: norm, y: 0 };
    handle.rect.anchorMax = { x: norm, y: 1 };
  }
}

/** Binds the slider part (the celebration hidden). */
export function bindTraining(view: UiTree, m: TrainingModel, loc: Loc, look: TrainingLook, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => view.root.find(p);
  setActive(at(TRAINING.sliderContainer), true);
  setActive(at(TRAINING.celebration), false);
  setActive(at(TRAINING.stats), true);
  const norm = m.max === m.min ? 1 : (m.value - m.min) / (m.max - m.min);
  placeSlider(at(TRAINING.fill), at(TRAINING.handle), norm);
  setText(at(TRAINING.value), String(m.value));
  setText(at(TRAINING.min), String(m.min));
  setText(at(TRAINING.max), String(m.max));
  // the end labels give way to the handle near them (the slider hides them behind it)
  setActive(at(TRAINING.min), norm > HIDE_MIN_BELOW);
  setActive(at(TRAINING.max), norm < HIDE_MAX_ABOVE);
  const capped = m.capped !== null && m.capped !== m.level;
  setActive(at(TRAINING.capped), capped);
  if (capped) {
    placeAlong(at(TRAINING.capped), m.cappedAt);
    setText(at(TRAINING.cappedLabel), loc.t("UNIT_TRAINING_MAX", m.capped!));
  }
  setTexture(at(TRAINING.potionIcon), icons.get(m.potionIcon));
  setTexture(at(TRAINING.goldIcon), icons.get(m.goldIcon));
  const cost = (p: string, c: { cost: number; short: boolean }, own: Rgba) => {
    setText(at(p), grouped(c.cost));
    const text = at(p).component("Text");
    if (text) text.color = [...(c.short ? look.insufficient : own)];
  };
  cost(TRAINING.potions, m.potions, look.potions);
  cost(TRAINING.gold, m.gold, look.gold);
  for (const k of LEVEL_STATS) {
    const row = at(STAT_ROW[k]);
    const s = m.stats[k];
    setText(row.find("Before"), grouped(s.now));
    setText(row.find("Now"), grouped(s.then));
    setActive(row.find("Now"), s.then !== s.now);
    setActive(row.find("Carat"), s.then !== s.now);
  }
  const atCurrent = m.value === m.level;
  setActive(at(TRAINING.current), atCurrent);
  setActive(at(TRAINING.train), !atCurrent);
}

/** After a level up: the power before and after and the new level; the slider part goes. */
export function bindCelebration(view: UiTree, before: Unit, after: Unit, loc: Loc): void {
  const at = (p: string) => view.root.find(p);
  setActive(at(TRAINING.sliderContainer), false);
  setActive(at(TRAINING.celebration), true);
  setText(at(TRAINING.oldPower), grouped(before.powerRating));
  setText(at(TRAINING.newPower), grouped(after.powerRating));
  setActive(at(TRAINING.powerCaret), true);
  setText(at(TRAINING.celebrationLevel), loc.t("UNIT_DETAILS_LEVEL", Number(after.level)));
  for (const k of LEVEL_STATS) {
    const row = at(STAT_ROW[k]);
    setText(row.find("Before"), grouped(before[k]));
    setText(row.find("Now"), grouped(after[k]));
    setActive(row.find("Now"), true);
    setActive(row.find("Carat"), before[k] !== after[k]);
  }
}

/** What the popup shows, read back (tests). */
export function trainingTexts(view: UiTree) {
  const at = (p: string) => view.root.find(p);
  const text = (p: string) => at(p).component("Text")?.text ?? "";
  return {
    value: text(TRAINING.value),
    min: text(TRAINING.min),
    max: text(TRAINING.max),
    capped: at(TRAINING.capped).active ? text(TRAINING.cappedLabel) : null,
    potions: text(TRAINING.potions),
    gold: text(TRAINING.gold),
    train: at(TRAINING.train).active,
    celebrating: at(TRAINING.celebration).active,
    level: at(TRAINING.celebration).active ? text(TRAINING.celebrationLevel) : null,
  };
}
