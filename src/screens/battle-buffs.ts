// Status effect icons over the battle's health bars: the unit's effects that the health bars view's buff icon table
// knows, ordered by the table's sort order, at most the gamedata's overhead icon count, laid out in rows above the bar
// (each with its turns left and stack count); a "more" mark when some did not fit. The table (icon, colour, name and
// description keys per effect icon type) is the view's BuffIconUiData, read through Assets.viewData; its sprites and
// colours come with the view's prefab.
import type { UnitEffect } from "../battle/state";
import type { Loc } from "../content/loc";
import { setActive, setText, type Rgba, type SpriteRef, type UiNode, type UiTree } from "../ui/tree";
import { prefabOf } from "./bind";

/** the health bars view's serialized field holding the buff icon table */
export const BUFF_TABLE_FIELD = "BuffIconUiData";
/** where the icons go, below a health bar */
export const BUFF_CONTAINER = "Bars Container/Buff Icon Container";
export const BUFF_MORE = "More Buffs";
/** the icon and stats prefabs' parts */
export const BUFF_ICON = { image: "Icon" } as const;
export const BUFF_STATS = { stack: "Stack Label", duration: "Duration Label" } as const;

export interface BuffKind {
  iconType: number;
  beneficial: boolean;
  color: Rgba;
  sprite: SpriteRef | undefined;
  nameKey: string;
  descKey: string;
  sortOrder: number;
}
export type BuffTable = ReadonlyMap<number, BuffKind>;

const num = (v: unknown, d = 0) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : d);
const str = (v: unknown) => (typeof v === "string" ? v : "");
function color(v: unknown): Rgba {
  const c = (v ?? {}) as Record<string, unknown>;
  return [num(c.r, 1), num(c.g, 1), num(c.b, 1), num(c.a, 1)];
}

/**
 * The table from its data (Assets.viewData) and the view's prefab: the rows' sprites are the view behaviour's sprite
 * references "<field>._iconData.<row>.Image".
 */
export function buffTable(data: Record<string, unknown> | null, view: UiTree): BuffTable {
  const out = new Map<number, BuffKind>();
  const rows = Array.isArray(data?._iconData) ? (data._iconData as Record<string, unknown>[]) : [];
  const sprites = view.root.components.find((c) => c.spriteRefs?.[`_serializedFields.${BUFF_TABLE_FIELD}._iconData.0.Image`])?.spriteRefs ?? {};
  rows.forEach((r, i) => {
    const iconType = num(r.EffectIconType);
    if (out.has(iconType)) return; // the first row of a type wins
    out.set(iconType, {
      iconType,
      beneficial: !!num(r.Beneficial),
      color: color(r.Color),
      sprite: sprites[`_serializedFields.${BUFF_TABLE_FIELD}._iconData.${i}.Image`],
      nameKey: str(r.LocKeyName),
      descKey: str(r.LocKeyDescription),
      sortOrder: num(r.SortOrder),
    });
  });
  return out;
}

/** The effects shown over a bar, in order, and whether more were left out. */
export function overheadBuffs(effects: readonly UnitEffect[], table: BuffTable, max: number): { shown: UnitEffect[]; more: boolean } {
  const known = effects.filter((e) => table.has(e.iconType));
  known.sort((a, b) => table.get(a.iconType)!.sortOrder - table.get(b.iconType)!.sortOrder);
  const shown = known.slice(0, Math.max(0, max));
  return { shown, more: shown.length < known.length };
}

/** The icon rows' layout: the bar's buff icon component settings. */
export interface BuffLayout {
  perRow: number;
  hMargin: number;
  vMargin: number;
  /** 0 centred, 1 from the left, 2 from the right */
  alignment: number;
}

/**
 * Where icon `i` of `n` goes (anchored position in the container), icons `w`×`h`: rows of `perRow` filled first to
 * last; centred rows centre the first row's icons and stack the rows upwards from the container, the last row lowest.
 */
