// What a guide step's id names when the view answers it itself ("*…", not a field of the view): a list's entry chosen
// by the player's state (the first unit that can be trained, the reward showing an item, the furthest battle that can
// be won instantly…), a part of the header, a tab. Each view reads its own ids as the game does: split at ':' (the
// gear view's item find id at ';'), a known first part, numbers that parse. One table (TARGETS) holds the reading for
// every view the guide data names such ids on; a screen answers the ids of its view for the tree it bound
// (answerPointAt) and the guide asks the tree (pointAtOf).
import type { UiNode, UiTree } from "../ui/tree";

const isUint = (s: string | undefined): s is string => s !== undefined && /^\d+$/.test(s);
const isInt = (s: string | undefined): s is string => s !== undefined && /^-?\d+$/.test(s);

/** a hero or villain category suffix of a collection id ("_hero", "_villain"), the plain id without */
export type UnitSide = "hero" | "villain" | null;
function side(id: string, prefix: string): UnitSide | undefined {
  if (!id.startsWith(prefix)) return undefined;
  return id.endsWith("_hero") ? "hero" : id.endsWith("_villain") ? "villain" : null;
}

export type InventoryTarget =
  | { kind: "train" | "abilityUpgrade" | "equipGear"; side: UnitSide }
  | { kind: "firstUnlocked" }
  | { kind: "unit"; unitId: bigint }
  | { kind: "craftGear"; tier: number };

/** the collection's characters list */
function inventory(id: string): InventoryTarget | null {
  for (const [prefix, kind] of [
    ["*train_unit", "train"],
    ["*ability_upgrade_unit", "abilityUpgrade"],
    ["*equip_gear_unit", "equipGear"],
  ] as const) {
    const s = side(id, prefix);
    if (s !== undefined) return { kind, side: s };
  }
  if (id === "*first_unlocked_unit") return { kind: "firstUnlocked" };
  const p = id.split(":");
  if (p.length !== 2) return null;
  if (p[0] === "*unit" && isUint(p[1])) return { kind: "unit", unitId: BigInt(p[1]) };
  if (p[0] === "*can_craft_any_unowned_gear" && isUint(p[1])) return { kind: "craftGear", tier: Number(p[1]) };
  return null;
}

export type DetailsTarget =
  | { kind: "equipGearSlot"; item: bigint | null }
  | { kind: "upgradeAbility" }
  | { kind: "abilityId"; abilityId: number }
  | { kind: "leaderAbility" }
  | { kind: "craftGearSlot" }
  | { kind: "missingGear"; item: bigint };

/** a unit's details */
function details(id: string): DetailsTarget | null {
  const p = id.split(":");
  if (id.startsWith("*equip_gear_slot")) return p.length > 1 ? (isUint(p[1]) ? { kind: "equipGearSlot", item: BigInt(p[1]) } : null) : { kind: "equipGearSlot", item: null };
  if (id === "*upgrade_ability") return { kind: "upgradeAbility" };
  if (id.startsWith("*ability_id")) return p.length === 2 && isInt(p[1]) ? { kind: "abilityId", abilityId: Number(p[1]) } : null;
  if (id === "*leader_ability") return { kind: "leaderAbility" };
  if (id === "*can_craft_any_unowned_gear") return { kind: "craftGearSlot" };
  if (id.startsWith("*empty_unowned_gear_slot_item")) return p.length === 2 && isUint(p[1]) ? { kind: "missingGear", item: BigInt(p[1]) } : null;
  return null;
}

/** an entry of the item find list (what the list chooses) and the part of it (a button field, or its reward showing an item) */
export type ItemFindEntry = { kind: "campaignReward"; item: bigint };
export type ItemFindPart = { kind: "field"; field: "_battleButton" | "_instantBattleButton" | "_goButton" } | { kind: "reward"; item: bigint };
export type GearTarget = { kind: "itemFind"; entry: ItemFindEntry; part: ItemFindPart } | { kind: "combine"; column: number };

