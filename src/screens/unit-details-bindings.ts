// What the unit details view shows for a unit: the player's own unit, or a unit the player does not own yet (its
// gamedata row only: the locked branch, with the unlock progress). Name (a worn skin's name first) in its visual
// tier's colour, stars, level, power, origin, primary categories, the ability list (by its details order), the
// promotion or unlock section, the gear section of the current tier (each slot's state), the cycle buttons. Paths start
// below the view's root (and the ability list item prefab's root) and were read from the v29 prefab; the opt-in real
// render applies them, so a path that does not exist fails there.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { fraction, grouped } from "../ui/number-format";
import { refNode, setActive, setText, type ImageRef, type Rgba, type SpriteRef, type UiNode, type UiTree } from "../ui/tree";
import { setBadgeContext } from "../badges/apply";
import { listItemOf, setTexture, type Hidden } from "./bind";
import { setRarity } from "./roster-bindings";
import type { DetailsTarget } from "./guide-targets";
import {
  abilityId,
  abilityLevel,
  canTierUpGear,
  canUpgradeAbility,
  craftableUnownedSlot,
  gearSlots,
  gearSlotState,
  gemConvertible,
  promotionGoldCost,
  promotionMaterialRequired,
  promotionTable,
  trainingStatus,
  trainingTable,
  UPGRADE_TABLES,
  type GearSlotState,
  type Owned,
} from "./unit-upgrades";

export const DETAILS_VIEW = "ui_view_unitdetailsview";
/** the gamedata tables the details read */
export const DETAILS_TABLES = [...UPGRADE_TABLES, "unitCategory", "unitTierVisualDef"];

const O = "Overlay Canvas";
const RIGHT = `${O}/Right Container`;
const PROMO = `${RIGHT}/Promotion Container`;
const PROMO_ON = `${PROMO}/Promote Enabled Container`;
const LOCKED = `${RIGHT}/Locked Promo Container`;
const GEAR = `${O}/Gear Container`;
const ABILITIES = `${O}/Ability Scroll View Canvas/Scroll View`;

export const DETAILS = {
  name: `${O}/Unit Name`,
  cycleLeft: `${O}/Cycle Buttons/Cycle Left Button`,
  cycleRight: `${O}/Cycle Buttons/Cycle Right Button`,
  /** the drag area over the 3D stage: dragging it turns the model */
  drag: `${O}/Drag Handler`,
  spinner: `${O}/Spinner`,
  power: `${RIGHT}/Power Container`,
  powerLabel: `${RIGHT}/Power Container/Stats/Power Label/Unit Power`,
  categories: `${RIGHT}/Power Container/Stats/Categories Label`,
  /** the power / categories block and its info button: both open the stats popup */
  stats: `${RIGHT}/Power Container/Stats`,
  statsButton: `${RIGHT}/Power Container/Stats/Stats Button`,
  origin: `${RIGHT}/Origin Container/Origin`,
  originIcon: `${RIGHT}/Origin Container/Origin/OriginIcon`,
  originLabel: `${RIGHT}/Origin Container/Origin/OriginLabel`,
  training: `${RIGHT}/Training Container`,
  level: `${RIGHT}/Training Container/Level Label`,
  train: `${RIGHT}/Training Container/Train Button`,
  promotion: PROMO,
  rarity: `${PROMO}/Rarity Widget`,
  promoteOn: PROMO_ON,
  promoteOff: `${PROMO}/Promote Disabled Container`,
  promoMaterialIcon: `${PROMO_ON}/Promo Mat Container/Promotion Material Icon`,
  promoCount: `${PROMO_ON}/Promo Mat Container/Promotion Material Count`,
  promote: `${PROMO_ON}/Button Container/Promote Button`,
  promoteCost: `${PROMO_ON}/Button Container/Promote Button/Cost Text`,
  promoteCostIcon: `${PROMO_ON}/Button Container/Promote Button/Cost Text/Cost Image`,
  find: `${PROMO_ON}/Button Container/FindButton`,
  locked: LOCKED,
  lockedProgress: `${LOCKED}/Progress BG/Progress Fill`,
  lockedProgressLabel: `${LOCKED}/Progress BG/progress label`,
  lockedMaterialIcon: `${LOCKED}/Promotion Material Icon`,
  lockedDescription: `${LOCKED}/desc`,
  unlock: `${LOCKED}/Unlock Button`,
  lockedFind: `${LOCKED}/Find Button`,
  lockedRarityContainer: `${RIGHT}/Locked Rarity Container`,
  lockedRarity: `${RIGHT}/Locked Rarity Container/Rarity Widget`,
  gear: GEAR,
  gearSlots: `${GEAR}/Gear Slot Container`,
  gearTier: `${GEAR}/Count BG/Gear Tier Label`,
  equipAll: `${GEAR}/Equip All Button Container/Equip All Button`,
  gearStats: `${GEAR}/Gear Equipped Stat Label`,
  tierUp: `${GEAR}/Tier Up/Tier Up Button`,
  affinity: `${O}/Affinity`,
  skins: `${O}/Skins Button`,
  stone: `${O}/Sorcerer Stone Container`,
  stoneImage: `${O}/Sorcerer Stone Container/Sorcerer Stone SubContainer/RawImage`,
  favorite: `${O}/Favorite Container`,
  favoriteIcon: `${O}/Favorite Container/Fav icon`,
  abilities: ABILITIES,
  abilityContent: `${ABILITIES}/Viewport/Content`,
  /** the view's 2D background, drawn behind the 3D stage (the view's own background canvas) */
  background: "World Space/Camera/Canvas",
  /** shows the current gear tier's colour */
  backgroundFrame: "World Space/Camera/Canvas/Frame/Rarity Frame (1)",
  /** the background's parts the unit's tier effect colours */
  tierTint: { arcane: "World Space/Camera/Canvas/Arcane Circle", background: "World Space/Camera/Canvas/BG Pattern/Main Background" },
} as const;

