// The gear view (gear enchanting) for a unit and one of its slots: the current tier's slots with their states (hidden,
// with the tier-up button instead, once every slot is on), the selected slot's item, how many the player owns, its
// level requirement (red when unmet) and the equip button (working only when the item is owned and the level is met);
// EQUIP ALL when any slot's item is on hand. Paths start below the view's root and were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { grouped, percent } from "../ui/number-format";
import { refNode, setActive, setText, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { bindItemIcon } from "./item-icon";
import { bindGearSlot, gearTierColor, viewFields } from "./unit-details-bindings";
import { setInteractable } from "./button-state";
import { listItemOf } from "./bind";
import { bindFindList, findRowTexts, type FindRow } from "./item-find";
import type { GearTarget } from "./guide-targets";
import { CRAFTING } from "./unit-crafting";
import { buyAndEquipCost, buyAndEquipEligible, canTierUpGear, gearSlots, gearSlotState, type GearSlotState, type Owned } from "./unit-upgrades";

export const GEAR_VIEW = "ui_view_unitgearview";

const C = "Overlay Canvas/Main Scroll Container/Viewport/Content";
const M = `${C}/Unit Model Container`;
const D = `${C}/Gear Details Container`;
export const GEAR_PATHS = {
  viewport: "Overlay Canvas/Main Scroll Container/Viewport",
  content: C,
  slots: `${M}/Gear Slot Container`,
  tierLabel: `${M}/Gear Tier Label`,
  equipAll: `${M}/Equip All Button`,
  tierUp: `${M}/Tier Up Button`,
  stats: `${M}/Gear Equipped Stat Label`,
  item: `${D}/UnitGearIngredientItem`,
  itemIcon: `${D}/UnitGearIngredientItem/InventoryItemIconWidget`,
  owned: `${D}/UnitGearIngredientItem/Owned Label`,
  name: `${D}/Gear Name`,
  requirement: `${D}/Requirement Label`,
  equip: `${D}/Equip Button`,
  buyAndEquip: `${D}/Buy And Equip Button`,
  buyAndEquipCost: `${D}/Buy And Equip Button/Cost Text`,
  buyAndEquipCostIcon: `${D}/Buy And Equip Button/Cost Text/Cost Image`,
  buyAndEquipConfirm: `${D}/Buy And Equip Button/Confirm Text`,
  buyAll: `${M}/Buy And Equip All Button`,
  buyAllCost: `${M}/Buy And Equip All Button/Cost Text`,
  buyAllCostIcon: `${M}/Buy And Equip All Button/Cost Text/Cost Image`,
  buyAllConfirm: `${M}/Buy And Equip All Button/Confirm Text`,
  /** where the trail's last item is found (FIND), beside the crafting tree */
  find: `${C}/Item Find Container`,
  findScrollView: `${C}/Item Find Container/Scroll Canvas/Scroll View`,
  findContent: `${C}/Item Find Container/Scroll Canvas/Scroll View/Viewport/Content`,
  findSpinner: `${C}/Item Find Container/Spinner`,
  findNone: `${C}/Item Find Container/No Locations Label`,
  findLocked: `${C}/Locked Item Find Container`,
  usedBy: `${D}/UnitGearIngredientItem/Unit Gear Used By`,
  usedByCount: `${D}/UnitGearIngredientItem/Unit Gear Used By/Other Units Usable Count`,
  /** one row per stat (fixed rows: see GEAR_STAT_ROWS) */
  statRows: `${D}/Gear Stats Container`,
  /** the view's background (its world canvas, drawn behind the rest) */
  background: "World/World Canvas",
  tierIndicator: "World/World Canvas/Frame/Rarity Frame (1)",
  /** what the stage's tier colours tint (the view's tier effect handler's arcane circle and background image) */
  tierTint: { arcane: "World/World Canvas/Frame/Rarity Frame (3)", background: "World/World Canvas/GameObject" },
  /** shown while the unit's model loads (the view's unit model loader) */
  spinner: `${M}/Spinner`,
  /** the how-it-works window: the info button opens it, its OK closes it (both toggle it, as the view's
   *  ToggleDescriptionWindow does); its scrim takes taps and does nothing */
  info: `${M}/Gear Slot Container/Info button`,
  infoWindow: "Overlay Canvas/Info Canvas",
  infoOk: "Overlay Canvas/Info Canvas/Window/StandardButton",
  infoScrim: "Overlay Canvas/Info Canvas/Scrim",
} as const;


/**
 * The item's stat rows in the order they are filled: the stat, its slot flag / unit field, its row among the view's
 * eleven (the view's rows are not in this order), whether a percentage.
 */
export const GEAR_STAT_ROWS = [
  { stat: "offense", key: "OFFENSE", row: 0, pct: false },
  { stat: "defense", key: "DEFENSE", row: 1, pct: false },
  { stat: "health", key: "HEALTH", row: 2, pct: false },
  { stat: "recovery", key: "RECOVERY", row: 6, pct: false },
  { stat: "critChance", key: "CRIT_CHANCE", row: 3, pct: true },
  { stat: "critPower", key: "CRIT_POWER", row: 4, pct: true },
  { stat: "speed", key: "SPEED", row: 5, pct: false },
  { stat: "potency", key: "POTENCY", row: 7, pct: true },
  { stat: "tenacity", key: "TENACITY", row: 8, pct: true },
  { stat: "accuracy", key: "ACCURACY", row: 9, pct: true },
  { stat: "evasion", key: "EVASION", row: 10, pct: true },
] as const;

/** the slot stat flags that count as stats (attack speed is no shown stat but counts among the flagged) */
const SLOT_STATS = ["offense", "defense", "health", "recovery", "critChance", "critPower", "attackSpeed", "speed", "potency", "tenacity", "accuracy", "evasion"];

/**
 * What a slot's item adds to a stat at a gear tier (0-based): the gear slot table's value for that tier, the one for
 * as many stats as the slot is flagged with; 0 when the slot is not flagged with it or the table has no such value.
 */
export function gearStatValue(slot: Row, table: Row, stat: string, tierIndex: number): number {
  if (slot[stat] !== true || tierIndex < 0) return 0;
  const flagged = SLOT_STATS.filter((k) => slot[k] === true).length;
  const tiers = ((table[stat] as Row | undefined)?.tier as Row[] | undefined) ?? [];
  const values = (tiers[tierIndex]?.value as number[] | undefined) ?? [];
  return values[flagged - 1] ?? 0;
}

export interface GearStatRow {
  row: number;
  name: string;
  /** what the item adds (shown while the slot is not equipped) */
  value: string;
  /** the unit's stat now */
  base: string;
  /** its place among the shown rows (top to bottom) */
  at: number;
}

export interface GearModel {
  states: GearSlotState[];
  selected: number;
  canTierUp: boolean;
  tier: string;
  tierColor: Rgba;
  nextTierColor: Rgba;
  item: { name: string; icon: string; owned: string; requirement: string | null; met: boolean } | null;
  /** the selected slot's stat rows; none shown: the mystery rows instead */
  stats: GearStatRow[];
  /** the selected slot's item is on the unit (its added values are not shown) */
  equipped: boolean;
  mystery: string;
  /** the equip button works */
  canEquip: boolean;
  canEquipAny: boolean;
  /** per slot: buy-and-equip is offered for it (VIP) */
  buyable: boolean[];
  /** the selected slot's BUY AND EQUIP (instead of EQUIP): its cost and whether the level is met */
  buyAndEquip: { item: number; count: number; icon: string; meets: boolean } | null;
  /** BUY ALL: the summed cost of the slots offered, shown while no slot can be equipped */
  buyAll: { item: number; count: number; icon: string } | null;
  /** the player's other units that need the selected slot's item */
  usedBy: number;
}

/** what the gear view needs besides the unit: VIP status and the other units needing the selected item */
export interface GearExtras {
  vip: boolean;
  usedBy: number;
}

export function gearModel(def: Row, unit: Unit, slot: number, gd: Gamedata, loc: Loc, owned: Owned, extras: GearExtras = { vip: false, usedBy: 0 }): GearModel {
  const slots = gearSlots(def, unit);
  const items = gd.byId("inventoryItem");
  const states = slots.map((_, i) => gearSlotState(unit, slots, i, owned, items));
  const s = slots[slot];
  const row = s ? items.get(s.gearItem) : undefined;
  const tier = Number(unit.gearTier);
  const slotRow = ((((def.gearTiers as Row[] | undefined) ?? [])[tier - 1]?.slot as Row[] | undefined) ?? [])[slot] ?? {};
  const table = (gd.byId("gearSlotTable").get(Number(def.gearSlotTable ?? 0))?.data as Row | undefined) ?? {};
  const stats: GearStatRow[] = [];
  for (const r of GEAR_STAT_ROWS) {
    const v = gearStatValue(slotRow, table, r.stat, tier - 1);
    if (v <= 0) continue;
    const base = Number(unit[r.stat]);
    stats.push({ row: r.row, name: loc.t(`UNIT_STAT_${r.key}`), value: r.pct ? percent(v) : grouped(Math.trunc(v)), base: r.pct ? percent(base) : grouped(base), at: stats.length });
  }
  const buyable = slots.map((sl, i) => buyAndEquipEligible(extras.vip, states[i]!, buyAndEquipCost(items, sl.gearItem), Number(unit.level) >= sl.requiredUnitLevel));
  const costOf = (i: number) => buyAndEquipCost(items, slots[i]!.gearItem)!;
  const iconOf = (item: number) => String(items.get(item)?.icon ?? "");
  const selectedCost = s ? buyAndEquipCost(items, s.gearItem) : null;
  const offered = buyable.flatMap((b, i) => (b ? [costOf(i)] : []));
  const buyAllCount = offered.reduce((n, c) => n + c.count, 0);
  const selectedBuyable = s !== undefined && selectedCost !== null && buyAndEquipEligible(extras.vip, states[slot]!, selectedCost, true);
  return {
    buyable,
    buyAndEquip: selectedBuyable && selectedCost ? { ...selectedCost, icon: iconOf(selectedCost.item), meets: Number(unit.level) >= s.requiredUnitLevel } : null,
    buyAll: offered.length && buyAllCount && !states.includes("can-equip") ? { item: offered[0]!.item, count: buyAllCount, icon: iconOf(offered[0]!.item) } : null,
    usedBy: extras.usedBy,
    states,
    selected: slot,
    canTierUp: canTierUpGear(unit, def),
    tier: loc.t("UNIT_DETAILS_GEAR_TIER", tier),
    tierColor: gearTierColor(gd, tier),
    nextTierColor: gearTierColor(gd, tier + 1),
    item: s
      ? {
          name: loc.t(String(row?.nameKey ?? "")),
          icon: String(row?.icon ?? ""),
          owned: loc.t("ITEM_OWNED_COUNT", owned(s.gearItem)),
          requirement: s.requiredUnitLevel ? loc.t("UNIT_GEAR_LEVEL_REQUIREMENT", s.requiredUnitLevel) : null,
          met: Number(unit.level) >= s.requiredUnitLevel,
        }
      : null,
    stats,
    equipped: unit.gearSlotEquipped[slot] === true,
    mystery: loc.t("UNIT_GEAR_MYSTERY_STAT"),
    canEquip: states[slot] === "can-equip",
    canEquipAny: states.includes("can-equip"),
  };
}

export function bindGear(view: UiTree, m: GearModel, loc: Loc, icons: ReadonlyMap<string, ImageRef>, slotBackgrounds: Rgba[]): void {
  const at = (p: string) => view.root.find(p);
  const fields = viewFields(view);
  setText(at(GEAR_PATHS.tierLabel), m.tier);
  const indicator = at(GEAR_PATHS.tierIndicator).component("Image");
  if (indicator) indicator.color = [...m.tierColor];
  setActive(at(GEAR_PATHS.tierUp), m.canTierUp);
  setText(at(GEAR_PATHS.stats), "");
  const slots = at(GEAR_PATHS.slots).children.filter((c) => c.name === "Gear Slot");
  slots.forEach((slot, i) => {
    const state = m.states[i];
    setActive(slot, !m.canTierUp && state !== undefined);
    if (!state) return;
    bindGearSlot(slot, state, loc, fields, m.canTierUp, m.nextTierColor, slotBackgrounds[i] ?? [1, 1, 1, 1]);
    const selected = slot.children.find((c) => c.name === "Selected");
    if (selected) setActive(selected, i === m.selected);
    const buy = slot.children.find((c) => c.name.startsWith("Buy And Equip Indicator"));
    if (buy) setActive(buy, m.buyable[i] === true);
  });
  setActive(at(GEAR_PATHS.equipAll), m.canEquipAny);
  setActive(at(GEAR_PATHS.buyAll), m.buyAll !== null);
  if (m.buyAll) bindCost(view, GEAR_PATHS.buyAllCost, GEAR_PATHS.buyAllCostIcon, m.buyAll, icons);
  setActive(at(D), m.item !== null);
  if (m.item) {
    setText(at(GEAR_PATHS.name), m.item.name);
    setText(at(GEAR_PATHS.owned), m.item.owned);
    bindItemIcon(at(GEAR_PATHS.itemIcon), m.item.icon, icons);
    setActive(at(GEAR_PATHS.requirement), m.item.requirement !== null);
    if (m.item.requirement) {
      setText(at(GEAR_PATHS.requirement), m.item.requirement);
      const text = at(GEAR_PATHS.requirement).component("Text");
      const color = fields.colors[m.item.met ? "_serializedFields.RequirementMetLabelColor" : "_serializedFields.RequirementFailedLabelColor"];
      if (text && color) text.color = [...color];
    }
    setActive(at(GEAR_PATHS.equip), m.buyAndEquip === null);
    setInteractable(at(GEAR_PATHS.equip), m.canEquip);
    setActive(at(GEAR_PATHS.buyAndEquip), m.buyAndEquip !== null);
    if (m.buyAndEquip) {
      bindCost(view, GEAR_PATHS.buyAndEquipCost, GEAR_PATHS.buyAndEquipCostIcon, m.buyAndEquip, icons);
      setInteractable(at(GEAR_PATHS.buyAndEquip), m.buyAndEquip.meets);
    }
    setActive(at(GEAR_PATHS.usedBy), m.usedBy > 0);
    setText(at(GEAR_PATHS.usedByCount), grouped(m.usedBy));
    bindGearStats(view, m);
  }
}

function bindCost(view: UiTree, label: string, image: string, c: { count: number; icon: string }, icons: ReadonlyMap<string, ImageRef>): void {
  setText(view.root.find(label), grouped(c.count));
  const raw = view.root.find(image).component("RawImage");
  const ref = icons.get(c.icon);
  if (raw && ref) raw.texture = { bundle: ref.bundle, pathId: ref.pathId };
}

/** A two-tap (confirming) cost button: its confirm text shows in place of its cost while it waits for the second tap. */
export function setConfirming(view: UiTree, button: "buyAndEquip" | "buyAll", on: boolean): void {
  const at = (p: string) => view.root.find(p);
  const [cost, confirm] = button === "buyAll" ? [GEAR_PATHS.buyAllCost, GEAR_PATHS.buyAllConfirm] : [GEAR_PATHS.buyAndEquipCost, GEAR_PATHS.buyAndEquipConfirm];
  setActive(at(cost), !on);
  setActive(at(confirm), on);
}

/** Gamedata icons the gear view draws for a model. */
export const gearIcons = (m: GearModel): string[] => [m.item?.icon, m.buyAndEquip?.icon, m.buyAll?.icon].filter((x): x is string => !!x);

/** the view's own row height for stacking (each row's prefab height), taken once: a bind moves the rows */
const rowSlots = new WeakMap<UiNode, { x: number; y: number; h: number }>();

/**
 * The stat rows: each stat the item adds gets its row (name, the unit's value, the added value while the slot is not
 * equipped), stacked from the top in the fill order, one row height apart; without any stat, the first rows show the
 * mystery text instead (the view's count of them).
 */
function bindGearStats(view: UiTree, m: GearModel): void {
  const rows = view.root.find(GEAR_PATHS.statRows).children.filter((c) => c.name.startsWith("Gear Stat Row"));
  const place = (row: UiNode, at: number) => {
    if (!row.rect) return;
    let slot = rowSlots.get(row);
    if (!slot) rowSlots.set(row, (slot = { x: row.rect.anchoredPosition.x, y: row.rect.anchoredPosition.y, h: row.rect.sizeDelta.y }));
    row.rect.anchoredPosition = { x: slot.x, y: -slot.h * at };
  };
  const mysteryLabel = (row: UiNode) => row.children.find((c) => c.name.startsWith("Mystery Label"));
  for (const row of rows) setActive(row, false);
  if (m.stats.length === 0) {
    const count = viewFields(view).numbers?.["_serializedFields.GearNoStatsMysteryLabelCount"] ?? 4;
    rows.slice(0, count).forEach((row, i) => {
      setActive(row, true);
      place(row, i);
      for (const c of row.children) setActive(c, c === mysteryLabel(row) || c.name === "BG");
      const label = mysteryLabel(row);
      if (label) setText(label, m.mystery);
    });
    return;
  }
  for (const s of m.stats) {
    const row = rows[s.row];
    if (!row) continue;
    setActive(row, true);
    place(row, s.at);
    for (const c of row.children) setActive(c, c !== mysteryLabel(row));
    setText(row.find("Stat Name"), s.name);
    setText(row.find("Stat Base Value"), s.base);
    setActive(row.find("Stat Value"), !m.equipped);
    setText(row.find("Stat Value"), s.value);
  }
}

export function gearTexts(view: UiTree) {
  const at = (p: string) => view.root.find(p);
  const t = (p: string) => at(p).component("Text")?.text ?? "";
  return {
    tier: t(GEAR_PATHS.tierLabel),
    slots: at(GEAR_PATHS.slots)
      .children.filter((c) => c.name === "Gear Slot" && c.active)
      .map((s) => s.children.find((c) => c.name.startsWith("State Label"))?.component("Text")?.text ?? ""),
    name: t(GEAR_PATHS.name),
    owned: t(GEAR_PATHS.owned),
    requirement: at(GEAR_PATHS.requirement).active ? t(GEAR_PATHS.requirement) : null,
    equipAll: at(GEAR_PATHS.equipAll).active,
    buyAndEquip: at(GEAR_PATHS.buyAndEquip).active ? t(GEAR_PATHS.buyAndEquipCost) : null,
    buyAll: at(GEAR_PATHS.buyAll).active ? t(GEAR_PATHS.buyAllCost) : null,
    usedBy: at(GEAR_PATHS.usedBy).active ? t(GEAR_PATHS.usedByCount) : null,
    tierUp: at(GEAR_PATHS.tierUp).active,
    stats: at(GEAR_PATHS.statRows)
      .children.filter((r) => r.active)
      .map((r) =>
        r.children
          .filter((c) => c.active && c.component("Text"))
          .map((c) => c.component("Text")!.text)
          .join(" "),
      ),
  };
}

/** What the gear view's find part shows: nothing (the trail ends on a recipe), the locked text, the spinner, or the rows. */
export type GearFind = { kind: "none" } | { kind: "locked" } | { kind: "loading" } | { kind: "rows"; rows: readonly FindRow[] };

/** `now` (epoch seconds): an event row's timers; `confirming`: the exchange item whose price asks to confirm */
export function bindGearFind(view: UiTree, f: GearFind, loc: Loc, icons: ReadonlyMap<string, ImageRef> = new Map(), now = 0, confirming: string | null = null): void {
  const at = (p: string) => view.root.find(p);
  setActive(at(GEAR_PATHS.find), f.kind === "loading" || f.kind === "rows");
  setActive(at(GEAR_PATHS.findLocked), f.kind === "locked");
  setActive(at(GEAR_PATHS.findSpinner), f.kind === "loading");
  setActive(at(GEAR_PATHS.findNone), f.kind === "rows" && f.rows.length === 0);
  bindFindList(at(GEAR_PATHS.findContent), listItemOf(view, GEAR_PATHS.findScrollView), f.kind === "rows" ? f.rows : [], loc, icons, now, confirming);
}

export function gearFindTexts(view: UiTree) {
  const at = (p: string) => view.root.find(p);
  return { shown: at(GEAR_PATHS.find).active, locked: at(GEAR_PATHS.findLocked).active, rows: at(GEAR_PATHS.findContent).children.map(findRowTexts) };
}

/**
 * The part of the bound gear view a guide step names: in the list of where the piece is found, the first campaign
 * battle row whose rewards show the item, and that row's button or reward showing an item (its index in the list
 * with it, to scroll to); or the crafting tree's column `n` (shown) and its craft button.
 */
export function gearTarget(view: UiTree, t: GearTarget, rows: readonly FindRow[]): { node: UiNode; findRow?: number } | undefined {
  if (t.kind === "combine") {
    const columns = view.root.find(CRAFTING.container).children.filter((c) => c.name === CRAFTING.column);
    const col = columns[t.column];
    const button = col?.active ? (refNode(col, col, "_craftButton") ?? col.find(CRAFTING.craft)) : undefined;
    return button && { node: button };
  }
  const i = rows.findIndex((r) => r.campaign?.rewards.some((x) => x.itemId === t.entry.item));
  const item = i >= 0 ? view.root.find(GEAR_PATHS.findContent).children[i] : undefined;
  if (!item) return undefined;
  const part = t.part;
  const k = part.kind === "reward" ? rows[i]!.campaign!.rewards.findIndex((x) => x.itemId === part.item) : -1;
  const node = part.kind === "field" ? refNode(item, item, part.field) : k >= 0 ? refNode(item, item, `_rewardItems.${k}`) : undefined;
  return node && { node, findRow: i };
}