function itemFindPart(id: string): ItemFindPart | null {
  if (id === "_battleButton" || id === "_instantBattleButton" || id === "_goButton") return { kind: "field", field: id };
  const p = id.split(":");
  return p.length === 2 && p[0] === "*reward" && isUint(p[1]) ? { kind: "reward", item: BigInt(p[1]) } : null;
}

/** the gear item's view: where to find it, what it is made of */
function gear(id: string): GearTarget | null {
  const s = id.split(";");
  if (s.length >= 3 && s[0] === "*item_find") {
    const e = s[1]!.split(":");
    const part = itemFindPart(s[2]!);
    // (the module also reads "*campaign:<5 parts>", an address no guide step uses)
    if (e.length === 2 && e[0] === "*campaign_reward" && isUint(e[1]) && part) return { kind: "itemFind", entry: { kind: "campaignReward", item: BigInt(e[1]) }, part };
    return null;
  }
  const p = id.split(":");
  return p.length === 2 && p[0] === "*combine" && isInt(p[1]) && Number(p[1]) >= 0 ? { kind: "combine", column: Number(p[1]) } : null;
}

export type SquadTarget = { kind: "emptyUnitSlot" | "emptySpellSlot" | "leaderUnit" | "healthBar" };
function squad(id: string): SquadTarget | null {
  const kinds: Record<string, SquadTarget["kind"]> = {
    "*empty_slottable_unit": "emptyUnitSlot",
    "*empty_slottable_spell": "emptySpellSlot",
    "*leader_unit": "leaderUnit",
    "*health_bar": "healthBar",
  };
  const kind = kinds[id];
  return kind ? { kind } : null;
}

const exactly =
  <T extends string>(...ids: T[]) =>
  (id: string): { kind: T } | null =>
    (ids as string[]).includes(id) ? { kind: id as T } : null;

/** "<prefix>:<number>" */
const numbered =
  (prefix: string, parse: (s: string | undefined) => s is string = isUint) =>
  (id: string): { value: bigint } | null => {
    const p = id.split(":");
    return p.length === 2 && p[0] === prefix && parse(p[1]) ? { value: BigInt(p[1]) } : null;
  };

export type CampaignTarget = { kind: "reward"; map: number } | { kind: "furthestInstantWin"; hard: boolean; field: string } | { kind: "address"; campaign: bigint; chapter: number; x: number; y: number; field: string };
function campaign(id: string): CampaignTarget | null {
  const p = id.split(":");
  if (p.length === 2 && p[0] === "*reward") return isInt(p[1]) ? { kind: "reward", map: Number(p[1]) } : null;
  if (p.length === 2 && (p[0] === "*furthest_instant_win_normal" || p[0] === "*furthest_instant_win_hard")) return { kind: "furthestInstantWin", hard: p[0].endsWith("hard"), field: p[1]! };
  if (p.length === 5 && isUint(p[0]) && isInt(p[1]) && isInt(p[2]) && isInt(p[3])) return { kind: "address", campaign: BigInt(p[0]), chapter: Number(p[1]), x: Number(p[2]), y: Number(p[3]), field: p[4]! };
  return null;
}

export type PassLevelTarget = { level: number; part: "premium" | "free" | "platinum" };
function passLevel(id: string): PassLevelTarget | null {
  const p = id.split(":");
  const part = { "*premium": "premium", "*free": "free", "*platinum": "platinum" } as const;
  const which = part[p[2] as keyof typeof part];
  return p.length === 3 && p[0] === "*level" && isInt(p[1]) && which ? { level: Number(p[1]), part: which } : null;
}

export type EventTarget = { kind: "group"; group: bigint; field: string } | { kind: "tier"; index: number; field: string };
function eventView(id: string): EventTarget | null {
  const p = id.split(":");
  if (p.length !== 3) return null;
  if (p[0] === "*event_group" && isUint(p[1])) return { kind: "group", group: BigInt(p[1]), field: p[2]! };
  if (p[0] === "*event_tier" && isInt(p[1])) return { kind: "tier", index: Number(p[1]), field: p[2]! };
  return null;
}