/** below each ability list item */
export const ABILITY_ITEM = {
  icon: "AbilityCardWidget/Ability Content Container/Ability Image",
  frame: "AbilityCardWidget/Ability Content Container/Frame",
  charges: "AbilityCardWidget/Ability Content Container/Charge Root",
  /** the charge pips' background: where the details' card has it (the ability view's card has it beside the image) */
  chargeBg: "AbilityCardWidget/Ability Content Container/Ability Image/Pip BG",
  chargeBgBeside: "AbilityCardWidget/Ability Content Container/Pip Bg",
  special: "AbilityCardWidget/Ability Content Container/Special Image",
  /** the card's dimming scrim: off from the card's start (only a battle hand shows it) */
  scrim: "AbilityCardWidget/Ability Content Container/Scrim",
  level: "Level",
  locked: "Locked Icon",
  leader: "Leader Icon",
  name: "name",
  type: "type",
  badge: "Badge",
} as const;

/** parts the original fills only in flows not wired yet, hidden with the reason */
export const DETAILS_HIDDEN: readonly Hidden[] = [
  { path: `${O}/ZoomInOut`, why: "the orbiting camera view is not wired yet" },
];
/** below each ability list item */
export const ABILITY_ITEM_HIDDEN: readonly Hidden[] = [];

/** the red dots of the details, by what they count (their sources) */
export const DETAILS_BADGES = {
  train: `${RIGHT}/Training Container/Train Button/Badge`,
  promote: `${PROMO_ON}/Button Container/Promote Button/Badge`,
  unlock: `${LOCKED}/Unlock Button/Badge`,
  /** skins not looked at yet */
  skins: `${O}/Skins Button/badge (1)`,
} as const;

/** gamedata colours hold r, g, b in 0..255 and alpha in 0..1 */
export function gameColor(c: unknown): Rgba | null {
  if (!c || typeof c !== "object") return null;
  const { r, g, b, a } = c as { r?: number; g?: number; b?: number; a?: number };
  return [(r ?? 255) / 255, (g ?? 255) / 255, (b ?? 255) / 255, a ?? 1];
}

/** The name key a unit shows: its worn skin's, else the unit's. */
export function nameKeyOf(def: Row, skinItemId: bigint | number = 0): string {
  if (skinItemId) {
    const skin = ((def.skins as Row[] | undefined) ?? []).find((s) => Number(s.skinItemId) === Number(skinItemId));
    if (skin?.nameKey) return String(skin.nameKey);
  }
  return String(def.nameKey ?? "");
}

/** The colour of a gear tier (the first for tier 1 and below, the last past the table). */
export function gearTierColor(gd: Gamedata, tier: number): Rgba {
  const colors = (gd.single("constants").gearTierColors as unknown[] | undefined) ?? [];
  if (!colors.length) return [1, 1, 1, 1];
  return gameColor(colors[Math.min(Math.max(tier - 1, 0), colors.length - 1)]) ?? [1, 1, 1, 1];
}

