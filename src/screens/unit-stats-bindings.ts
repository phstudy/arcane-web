// The stats popup of the unit details (the unit stats view): the unit's portrait in its gear tier's colour, name,
// level, power, stars, every category, its role, and eleven stat rows in a fixed order (whole numbers grouped, the
// others as percentages), rows alternating two background colours. A unit the player does not own shows its gamedata
// base stats at level 1. Paths start below the view's root and were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { grouped, percent } from "../ui/number-format";
import { setActive, setText, type ImageRef, type Rgba, type SpriteRef, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { categoriesOf, gearTierColor, lookupSprite, nameKeyOf } from "./unit-details-bindings";
import { setRarity } from "./roster-bindings";

export const STATS_VIEW = "ui_view_unitstatsview";

const W = "Overlay Canvas/Window";
export const STATS = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  portrait: `${W}/UnitListItem/Unit Icon`,
  gearColor: `${W}/UnitListItem/BG`,
  name: `${W}/Unit Name`,
  level: `${W}/Unit Name/Unit Level`,
  power: `${W}/Power Label/Unit Power`,
  categories: `${W}/Unit Categories`,
  rarity: `${W}/Rarity Widget`,
  role: `${W}/Role Container`,
  roleIcon: `${W}/Role Container/ROLE ICON`,
  roleLabel: `${W}/Role Container/ROLE ICON/Role Label`,
  content: `${W}/Scroll View Canvas (1)/Scroll View/Viewport/Content`,
} as const;
export const STAT_ITEM = { bg: "BG", icon: "Icon", name: "Stat Name", value: "Stat Value" } as const;

/** the rows, in the popup's order: the unit's field, its Loc key part, the view's icon field, whether a percentage */
export const STAT_ROWS = [
  { field: "offense", key: "OFFENSE", icon: "OffenseTexture", pct: false },
  { field: "defense", key: "DEFENSE", icon: "DefenseTexture", pct: false },
  { field: "health", key: "HEALTH", icon: "HealthTexture", pct: false },
  { field: "recovery", key: "RECOVERY", icon: "RecoveryTexture", pct: false },
  { field: "critChance", key: "CRIT_CHANCE", icon: "CritChanceTexture", pct: true },
  { field: "critPower", key: "CRIT_POWER", icon: "CritPowerTexture", pct: true },
  { field: "speed", key: "SPEED", icon: "SpeedTexture", pct: false },
  { field: "potency", key: "POTENCY", icon: "PotencyTexture", pct: true },
  { field: "tenacity", key: "TENACITY", icon: "TenacityTexture", pct: true },
  { field: "accuracy", key: "ACCURACY", icon: "AccuracyTexture", pct: true },
  { field: "evasion", key: "EVASION", icon: "EvasionTexture", pct: true },
] as const;

export interface StatRow {
  name: string;
  /** shown when the row is tapped */
  description: string;
  value: string;
  icon: string;
}

export interface StatsModel {
  name: string;
  level: string;
  power: string;
  rarity: number;
  gearColor: Rgba;
  categories: string;
  role: { label: string; icon: string } | null;
  portrait: string;
  rows: StatRow[];
}

export function statsModel(def: Row, unit: Unit | undefined, gd: Gamedata, loc: Loc): StatsModel {
  const base = (def.baseStats as Row | undefined) ?? {};
  const role = categoriesOf(gd, def, "ROLE")[0];
  const skin = unit?.skinItemId ? ((def.skins as Row[] | undefined) ?? []).find((s) => Number(s.skinItemId) === Number(unit.skinItemId)) : undefined;
  return {
    name: loc.t(nameKeyOf(def, unit?.skinItemId ?? 0n)),
    level: loc.t("UNIT_DETAILS_LEVEL", unit ? Number(unit.level) : 1),
    power: grouped(unit ? unit.powerRating : 0n),
    rarity: unit ? Number(unit.rarity) : Number(def.unlockRarity ?? 1),
    gearColor: gearTierColor(gd, unit ? Number(unit.gearTier) : 1),
    categories: categoriesOf(gd, def)
      .map((c) => loc.t(String(c.nameKey ?? "")))
      .join(loc.t("LIST_SEPARATOR")),
    role: role ? { label: loc.t(String(role.nameKey ?? "")), icon: String(role.icon ?? "") } : null,
    portrait: String((skin?.unitIcon as string | undefined) || def.icon || ""),
    rows: STAT_ROWS.map((r) => {
      const v = Number(unit ? unit[r.field] : (base[r.field] ?? 0));
      return { name: loc.t(`UNIT_STAT_${r.key}`), description: loc.t(`UNIT_STAT_${r.key}_DESC`), value: r.pct ? percent(v) : grouped(Math.trunc(v)), icon: r.icon };
    }),
  };
}