/**
 * Each view's reading of its own ids, by the view's name as the guide data names it (the original's view classes; a
 * prefab running as two classes, the event view, is named by the class it runs as: see nameView).
 */
export const TARGETS = {
  UnitInventoryView: inventory,
  UnitDetailsView: details,
  UnitGearView: gear,
  SquadSelectView: squad,
  SpellListView: exactly("*first_unselected"),
  BattleVictoryView: numbered("*item"),
  CampaignNodeDetailsView: numbered("*reward"),
  CampaignView: campaign,
  HudView: exactly("*grand_energy_icon", "*expedition_energy_icon"),
  KothLobbyView: exactly("*opponent_name", "*opponent_power", "*opponent_battle"),
  PassportSeasonLevelsView: passLevel,
  PassportSeasonTabView: exactly("*tab_levels", "*tab_activities"),
  ScheduledEventView: eventView,
  DailyEventView: eventView,
  TowerSelectView: (id: string): { tower: bigint; map: bigint } | null => {
    const p = id.split(":");
    return p.length >= 3 && p[0] === "*tower" && isUint(p[1]) && isUint(p[2]) ? { tower: BigInt(p[1]), map: BigInt(p[2]) } : null;
  },
} satisfies Record<string, (id: string) => object | null>;

export type TargetView = keyof typeof TARGETS;
export type TargetOf<V extends TargetView> = NonNullable<ReturnType<(typeof TARGETS)[V]>>;

/** what `view` reads the id `id` as (null: not one of its ids, or a view that answers none) */
export function readTarget(view: string, id: string): object | null {
  const read = (TARGETS as Record<string, (id: string) => object | null>)[view];
  return read ? read(id) : null;
}

const answers = new WeakMap<UiTree, (id: string) => UiNode | undefined>();

/**
 * A screen answers its view's own ids for the tree it bound: `find` gets what the id names (TARGETS) and gives the node
 * (it may bring it into view first, as a list scrolls to its entry); none: nothing on screen is that (no unit can be
 * trained, the reward is not in the list).
 */
export function answerPointAt<V extends TargetView>(tree: UiTree, view: V, find: (target: TargetOf<V>) => UiNode | undefined): void {
  answers.set(tree, (id) => {
    const t = TARGETS[view](id) as TargetOf<V> | null;
    return t ? find(t) : undefined;
  });
}

/** a tree drawn for a part of a view (view-parts.ts treeOf): answered by the view it was taken from */
const partOf = new WeakMap<UiTree, UiTree>();

/** `part` shows a part of `view`: the guide's ids on it are answered as the view's (whatever the view answers then) */
export function answerAsView(part: UiTree, view: UiTree): void {
  partOf.set(part, partOf.get(view) ?? view);
}

/** the node a view's own id names on the bound `tree`, if its screen answers it */
export function pointAtOf(tree: UiTree, id: string): UiNode | undefined {
  return answers.get(partOf.get(tree) ?? tree)?.(id);
}

/**
 * The view classes the guide data names whose prefab's root is named otherwise: the prefab runs as either, by what it
 * shows (the event view's prefab as the scheduled or the daily events' view, the ability upgrade's as a unit ability's
 * or a spell's).
 */
export const VIEW_CLASSES = {
  ui_view_eventview: ["ScheduledEventView", "DailyEventView"],
  ui_view_abilityupgradeview: ["UnitAbilityUpgradeView", "SpellUpgradeView"],
} as const;
type ViewClass = (typeof VIEW_CLASSES)[keyof typeof VIEW_CLASSES][number];

/** Names a view tree by the view class it runs as (VIEW_CLASSES), the name the guide's steps show over. */
export function nameView(tree: UiTree, typeName: ViewClass): void {
  tree.root.name = typeName;
}