/** The unit's categories of a type, in the row's order. */
export function categoriesOf(gd: Gamedata, def: Row, type?: string): Row[] {
  const cats = gd.byId("unitCategory");
  return ((def.categories as unknown[] | undefined) ?? []).flatMap((id) => {
    const c = cats.get(Number(id));
    return c && (type === undefined || c.type === type) ? [c] : [];
  });
}

/** One ability row of the list. */
export interface AbilityRow {
  index: number;
  /** the id the unit keeps its level under (what the upgrade request names) */
  id: number;
  name: string;
  type: string;
  level: number;
  /** "LVL n" (shown only when unlocked) */
  levelText: string;
  icon: string;
  leader: boolean;
  charged: number;
  charges: number;
  /** the unit the row belongs to (its red dot counts that unit's row: the badge model) */
  unitId: bigint;
}

const ABILITY_TYPE_KEY: Record<string, string> = {
  BASIC: "UNIT_ABILITY_TYPE_BASIC",
  SPECIAL: "UNIT_ABILITY_TYPE_SPECIAL",
  PASSIVE: "UNIT_ABILITY_TYPE_PASSIVE",
  LEADER: "UNIT_ABILITY_TYPE_LEADER",
  PROC: "UNIT_ABILITY_TYPE_PROC",
};

/** An ability's icon: the worn skin's override for it, else its own. */
function abilityIcon(def: Row, ability: Row, id: number, skinItemId: bigint): string {
  if (skinItemId) {
    const skin = ((def.skins as Row[] | undefined) ?? []).find((s) => Number(s.skinItemId) === Number(skinItemId));
    const o = ((skin?.abilityOverrides as Row[] | undefined) ?? []).find((x) => Number(x.id) === id);
    if (o?.icon) return String(o.icon);
  }
  return String(ability.icon ?? "");
}

/** The abilities in the order the details list them (their details sort order). */
export function abilityRows(def: Row, unit: Unit | undefined, loc: Loc): AbilityRow[] {
  const abilities = (def.abilities as Row[] | undefined) ?? [];
  return abilities
    .map((a, index) => ({ a, index }))
    .sort((x, y) => Number(x.a.detailsSortOrder ?? 0) - Number(y.a.detailsSortOrder ?? 0))
    .map(({ a, index }) => {
      const level = abilityLevel(unit, def, index);
      const id = abilityId(def, index);
      const levels = (a.levels as Row[] | undefined) ?? [];
      const shown = levels[Math.min(Math.max(level - 1, 0), levels.length - 1)] ?? {};
      const type = String(a.abilityType ?? "");
      return {
        index,
        id,
        name: loc.t(String(a.nameKey ?? "")),
        type: ABILITY_TYPE_KEY[type] ? loc.t(ABILITY_TYPE_KEY[type]) : type,
        level,
        levelText: loc.t("UNIT_ABILITY_LEVEL", level),
        icon: abilityIcon(def, a, id, unit?.skinItemId ?? 0n),
        leader: type === "LEADER",
        charged: Number(shown.initialMana ?? 0),
        charges: Number(shown.manaCost ?? 0),
        unitId: BigInt(def.id as number),
      };
    });
}

/** What the view shows for one unit. */
export interface DetailsModel {
  definitionId: number;
  owned: boolean;
  name: string;
  nameColor: Rgba | null;
  /** stars filled (owned: the unit's rarity; locked: its unlock rarity) */
  rarity: number;
  level: string;
  /** the level-up button works (not at the last level, not above the player's level) */
  canTrain: boolean;
  power: string;
  /** hidden for units whose details are a mystery */
  powerShown: boolean;
  categories: string;
  origin: { label: string; icon: string } | null;
  abilities: AbilityRow[];
  /** owned: below the last star (the stars and the PROMOTE / FIND part show); at the last star the max-rarity badge */
  promotable: boolean;
  /** shards owned / needed, as the label shows it */
  shards: string;
  /** owned / needed, 0..1 (the unlock progress bar) */
  shardFill: number;
  /** enough shards: PROMOTE / UNLOCK shows, else FIND */
  enoughShards: boolean;
  /** the promote button works (shards and gold, or gold the player can buy with gems) */
  canPromoteNow: boolean;
  promoteCost: string;
  /** the gold's icon on the promote button */
  promoteCostIcon: string;
  lockedDescription: string;
  gearTier: string;
  gearTierColor: Rgba;
  /** the next tier's colour: slot backgrounds take it once every slot is equipped */
  nextGearTierColor: Rgba;
  gear: GearSlotState[];
  canTierUp: boolean;
  /** at least one slot has its item on hand */
  canEquipAny: boolean;
  skins: boolean;
  /** the sorcerer stone button shows: an owned unit's, while the sorcerer stone feature is unlocked */
  stoneButton: boolean;
  /** the worn sorcerer stone's icon, if any */
  stone: string | null;
  /** the favourite button (null: hidden) and whether the unit is a favourite */
  favorite: boolean | null;
}