export function bindStats(view: UiTree, m: StatsModel, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => view.root.find(p);
  setText(at(STATS.name), m.name);
  setText(at(STATS.level), m.level);
  setText(at(STATS.power), m.power);
  setText(at(STATS.categories), m.categories);
  setRarity(at(STATS.rarity), m.rarity);
  const gear = at(STATS.gearColor).component("Image");
  if (gear) gear.color = [...m.gearColor];
  setActive(at(STATS.portrait), setTexture(at(STATS.portrait), icons.get(m.portrait)));
  setActive(at(STATS.role), m.role !== null);
  if (m.role) {
    setText(at(STATS.roleLabel), m.role.label);
    const img = at(STATS.roleIcon).component("Image");
    const sprite = lookupSprite(view.root, "_serializedFields.UnitRoleSpriteLookup", m.role.icon);
    if (img && sprite) img.sprite = sprite;
  }
  const sprites = view.root.components.find((c) => c.spriteRefs)?.spriteRefs ?? {};
  const content = at(STATS.content);
  const template = content.children[0];
  if (!template) throw new Error(`${view.bundle}: no stat list item under ${STATS.content}`);
  const colors = template.components.find((c) => c.colorRefs)?.colorRefs ?? {};
  content.children = m.rows.map((r, i) => {
    const item = template.clone();
    setActive(item, true);
    setText(item.find(STAT_ITEM.name), r.name);
    setText(item.find(STAT_ITEM.value), r.value);
    const icon = item.find(STAT_ITEM.icon).component("Image");
    const sprite = sprites[`_serializedFields.${r.icon}`];
    if (icon && sprite) icon.sprite = sprite;
    const bg = item.find(STAT_ITEM.bg).component("Image");
    const c = i % 2 === 0 ? colors._evenBgColor : colors._oddBgColor;
    if (bg && c) bg.color = [...c];
    return item;
  });
}

export function statsTexts(view: UiTree) {
  const t = (p: string) => view.root.find(p).component("Text")?.text ?? "";
  return {
    name: t(STATS.name),
    level: t(STATS.level),
    power: t(STATS.power),
    categories: t(STATS.categories),
    role: view.root.find(STATS.role).active ? t(STATS.roleLabel) : null,
    rows: view.root.find(STATS.content).children.map((item) => [item.find(STAT_ITEM.name).component("Text")!.text, item.find(STAT_ITEM.value).component("Text")!.text]),
  };
}

// --- the stats popup's pressed popups: a stat's description, the role's details ------------------------------------

export const STAT_DESCRIPTION_VIEW = "ui_view_unitstatsdescriptionview";
export const ROLE_DETAIL_VIEW = "ui_view_unitroledetailview";
const C = "Overlay Canvas/Container";
export const STAT_DESCRIPTION = { title: `${C}/Title`, description: `${C}/Description` } as const;
export const ROLE_DETAIL = {
  icon: `${C}/Header/ROLE ICON`,
  label: `${C}/Header/Role Label`,
  /** one text per role, in the view's role list order (its icons: tank, healer, offense, support) */
  details: [`${C}/tank`, `${C}/heal`, `${C}/offense`, `${C}/support`],
} as const;
/** the role icons the view's role list holds, in its order */
export const ROLE_ICONS = ["role_tank", "role_healer", "role_offense", "role_support"] as const;

/** A stat row's popup: its name over its description. */
export function bindStatDescription(view: UiTree, row: StatRow): void {
  setText(view.root.find(STAT_DESCRIPTION.title), row.name);
  setText(view.root.find(STAT_DESCRIPTION.description), row.description);
}

/** The role's popup: its icon (the sprite the stats popup shows) and name; only its own role's text shows. */
export function bindRoleDetail(view: UiTree, role: { label: string; icon: string }, sprite: SpriteRef | null): void {
  const at = (p: string) => view.root.find(p);
  setText(at(ROLE_DETAIL.label), role.label);
  const img = at(ROLE_DETAIL.icon).component("Image");
  if (img && sprite) img.sprite = sprite;
  ROLE_DETAIL.details.forEach((p, i) => setActive(at(p), ROLE_ICONS[i] === role.icon));
}
