// Lockable features: their wire values (Player.unlocked_features / disabled_features hold them; the server unlocks a
// feature when the player meets its gamedata rule) and their gamedata entries (the texts a locked feature shows).
// The values follow the gamedata schema's enum order, as arcane-server lists it; "-" keeps the place of a feature this
// client never gates (named only by one content set's own campaign or platform), so no name resolves to it.
import type { Player } from "../gen/serverproto_pb";
import type { Gamedata, Row } from "./gamedata";

const NAMES = (
  "INVALID VILLAIN_CAMPAIGN PVP CLUBS FRIENDS NEWSLETTER DAILY_LOGIN PLAYER_COLLECTION_POWER PASSPORT_SEASON PINS " +
  "GRAND_CAMPAIGN AUTO_BATTLE DAILY_EVENTS SCHEDULED_EVENTS TOWER TUTORIAL_BATTLE SHIPMENTS STORE INSTANT_BATTLE " +
  "INBOX DAILY_ENERGY_GIFT CLUB_DUNGEON BATTLE_VICTORY_NAV_BUTTONS DAILY_LOGIN_BONUS AD_REWARDED_ENERGY " +
  "STORE_AD_REWARD PVE_RETREAT DISABLE_MANA_HELPING_HAND ITEM_FIND CLUB_DUNGEON_BONUS_ATTEMPTS BONUS_GENERATE_ENERGY " +
  "DAILY_ACTIVITY_AD_REWARD CHAT KOTH SORCERER_STONE CLUB_WAR DAILY_REWARD HERO_CAMPAIGN VIP VIP_TOWER_INSTANT_BATTLE " +
  "UNIT_DETAILS_EQUIP_ALL BONUS_LOOT_UI SAVED_SQUADS ACCOUNT_LINKING SKIP_TUTORIAL TIME_SETTINGS PVP_RETREAT " +
  "KOTH_RETREAT UNIT_FAVORITE TRANSACTION_LOG_ARCHIVER EMAIL_CONNECT RAIDS QUESTS LEADERBOARD_CHALLENGE " +
  "LIMITED_TIME_ARENA ASCENSION_CAMPAIGN SIDE_CAMPAIGNS HEALTH_BAR_PIPS - LTA_RETREAT " +
  "SPECIAL_OFFER_DYNAMIC_MESSAGES EXPEDITIONS GLOBAL_CHAT_MESSAGE_SEND REAL_MONEY_PURCHASING PUSH_NOTIFICATIONS " +
  "FRIEND_GIFTING_IAP SOCIAL_PVP SOCIAL_PVP_RETREAT -"
).split(" ");

/** A feature's wire value by its name, for names the code gives: a name not in the list throws (a typo must not open it). */
export function featureId(name: string): number {
  const i = name === "-" ? -1 : NAMES.indexOf(name);
  if (i < 0) throw new Error(`no lockable feature named ${name}`);
  return i;
}

/** A feature's wire value by a name the gamedata gives (0, none, when this client does not know it). */
export function gamedataFeatureId(name: string): number {
  const i = name === "-" ? -1 : NAMES.indexOf(name);
  return i < 0 ? 0 : i;
}

/** A feature is open for the player: none named, or unlocked and not disabled. */
export function featureUnlocked(p: Pick<Player, "unlockedFeatures" | "disabledFeatures">, feature: number): boolean {
  if (!feature) return true;
  const f = BigInt(feature);
  return !p.disabledFeatures.includes(f) && p.unlockedFeatures.includes(f);
}

/** Records that the server unlocked (or locked again) a feature, as its `feature` number: the one place the unlocked list is edited. */
export function setFeatureUnlocked(p: Pick<Player, "unlockedFeatures">, feature: bigint, unlocked: boolean): void {
  const held = p.unlockedFeatures.includes(feature);
  if (unlocked && !held) p.unlockedFeatures.push(feature);
  if (!unlocked && held) p.unlockedFeatures = p.unlockedFeatures.filter((x) => x !== feature);
}

/** A feature the server turned off for the player (its disabled list), whatever its unlock state. */
export function featureDisabled(p: Pick<Player, "disabledFeatures">, feature: number): boolean {
  return feature !== 0 && p.disabledFeatures.includes(BigInt(feature));
}

/**
 * The Loc key of the message a tap on a closed feature says: the generic "coming soon" one while the feature is
 * disabled (or its entry has no locked text), else its entry's locked text (what unlocks it).
 */
export function lockedMessageKey(gd: Gamedata, p: Pick<Player, "disabledFeatures">, name: string): string {
  if (featureDisabled(p, gamedataFeatureId(name))) return "FEATURE_LOCKED_GENERIC";
  return String(featureEntry(gd, name)?.lockedDescriptionKey ?? "") || "FEATURE_LOCKED_GENERIC";
}

/** The gamedata entry of a feature (lockableFeatures lists), by its name. */
export function featureEntry(gd: Gamedata, name: string): Row | undefined {
  for (const l of gd.table("lockableFeatures")) for (const e of (l.lockableFeaturesList as Row[] | undefined) ?? []) if (e.feature === name) return e;
  return undefined;
}