/** what the details show besides the unit: the favourites, the sorcerer stone feature */
export interface DetailsExtras {
  /** null: the favourite button hidden (its feature locked, once the details' sections played their intro) */
  favorite: boolean | null;
  /** the sorcerer stone feature is unlocked */
  stones?: boolean;
}

/** The view's data for a unit (`unit`: the player's, or undefined when the player does not own it). */
export function detailsModel(def: Row, unit: Unit | undefined, gd: Gamedata, loc: Loc, playerLevel: number, owned: Owned, extras: DetailsExtras = { favorite: null }): DetailsModel {
  const promo = promotionTable(gd);
  const mystery = def.mysteryDetails === true;
  const visual = gd.byId("unitTierVisualDef").get(Number(def.visualTierCategory ?? 0));
  const origin = categoriesOf(gd, def, "ORIGIN")[0];
  const need = promotionMaterialRequired(def, unit, promo);
  const have = owned(Number(def.promotionMaterial ?? 0));
  const enoughShards = need !== 0 && have >= need;
  const cost = promotionGoldCost(def, unit, promo);
  const gold = owned(promo.currency);
  const slots = unit ? gearSlots(def, unit) : [];
  const items = gd.byId("inventoryItem");
  const gear = unit ? slots.map((_, i) => gearSlotState(unit, slots, i, owned, items)) : [];
  const stoneIcon = unit?.sorcererStoneId ? items.get(Number(unit.sorcererStoneId))?.icon : undefined;
  const gearTier = unit ? Number(unit.gearTier) : 1;
  const status = unit ? trainingStatus(unit, playerLevel, owned, trainingTable(gd)) : "max-level";
  return {
    definitionId: Number(def.id),
    owned: !!unit,
    name: loc.t(nameKeyOf(def, unit?.skinItemId ?? 0n)),
    nameColor: visual ? gameColor(visual.unitNameFontColor) : null,
    rarity: unit ? Number(unit.rarity) : Number(def.unlockRarity ?? 1),
    level: unit ? loc.t("UNIT_DETAILS_LEVEL", Number(unit.level)) : "",
    canTrain: status !== "max-level" && status !== "capped-at-player-level",
    power: grouped(unit ? unit.powerRating : 0n),
    powerShown: !mystery,
    categories: categoriesOf(gd, def, "PRIMARY")
      .map((c) => loc.t(String(c.nameKey ?? "")))
      .join(loc.t("LIST_SEPARATOR")),
    origin: origin ? { label: loc.t(String(origin.nameKey ?? "")), icon: String(origin.icon ?? "") } : null,
    abilities: abilityRows(def, unit, loc),
    promotable: !!unit && need !== 0,
    shards: fraction(have, need),
    shardFill: need === 0 ? 0 : have / need,
    enoughShards,
    canPromoteNow: unit ? enoughShards && (gold >= cost || gemConvertible(gd).has(promo.currency)) : true,
    promoteCost: grouped(cost),
    promoteCostIcon: String(items.get(promo.currency)?.icon ?? ""),
    lockedDescription: unit ? "" : loc.t("UNIT_DETAILS_LOCKED_CHARACTER_DESCRIPTION", need, loc.t(String(def.nameKey ?? ""))),
    gearTier: loc.t("UNIT_DETAILS_GEAR_TIER", gearTier),
    gearTierColor: gearTierColor(gd, gearTier),
    nextGearTierColor: gearTierColor(gd, gearTier + 1),
    gear,
    canTierUp: !!unit && canTierUpGear(unit, def),
    canEquipAny: gear.includes("can-equip"),
    skins: ((def.skins as unknown[] | undefined) ?? []).length > 0,
    stoneButton: !!unit && extras.stones === true,
    stone: stoneIcon ? String(stoneIcon) : null,
    favorite: extras.favorite,
  };
}

/** the view behaviour's own sprites and colours (its serialized fields), by field path */
export interface ViewFields {
  sprites: Record<string, SpriteRef>;
  colors: Record<string, Rgba>;
  numbers?: Record<string, number>;
}
export function viewFields(view: UiTree): ViewFields {
  const c = view.root.components.find((c) => c.spriteRefs || c.colorRefs || c.numberRefs);
  return { sprites: c?.spriteRefs ?? {}, colors: c?.colorRefs ?? {}, numbers: c?.numberRefs ?? {} };
}