export function buffPosition(i: number, n: number, w: number, h: number, l: BuffLayout): { x: number; y: number } {
  const perRow = Math.max(1, l.perRow);
  const col = i % perRow;
  const row = Math.floor(i / perRow);
  const stepX = w + l.hMargin;
  const stepY = h + l.vMargin;
  if (l.alignment === 2) return { x: -stepX * col, y: -stepY * row };
  if (l.alignment === 1) return { x: stepX * col, y: -stepY * row };
  const inRow = Math.min(n, perRow);
  const rows = Math.ceil(n / perRow);
  return { x: stepX * 0.5 - stepX * inRow * 0.5 + stepX * col, y: stepY * 0.5 + stepY * (rows - 1) - stepY * row };
}

/** the turns-left label: empty for a permanent effect */
export const durationText = (e: UnitEffect) => (e.permanent ? "" : String(e.turns));
/** the stack label: only from two stacks */
export const stackText = (e: UnitEffect, loc: Pick<Loc, "t">) => (e.stacks < 2 ? "" : loc.t("BATTLE_EFFECT_STACK_COUNT", e.stacks));

function tint(node: UiNode, c: Rgba): void {
  for (const comp of node.components) if (comp.kind === "Image" || comp.kind === "Text") comp.color = c;
}

/** Binds status effect icons into icon containers; the templates come from the view (health bars, boss HUD). */
export class BuffIcons {
  private readonly icon: UiNode;
  private readonly stats: UiNode;
  readonly layout: BuffLayout;

  constructor(
    view: UiTree,
    /** the node holding the icon layout settings (a health bar) */
    bar: UiNode,
    private readonly table: BuffTable,
    private readonly max: number,
    private readonly loc: Pick<Loc, "t">,
  ) {
    this.icon = prefabOf(view, view.root, "_serializedFields.BuffIconPrefab");
    this.stats = prefabOf(view, view.root, "_serializedFields.BuffStatsPrefab");
    const c = bar.components.find((x) => x.type === "BattleHealthBarBuffIconsComponent")?.numberRefs ?? {};
    this.layout = { perRow: c._maxBuffIconsInRow ?? 4, hMargin: c._buffIconHMargin ?? 0, vMargin: c._buffIconVMargin ?? 0, alignment: c.alignment ?? 0 };
  }

  /** Puts the unit's effects into an icon container (call only when the effects changed). */
  bind(container: UiNode, effects: readonly UnitEffect[]): void {
    const more = container.children.find((c) => c.name === BUFF_MORE);
    const { shown, more: anyMore } = overheadBuffs(effects, this.table, this.max);
    const w = this.icon.rect?.sizeDelta.x ?? 0;
    const h = this.icon.rect?.sizeDelta.y ?? 0;
    const icons: UiNode[] = [];
    const stats: UiNode[] = [];
    shown.forEach((e, i) => {
      const kind = this.table.get(e.iconType)!;
      const pos = buffPosition(i, shown.length, w, h, this.layout);
      const icon = this.icon.clone();
      setActive(icon, true);
      const img = icon.find(BUFF_ICON.image);
      const c = img.component("Image");
      if (c && kind.sprite) c.sprite = kind.sprite;
      tint(img, kind.color);
      if (icon.rect) icon.rect.anchoredPosition = { ...pos };
      icons.push(icon);
      const s = this.stats.clone();
      setActive(s, true);
      const dur = s.find(BUFF_STATS.duration);
      const stack = s.find(BUFF_STATS.stack);
      setText(dur, durationText(e));
      setText(stack, stackText(e, this.loc));
      tint(dur, kind.color);
      tint(stack, kind.color);
      if (s.rect) s.rect.anchoredPosition = { ...pos };
      stats.push(s);
    });
    if (more) setActive(more, anyMore);
    container.children = [...icons, ...stats, ...(more ? [more] : [])];
  }
}
