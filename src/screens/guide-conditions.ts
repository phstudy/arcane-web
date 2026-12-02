// A guide group's display condition: what must hold for the player before the group may show (the server decides
// which groups the player has; this only holds one back until, e.g., a unit can be trained). Most take a content id
// (a unit, a spell, an activity, a campaign, a gear item or tier, a season); 0 means "any" where the game allows it,
// and for the conditions that need a content id 0 never holds. What the player data does not hold (whether the club
// is on an expedition, the store's tabs, the store's stamp reward) comes in GuideFacts; a fact not known counts as
// not met, so its group waits rather than show a step that does not apply.
import type { Gamedata, Row } from "../content/gamedata";
import { StoreItemSize, type Player, type Unit } from "../gen/serverproto_pb";
import { attemptInfo } from "./campaign-attempts";
import { battleRow, type Ident } from "./campaign-data";
import type { GuideGroup } from "./guide-data";
import { entryCost } from "./instant-battle";
import { canEquipGear, canPromote, canUpgradeAbility, isVip, ownedBy, promotionTable, trainingStatus, trainingTable, unitCraftingUnownedAt, UPGRADE_TABLES, usableGear, type Owned } from "./unit-upgrades";

export const CONDITION_TABLES = [...UPGRADE_TABLES, "spell", "campaign", "vipPerks"];

/** what the conditions read beyond the player and the gamedata */
export interface GuideFacts {
  /** epoch seconds */
  now: number;
  /** the passholder season active now (null: none) */
  activePassportSeason?: bigint | null;
  /** the club is on an expedition the player has entered */
  inActiveExpedition?: boolean;
  /** the store's tabs' item sizes (a tab of the platform's own bundles has its own size) */
  storeTabTypes?: ReadonlySet<number>;
  /** the stamps feature shows (the served settings: stamps-data.ts showStamps) */
  stampsShown?: boolean;
  /** the store's stamp status answered (the game then holds a stamp reward record) */
  stampReward?: boolean;
}

/** the store tab item sizes the conditions look for */
const STORE_TAB = { magicLeap: StoreItemSize.MAGIC_LEAP, hyperDrive: StoreItemSize.HYPER_DRIVE } as const;

const categoriesOf = (row: Row | undefined): number[] => ((row?.categories as unknown[] | undefined) ?? []).map(Number);