/** A sprite of a sprite sheet lookup (a component field listing sprites) by its name. */
export function lookupSprite(node: UiNode, field: string, name: string): SpriteRef | undefined {
  for (const c of node.components)
    for (const [path, s] of Object.entries(c.spriteRefs ?? {})) if (path.startsWith(`${field}.`) && s.name === name) return s;
  return undefined;
}

/** An ability card's charge pips: as many as the ability costs, coloured by how many are charged. */
function bindCharges(root: UiNode, bg: UiNode | undefined, charged: number, max: number): void {
  const colors = root.components.find((c) => c.colorRefs)?.colorRefs ?? {};
  root.children.forEach((pip, i) => {
    setActive(pip, i < max);
    const img = pip.component("Image");
    const color = charged >= max ? colors._allFullColor : i < charged ? colors._fullColor : colors._emptyColor;
    if (img && color) img.color = [...color];
  });
  setActive(root, true);
  if (bg) setActive(bg, max !== 0);
}

/** the ability list items in the list's order: bound by bindDetails */
export function bindAbilityItem(item: UiNode, row: AbilityRow, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(item, true);
  const icon = item.find(ABILITY_ITEM.icon);
  setTexture(icon, icons.get(row.icon));
  const frame = item.find(ABILITY_ITEM.frame);
  const frameSprite = item.find("AbilityCardWidget").components.find((c) => c.spriteRefs)?.spriteRefs?._unitFrameSprite;
  const frameImg = frame.component("Image");
  if (frameImg && frameSprite) frameImg.sprite = frameSprite;
  const has = (p: string) => {
    try {
      return item.find(p);
    } catch {
      return undefined;
    }
  };
  bindCharges(item.find(ABILITY_ITEM.charges), has(ABILITY_ITEM.chargeBg) ?? has(ABILITY_ITEM.chargeBgBeside), row.charged, row.charges);
  setActive(item.find(ABILITY_ITEM.special), false); // the rows carry no special icon in this content set
  const scrim = has(ABILITY_ITEM.scrim);
  if (scrim) setActive(scrim, false);
  setActive(item.find(ABILITY_ITEM.level), row.level !== 0);
  setActive(item.find(ABILITY_ITEM.locked), row.level === 0);
  if (row.level !== 0) setText(item.find(ABILITY_ITEM.level), row.levelText);
  setText(item.find(ABILITY_ITEM.name), row.name);
  setText(item.find(ABILITY_ITEM.type), row.type);
  setActive(item.find(ABILITY_ITEM.leader), row.leader);
  const badge = has(ABILITY_ITEM.badge);
  if (badge) setBadgeContext(badge, { id: row.unitId, index: row.index });
}

const STATE_KEY: Partial<Record<GearSlotState, string>> = {
  "can-equip": "UNIT_DETAILS_GEAR_STATE_EQUIP",
  "can-equip-fails-requirements": "UNIT_DETAILS_GEAR_STATE_EQUIP",
  "can-craft": "UNIT_DETAILS_GEAR_STATE_CRAFT",
  "can-craft-fails-requirements": "UNIT_DETAILS_GEAR_STATE_CRAFT",
  unequipped: "UNIT_DETAILS_GEAR_STATE_FIND",
};

export const childStarting = (n: UiNode, prefix: string) => n.children.find((c) => c.name.startsWith(prefix));

/** the colour each slot state takes, and its icon (the view's gear slot state data) */
const slotLook = (fields: ViewFields, state: GearSlotState) => gearSlotLook(fields, "_serializedFields.GearSlotStateData.", state);

/** The colour and icon a gear slot state takes, from a gear slot state data's fields (keys under `prefix`). */
export function gearSlotLook(fields: Pick<ViewFields, "sprites" | "colors">, prefix: string, state: GearSlotState): { color: Rgba | undefined; sprite: SpriteRef | undefined } {
  const c = (k: string) => fields.colors[prefix + k];
  const s = (k: string) => fields.sprites[prefix + k];
  switch (state) {
    case "equipped":
      return { color: c("EquippedColor"), sprite: s("EquippedSprite") };
    case "can-equip":
      return { color: c("CanEquipColor"), sprite: s("CanEquipSprite") };
    case "can-equip-fails-requirements":
      return { color: c("CanEquipFailsRequirementsColor"), sprite: s("CanEquipSprite") };
    case "can-craft":
      return { color: c("CanCraftColor"), sprite: s("CanCraftSprite") };
    case "can-craft-fails-requirements":
      return { color: c("CanCraftFailsRequirementsColor"), sprite: s("CanCraftSprite") };
    default:
      return { color: c("UnequippedColor"), sprite: s("FindSprite") };
  }
}

/** One gear slot of the details: its state's icon and label, its outline, its background (the next tier's colour once
 *  the tier can go up). `defaultBg`: the background's own colour. */
export function bindGearSlot(slot: UiNode, state: GearSlotState, loc: Loc, fields: ViewFields, canTierUp: boolean, tierUpColor: Rgba, defaultBg: Rgba): void {
  const look = slotLook(fields, state);
  const icon = slot.find("Slot State").component("Image");
  if (icon) {
    if (look.color) icon.color = [...look.color];
    if (look.sprite) icon.sprite = look.sprite;
  }
  const bg = childStarting(slot, "BGa")?.component("Image");
  if (bg) bg.color = canTierUp ? [...tierUpColor] : [...defaultBg];
  const glow = childStarting(slot, "Glow");
  if (glow) {
    const img = glow.component("Image");
    // the outline: the state's colour where it shows (find, equip, combine)
    const outline: Rgba | undefined = state === "unequipped" || state === "can-equip" || state === "can-craft" ? look.color : [1, 1, 1, 1];
    if (img && outline) img.color = [...outline];
    setActive(glow, state === "unequipped" || state === "can-equip" || state === "can-craft");
  }
  const label = childStarting(slot, "State Label");
  if (label) setText(label, STATE_KEY[state] ? loc.t(STATE_KEY[state]) : "");
}

export interface DetailsBindOptions {
  /** the cycle list has more than one unit: the prev / next buttons show */
  cycle: boolean;
  /** the 3D model is still loading: the spinner shows */
  loading: boolean;
  /** located gamedata icons (abilities, the stone, the gold icon) */
  icons: ReadonlyMap<string, ImageRef>;
  /** each gear slot background's own colour, as the prefab has it (taken before the first bind) */
  slotBackgrounds: Rgba[];
  /** the item find feature is open: the FIND buttons' lock marks hide */
  findUnlocked: boolean;
}

/** the view's lock marks on its FIND buttons (the view's own list of them) */
const FIND_LOCKS = "_serializedFields.ItemFindLocks.";

function bindFindLocks(root: UiNode, unlocked: boolean): void {
  const keys = root.components.flatMap((c) => Object.keys(c.nodeRefs ?? {})).filter((k) => k.startsWith(FIND_LOCKS));
  for (const k of keys) {
    const lock = refNode(root, root, k);
    if (lock) setActive(lock, !unlocked);
  }
}

/** The gear slot backgrounds' own colours (taken from a fresh view, before any bind changes them). */
export function slotBackgrounds(view: UiTree, container: string = DETAILS.gearSlots): Rgba[] {
  return view.root.find(container).children.filter((s) => s.name === "Gear Slot").map((s) => {
    const c = childStarting(s, "BGa")?.component("Image")?.color;
    return c ? [...c] : [1, 1, 1, 1];
  });
}

/** the ability list's item: the prefab the scroll rect names, else the item the list holds in the view itself (taken
 *  once: a bind replaces the list's children) */
const abilityTemplates = new WeakMap<UiTree, UiNode>();
function abilityTemplate(view: UiTree): UiNode {
  let t = abilityTemplates.get(view);
  if (!t) {
    const own = view.root.find(DETAILS.abilityContent).children[0];
    t = own ? own.clone() : listItemOf(view, DETAILS.abilities);
    abilityTemplates.set(view, t);
  }
  return t;
}