/** whether the group's display condition holds (`gd` with CONDITION_TABLES loaded) */
export function passesCondition(g: Pick<GuideGroup, "condition" | "conditionContent">, player: Player, gd: Gamedata, facts: GuideFacts = { now: 0 }): boolean {
  const owned = ownedBy(player);
  const defs = gd.byId("unit");
  const content = g.conditionContent;
  const units = (): Unit[] => player.unitInventory.filter((u) => content === 0n || u.definitionId === content);
  const constant = (key: string): unknown => gd.single("constants")[key];
  const inCategory = (u: Unit, key: string) => categoriesOf(defs.get(Number(u.definitionId))).includes(Number(constant(key) ?? -1));
  const canTrain = (u: Unit) => trainingStatus(u, Number(player.level), owned, trainingTable(gd)) === "can-train";
  const canEquip = (u: Unit) => canEquipGear(u, defs.get(Number(u.definitionId)), owned, gd.byId("inventoryItem"));
  switch (g.condition) {
    case "NONE":
      return true;
    case "UNIT_CAN_BE_TRAINED":
      return units().some(canTrain);
    case "HERO_CAN_BE_TRAINED":
    case "VILLAIN_CAN_BE_TRAINED": {
      // a named unit: its training status alone; any: a unit of the category
      if (content !== 0n) return units().some(canTrain);
      const key = g.condition === "HERO_CAN_BE_TRAINED" ? "heroUnitCategory" : "villainUnitCategory";
      return player.unitInventory.some((u) => inCategory(u, key) && canTrain(u));
    }
    case "UNIT_CAN_BE_UNLOCKED": {
      const t = promotionTable(gd);
      const ids = content === 0n ? [...defs.keys()] : [Number(content)];
      return ids.some((id) => !player.unitInventory.some((u) => u.definitionId === BigInt(id)) && !!defs.get(id) && canPromote(defs.get(id)!, undefined, owned, t));
    }
    case "UNIT_CAN_BE_PROMOTED": {
      const t = promotionTable(gd);
      return units().some((u) => !!defs.get(Number(u.definitionId)) && canPromote(defs.get(Number(u.definitionId))!, u, owned, t));
    }
    case "UNIT_CAN_EQUIP_GEAR":
      return units().some(canEquip);
    case "HERO_CAN_EQUIP_GEAR":
    case "VILLAIN_CAN_EQUIP_GEAR": {
      const key = g.condition === "HERO_CAN_EQUIP_GEAR" ? "heroUnitCategory" : "villainUnitCategory";
      return units().some((u) => inCategory(u, key) && canEquip(u));
    }
    case "UNIT_ABILITY_CAN_BE_UPGRADED":
      return units().some((u) => {
        const def = defs.get(Number(u.definitionId));
        const n = ((def?.abilities as Row[] | undefined) ?? []).length;
        return !!def && Array.from({ length: n }, (_, i) => i).some((i) => canUpgradeAbility(def, u, i, owned));
      });
    case "SPELL_CAN_BE_UNLOCKED": {
      const spells = gd.byId("spell");
      const ids = content === 0n ? [...spells.keys()] : [Number(content)];
      return ids.some((id) => {
        const level0 = ((spells.get(id)?.levels ?? []) as { recipe?: { ingredients?: { itemId: number; count: number }[] } }[])[0];
        const need = level0?.recipe?.ingredients ?? [];
        return !player.spellInventory.some((sp) => sp.definitionId === BigInt(id)) && need.length > 0 && need.every((i) => owned(Number(i.itemId)) >= Number(i.count));
      });
    }
    case "PLAYER_ACTIVITY_CAN_BE_CLAIMED": {
      // the game asks for a named activity (0: an error, never met)
      if (content === 0n) return false;
      const a = player.activities.find((x) => x.definitionId === content);
      return !!a && a.currentValue >= a.requiredValue;
    }
    case "PLAYER_IS_IN_CLUB":
      return player.clubId !== "";
    case "PASSPORT_SEASON_ACTIVE":
      return facts.activePassportSeason !== undefined && facts.activePassportSeason !== null && facts.activePassportSeason === content;
    case "CAMPAIGN_HAS_INSTANT_BATTLE_AVAILABLE":
      return content !== 0n && hasInstantBattle(gd, player, Number(content), owned, facts.now);
    case "CAN_EQUIP_AND_DOESNT_OWN_GEAR_ITEM":
      return content !== 0n && owned(Number(content)) < 1 && usableGear(player.unitInventory, defs, gd.byId("inventoryItem")).has(Number(content));
    case "ANY_UNIT_CAN_CRAFT_ANY_UNOWNED_GEAR_AT_GEAR_TIER":
      return content !== 0n && canCraftUnownedAt(player, gd, Number(content), owned);
    case "PLAYER_IN_ACTIVE_EXPEDITION":
      return facts.inActiveExpedition === true;
    case "PLAYER_NOT_IN_ACTIVE_EXPEDITION":
      return facts.inActiveExpedition === false;
    case "STAMPS_AVAILABLE":
      return facts.stampsShown === true && facts.stampReward === true;
    case "SOCIAL_PVP_AVAILABLE":
      return constant("socialPvpKillSwitch") !== true;
    case "MAGIC_LEAP_AVAILABLE":
      return facts.storeTabTypes?.has(STORE_TAB.magicLeap) === true;
    case "HYPER_DRIVE_BUNDLE_AVAILABLE":
      return facts.storeTabTypes?.has(STORE_TAB.hyperDrive) === true;
    case "QUEST_REWARD_MULTIPLIER_AVAILABLE":
      return player.questRewardMultiplier > 1;
    default:
      return true;
  }
}

/** an owned unit at gear tier `tier` with a slot not equipped whose piece is not held and can be crafted */
function canCraftUnownedAt(player: Player, gd: Gamedata, tier: number, owned: Owned): boolean {
  return unitCraftingUnownedAt(player, gd, tier, owned) !== undefined;
}

/** a three-star battle of the campaign with an attempt left (or no limit) whose entry cost is on hand */
function hasInstantBattle(gd: Gamedata, player: Player, campaignId: number, owned: Owned, now: number): boolean {
  return instantBattles(gd, player, campaignId, now).some(({ row }) => {
    const cost = entryCost(row);
    return !cost || owned(cost.itemId) >= cost.count;
  });
}

/** the campaign's battles won with three stars that have an attempt left (or no limit), in the player's progress order */
function instantBattles(gd: Gamedata, player: Player, campaignId: number, now: number): { ident: Ident; row: Row }[] {
  const vip = isVip(player, now);
  return player.campaignProgress.flatMap((p) => {
    const i = p.campaignIdentifier;
    if (!i || Number(i.campaignId) !== campaignId || Number(p.starLevel) !== 3) return [];
    const ident = { campaignId, mapIndex: Number(i.mapIndex), nodeIndex: Number(i.nodeIndex), battleIndex: Number(i.battleIndex) };
    let row: Row;
    try {
      row = battleRow(gd, ident);
    } catch {
      return [];
    }
    const a = attemptInfo(gd, player, ident, vip, now);
    return a && a.remaining === 0 ? [] : [{ ident, row }];
  });
}

/** the furthest battle of the campaign that can be won instantly (three stars, an attempt left), as a guide step names it */
export function furthestInstantBattle(gd: Gamedata, player: Player, campaignId: number, now: number): Ident | null {
  const key = (i: Ident) => [i.mapIndex, i.nodeIndex, i.battleIndex];
  const later = (a: Ident, b: Ident) => {
    const [x, y] = [key(a), key(b)];
    for (let k = 0; k < 3; k++) if (x[k] !== y[k]) return x[k]! > y[k]!;
    return false;
  };
  return instantBattles(gd, player, campaignId, now).reduce<Ident | null>((best, { ident }) => (!best || later(ident, best) ? ident : best), null);
}