/** Binds the view to a unit's model. Everything a unit changes is set each time (the view is bound again on cycling). */
export function bindDetails(view: UiTree, m: DetailsModel, loc: Loc, opts: DetailsBindOptions): void {
  const root = view.root;
  const at = (p: string) => root.find(p);
  const fields = viewFields(view);
  for (const h of DETAILS_HIDDEN) setActive(at(h.path), false);
  bindFindLocks(root, opts.findUnlocked);

  setText(at(DETAILS.name), m.name);
  const nameText = at(DETAILS.name).component("Text");
  if (nameText && m.nameColor) nameText.color = m.nameColor;
  setActive(at(DETAILS.cycleLeft), opts.cycle);
  setActive(at(DETAILS.cycleRight), opts.cycle);
  setActive(at(DETAILS.spinner), opts.loading);

  setActive(at(DETAILS.power), m.powerShown);
  setText(at(DETAILS.powerLabel), m.power);
  setText(at(DETAILS.categories), m.categories);
  setActive(at(DETAILS.origin), m.origin !== null);
  if (m.origin) {
    setText(at(DETAILS.originLabel), m.origin.label);
    const img = at(DETAILS.originIcon).component("Image");
    const sprite = m.origin.icon ? lookupSprite(root, "_serializedFields.UnitOriginSpriteLookup", m.origin.icon) : undefined;
    if (img && sprite) img.sprite = sprite;
    if (img) img.enabled = !!m.origin.icon;
  }
  setActive(at(DETAILS.affinity), false); // no unit has an affinity category in this content set's gamedata rule

  setActive(at(DETAILS.training), m.owned);
  if (m.owned) setText(at(DETAILS.level), m.level);

  // promotion (owned) or unlock (locked)
  setActive(at(DETAILS.promotion), m.owned);
  setActive(at(DETAILS.locked), !m.owned);
  setActive(at(DETAILS.lockedRarityContainer), !m.owned);
  if (m.owned) {
    setActive(at(DETAILS.rarity), m.promotable);
    setRarity(at(DETAILS.rarity), m.rarity);
    setText(at(DETAILS.promoteCost), m.promoteCost);
    setTexture(at(DETAILS.promoteCostIcon), opts.icons.get(m.promoteCostIcon));
    setActive(at(DETAILS.promote), m.enoughShards);
    setActive(at(DETAILS.find), !m.enoughShards);
    setText(at(DETAILS.promoCount), m.shards);
    setActive(at(DETAILS.promoteOn), m.promotable);
    setActive(at(DETAILS.promoteOff), !m.promotable);
  } else {
    setRarity(at(DETAILS.lockedRarity), m.rarity);
    setText(at(DETAILS.lockedDescription), m.lockedDescription);
    setActive(at(DETAILS.unlock), m.enoughShards);
    setActive(at(DETAILS.lockedFind), !m.enoughShards);
    const fill = at(DETAILS.lockedProgress).component("Image");
    if (fill) fill.fillAmount = Math.min(1, m.shardFill);
    setText(at(DETAILS.lockedProgressLabel), m.shards);
  }

  // gear: the indicators of the current tier take its colour
  const frame = at(DETAILS.backgroundFrame).component("Image");
  if (frame) frame.color = [...m.gearTierColor];
  const tierText = at(DETAILS.gearTier).component("Text");
  if (tierText) tierText.color = [...m.gearTierColor];
  setActive(at(DETAILS.gear), m.owned);
  if (m.owned) {
    setActive(at(DETAILS.tierUp), m.canTierUp);
    setText(at(DETAILS.gearTier), m.gearTier);
    setText(at(DETAILS.gearStats), "");
    at(DETAILS.gearSlots).children.forEach((slot, i) => {
      setActive(slot, i < m.gear.length);
      const state = m.gear[i];
      if (state) bindGearSlot(slot, state, loc, fields, m.canTierUp, m.nextGearTierColor, opts.slotBackgrounds[i] ?? [1, 1, 1, 1]);
    });
    setActive(at(DETAILS.equipAll), m.canEquipAny);
  }

  setActive(at(DETAILS.skins), m.skins);
  setActive(at(DETAILS.stone), m.stoneButton);
  if (m.stoneButton) {
    const raw = at(DETAILS.stoneImage).component("RawImage");
    const ref = m.stone ? opts.icons.get(m.stone) : undefined;
    if (raw) {
      raw.texture = ref ? { bundle: ref.bundle, pathId: ref.pathId } : null;
      raw.color = [raw.color[0], raw.color[1], raw.color[2], ref ? 1 : 0];
    }
  }
  setActive(at(DETAILS.favorite), m.favorite !== null);
  setActive(at(DETAILS.favoriteIcon), m.favorite === true);
  // the red dots count this unit (the badge model, badges/apply.ts)
  for (const p of Object.values(DETAILS_BADGES)) setBadgeContext(at(p), { id: BigInt(m.definitionId) });

  const template = abilityTemplate(view);
  at(DETAILS.abilityContent).children = m.abilities.map((row) => {
    const item = template.clone();
    bindAbilityItem(item, row, opts.icons);
    for (const h of ABILITY_ITEM_HIDDEN) setActive(item.find(h.path), false);
    return item;
  });
}

/** Gamedata icons the view draws for a model (located by the screen before binding). */
export function detailsIcons(m: DetailsModel): string[] {
  return [...m.abilities.map((a) => a.icon), ...(m.stone ? [m.stone] : []), m.promoteCostIcon].filter(Boolean);
}

/** What the view shows, read back (the test hook and the end-to-end test). */
export interface DetailsTexts {
  name: string;
  level: string | null;
  power: string;
  categories: string;
  origin: string | null;
  gearTier: string | null;
  gear: string[];
  abilities: { name: string; type: string; level: string | null }[];
  promote: "promote" | "find" | "max" | "unlock" | "locked-find";
  shards: string;
  cycle: boolean;
}

export function detailsTexts(view: UiTree): DetailsTexts {
  const at = (p: string) => view.root.find(p);
  const text = (n: UiNode) => n.component("Text")?.text ?? "";
  const owned = at(DETAILS.promotion).active;
  const promote = owned
    ? !at(DETAILS.promoteOn).active
      ? "max"
      : at(DETAILS.promote).active
        ? "promote"
        : "find"
    : at(DETAILS.unlock).active
      ? "unlock"
      : "locked-find";
  return {
    name: text(at(DETAILS.name)),
    level: at(DETAILS.training).active ? text(at(DETAILS.level)) : null,
    power: text(at(DETAILS.powerLabel)),
    categories: text(at(DETAILS.categories)),
    origin: at(DETAILS.origin).active ? text(at(DETAILS.originLabel)) : null,
    gearTier: at(DETAILS.gear).active ? text(at(DETAILS.gearTier)) : null,
    gear: at(DETAILS.gear).active
      ? at(DETAILS.gearSlots)
          .children.filter((s) => s.active)
          .map((s) => {
            const l = childStarting(s, "State Label");
            return l ? text(l) : "";
          })
      : [],
    abilities: at(DETAILS.abilityContent).children.map((item) => ({
      name: text(item.find(ABILITY_ITEM.name)),
      type: text(item.find(ABILITY_ITEM.type)),
      level: item.find(ABILITY_ITEM.level).active ? text(item.find(ABILITY_ITEM.level)) : null,
    })),
    promote,
    shards: owned ? text(at(DETAILS.promoCount)) : text(at(DETAILS.lockedProgressLabel)),
    cycle: at(DETAILS.cycleLeft).active,
  };
}

/**
 * The part of the bound details a guide step names: a gear slot of the current tier (the first that can equip its
 * piece, of a given piece when the id names one; the first not equipped whose piece is not held and can be crafted;
 * the one of a given piece not equipped and not held), or an ability's row in the list (the first that can be
 * upgraded; by its id; the leader ability). The unit is the player's; none when not owned.
 */
export function detailsTarget(view: UiTree, t: DetailsTarget, def: Row, unit: Unit | undefined, owned: Owned, items: ReadonlyMap<number, Row>): UiNode | undefined {
  if (!unit) return undefined;
  const slotNodes = view.root.find(DETAILS.gearSlots).children.filter((s) => s.name === "Gear Slot");
  const slots = gearSlots(def, unit);
  const state = (i: number) => gearSlotState(unit, slots, i, owned, items);
  const rows = (def.abilities as Row[] | undefined) ?? [];
  // the list's rows, in its order (the details sort order): the gamedata index each shows
  const listed = rows.map((a, index) => ({ a, index })).sort((x, y) => Number(x.a.detailsSortOrder ?? 0) - Number(y.a.detailsSortOrder ?? 0));
  const abilityRow = (pick: (a: Row, index: number) => boolean) => view.root.find(DETAILS.abilityContent).children[listed.findIndex((r) => pick(r.a, r.index))];
  let slot = -1;
  switch (t.kind) {
    case "equipGearSlot":
      slot = slots.findIndex((s, i) => (t.item === null || BigInt(s.gearItem) === t.item) && state(i) === "can-equip");
      break;
    case "craftGearSlot":
      slot = craftableUnownedSlot(unit, def, owned, items);
      break;
    case "missingGear":
      slot = slots.findIndex((s, i) => !unit.gearSlotEquipped[i] && BigInt(s.gearItem) === t.item && owned(s.gearItem) <= 0);
      break;
    case "upgradeAbility":
      return abilityRow((_, i) => canUpgradeAbility(def, unit, i, owned));
    case "abilityId":
      return abilityRow((a) => Number(a.id) === t.abilityId);
    case "leaderAbility":
      return abilityRow((a) => a.abilityType === "LEADER");
  }
  const node = slot < 0 ? undefined : slotNodes[slot];
  return node && (refNode(node, node, "_button") ?? node); // the slot's button
}
