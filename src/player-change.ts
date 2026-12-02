// What the server changed in the player, applied to the session's copy (Session.applyPlayer) so every screen shows the
// server's state without fetching the player again: an RPC's InventoryDelta (item counts are differences, units and
// spells come whole, a level up carries its own delta), campaign progress entries (battle starts' and ends'
// responses, and the server's CAMPAIGN_PROGRESS pushes for battles a win opened) and the squad a battle start saved
// (the server keeps the request's squad under its squad_save mode and slot: arcane-server campaign.py _save_squad), and
// quests (player activities): the server's PLAYER_ACTIVITY pushes replace or add one, a claim removes it (the
// watch-a-video quest stays until its last video: the server's push carries the count, the claim never adds to it),
// and events: tier progress and statuses as the server sends them (EVENT_UNLOCKED pushes, battle ends' statuses), a
// tier won (its best stars) and a reward chest claimed.
import { create } from "@bufbuild/protobuf";
import { setFeatureUnlocked } from "./content/lockable-features";
import {
  EventProgressSchema,
  InventoryItemSchema,
  PlayerEnergyTrackerSchema,
  PlayerSquadSelectionSchema,
  type CampaignIdentifier,
  type ClubRole,
  type CampaignProgress,
  type EventProgress,
  type EventStatus,
  AgeGateStatus,
  PlayerActivityType,
  type InventoryDelta,
  type Player,
  type PlayerActivity,
  type PlayerEnergyDailyGifts,
  type PvpScore,
  type PlayerAvailabilityStatus,
  type ReceivePlayerOnlinePopupsStatus,
} from "./gen/serverproto_pb";

/** a squad the server saved: kept per game mode and slot (a campaign's slot is its id) */
export interface SquadSave {
  gameMode: number;
  slot: bigint;
  units: readonly bigint[];
  spells: readonly bigint[];
  leader: bigint;
}

export interface PlayerChange {
  /** the player as the server sent it again (Session.refresh): replaces every field */
  whole?: Player;
  delta?: InventoryDelta;
  campaignProgress?: readonly CampaignProgress[];
  squadSave?: SquadSave;
  /** activities as the server sent them (pushes): each replaces the one with its definition id, or is added */
  activities?: readonly PlayerActivity[];
  /**
   * an activity the server granted the rewards of: its definition id and its count when the claim was sent (the
   * server's push of the new count may arrive before the claim's response)
   */
  claimedActivity?: { id: bigint; at: bigint };
  /** event tier progress as the server sent it (a tier a win opened: EVENT_UNLOCKED pushes): each replaces its tier's, or is added */
  eventProgress?: readonly EventProgress[];
  /** event statuses (attempts, cooldown, refreshes) as the server sent them: each replaces its event's, or is added */
  eventStatuses?: readonly EventStatus[];
  /** an event tier won with the engine's stars: the server keeps the best, a win counting one to three */
  eventWon?: { id: TierId; stars: number };
  /** an event tier whose reward chest the server granted */
  eventChestClaimed?: TierId;
  /** the arena season score as the server holds it after a PvP battle (multiplayer_battle_result) */
  pvpScore?: PvpScore;
  /** the tournament rank after an attack (koth_battle_result's new rank) */
  kothRank?: bigint;
  /** when the next tournament payout is due (koth_send_payout) */
  kothPayoutTimestamp?: bigint;
  /** the emote deck as the server took it (equip_emote) */
  emoteDeck?: readonly bigint[];
  /** when the player's VIP ends (the server's PLAYER_VIP_STATUS_UPDATED push after a VIP card purchase) */
  vipExpire?: bigint;
  /**
   * the guide groups the server gave the player (CONTEXTUAL_MESSAGE_UNLOCK push: added) and took back (the push's
   * auto-completed ones, or one dismiss_contextual_message finished: removed)
   */
  guideGroups?: { unlocked: readonly bigint[]; completed: readonly bigint[] };
  /** features the server unlocked or locked again (LOCKABLE_FEATURE_UPDATED push): each feature's wire value */
  features?: readonly { feature: bigint; unlocked: boolean }[];
  /**
   * the player's club as the server took it: joined or created (its id, name, avatar and the player's role), left
   * (id ""), a role another member or the server's rules gave (CLUB_MEMBER_ROLE_CHANGED push: role alone), the join
   * lock leaving set, when a club was last created, the daily item donations left
   */
  club?: {
    id?: string;
    name?: string;
    avatarId?: bigint;
    role?: ClubRole;
    leftTimestamp?: bigint;
    joinLockLevel?: bigint;
    createdTimestamp?: bigint;
    donationsRemaining?: bigint;
    /** when the daily item donations come back (home_club_donations) */
    donationsReset?: bigint;
    /** when the player may fulfil a clubmate's support request again */
    fulfillCooldown?: bigint;
  };
  /**
   * what the player's profile shows: a name, avatar or frame the server took (update_player_profile), the summoner
   * score (the server's PLAYER_COLLECTION_POWER push), whether the VIP background shows (SHOW_VIP_PROFILE_BG push),
   * whether friends can challenge the player and see when they come online (the settings' toggles, as the server took them)
   */
  profile?: {
    username?: string;
    avatarId?: bigint;
    frameId?: bigint;
    collectionPower?: bigint;
    showVipProfileBg?: boolean;
    availability?: PlayerAvailabilityStatus;
    onlinePopups?: ReceivePlayerOnlinePopupsStatus;
  };
  /** the player's age gate status (the server's AGE_GATE_STATUS push; the name prompt shows while it asks for it) */
  ageGate?: AgeGateStatus;
  /** the tournament payout hour the player picked (update_player_time_settings), the changes made and the next payout */
  timeSettings?: { offset: bigint; changed: bigint; payoutAt: bigint };
  /**
   * an energy's day as the server counted it: today's gifts (claim_energy_gift: the one claimed marked), refills bought (energy_refresh), bonus energy claimed
   * (ad_rewarded_energy), bonus generation started (generate_bonus_energy: its end, and one more claim of it today)
   */
  energyTracker?: { itemId: bigint; dailyGifts?: readonly PlayerEnergyDailyGifts[]; dailyRefreshesPurchased?: bigint; dailyAdRewardCount?: bigint; bonusGenerateEndTimestamp?: bigint; bonusGenerateClaimed?: boolean };
}

/** what every mode's battle start request carries about the squad (pve_battle_start, event_battle_start, …) */
export interface SquadRequest {
  units: bigint[];
  spells: bigint[];
  leaderUnit: bigint;
  squadSave?: { gameMode: number; slot: bigint };
}

/** The squad a successful start saves on the server: the request's, under its squad_save (none without one). */
export function squadSaveOf(req: SquadRequest): SquadSave | undefined {
  if (!req.squadSave) return undefined;
  return { gameMode: req.squadSave.gameMode, slot: req.squadSave.slot, units: [...req.units], spells: [...req.spells], leader: req.leaderUnit };
}

const sameBattle = (a: CampaignIdentifier | undefined, b: CampaignIdentifier | undefined) =>
  !!a && !!b && a.campaignId === b.campaignId && a.mapIndex === b.mapIndex && a.nodeIndex === b.nodeIndex && a.battleIndex === b.battleIndex;

function applyDelta(player: Player, delta: InventoryDelta): void {
  for (const d of delta.items) {
    const held = player.itemInventory.find((i) => i.id === d.id);
    if (held) held.count += d.count;
    else player.itemInventory.push(create(InventoryItemSchema, { id: d.id, count: d.count }));
  }
  for (const u of delta.units) {
    const i = player.unitInventory.findIndex((x) => x.definitionId === u.definitionId);
    if (i >= 0) player.unitInventory[i] = u;
    else player.unitInventory.push(u);
  }
  for (const s of delta.spells) {
    const i = player.spellInventory.findIndex((x) => x.definitionId === s.definitionId);
    if (i >= 0) player.spellInventory[i] = s;
    else player.spellInventory.push(s);
  }
  const up = delta.playerLevelUp;
  if (up) {
    player.level = up.playerLevel;
    if (up.inventoryDelta) applyDelta(player, up.inventoryDelta);
  }
  // the passholder tier rewards the server paid with this change (a tier reached by XP, a tier bought, a pass bought)
  const tiers = delta.passportSeasonLevelUp?.inventoryDelta;
  if (tiers) applyDelta(player, tiers);
}

/** Applies a change to the player in place. */
export function applyChange(player: Player, change: PlayerChange): void {
  if (change.whole) Object.assign(player, change.whole);
  if (change.delta) applyDelta(player, change.delta);
  for (const cp of change.campaignProgress ?? []) {
    const i = player.campaignProgress.findIndex((x) => sameBattle(x.campaignIdentifier, cp.campaignIdentifier));
    if (i >= 0) player.campaignProgress[i] = cp;
    else player.campaignProgress.push(cp);
  }
  const sq = change.squadSave;
  if (sq) {
    const saved = create(PlayerSquadSelectionSchema, { gameMode: sq.gameMode, slot: sq.slot, unitIds: [...sq.units], spellIds: [...sq.spells], leaderUnitId: sq.leader });
    const i = player.squadSelections.findIndex((s) => s.gameMode === sq.gameMode && s.slot === sq.slot);
    if (i >= 0) player.squadSelections[i] = saved;
    else player.squadSelections.push(saved);
  }
  for (const a of change.activities ?? []) {
    const i = player.activities.findIndex((x) => x.definitionId === a.definitionId);
    if (i >= 0) player.activities[i] = a;
    else player.activities.push(a);
  }
  for (const f of change.features ?? []) setFeatureUnlocked(player, f.feature, f.unlocked);
  const gg = change.guideGroups;
  if (gg) {
    const ids = player.unlockedContextualMessageGroupIds.filter((id) => !gg.completed.includes(id));
    for (const id of gg.unlocked) if (!ids.includes(id)) ids.push(id);
    player.unlockedContextualMessageGroupIds = ids;
  }
  for (const e of change.eventProgress ?? []) upsertProgress(player, e);
  for (const st of change.eventStatuses ?? []) {
    const i = player.eventStatus.findIndex((x) => x.eventContentId === st.eventContentId);
    if (i >= 0) player.eventStatus[i] = st;
    else player.eventStatus.push(st);
  }
  if (change.eventWon) {
    const { id, stars } = change.eventWon;
    const held = progressOf(player, id) ?? upsertProgress(player, create(EventProgressSchema, { id: { eventContentId: id.eventContentId, tierIndex: id.tierIndex } }));
    const won = BigInt(Math.min(Math.max(stars, 1), 3));
    if (won > held.starCount) held.starCount = won;
  }
  if (change.eventChestClaimed) {
    const held = progressOf(player, change.eventChestClaimed);
    if (held) held.rewardChestClaimed = true;
  }
  if (change.claimedActivity) claimActivity(player, change.claimedActivity.id, change.claimedActivity.at);
  if (change.vipExpire !== undefined) player.vipExpireTimestamp = change.vipExpire;
  if (change.pvpScore) player.pvpScore = change.pvpScore;
  if (change.kothRank !== undefined) player.kothRank = change.kothRank;
  if (change.emoteDeck) player.emoteDeck = [...change.emoteDeck];
  if (change.kothPayoutTimestamp !== undefined) player.kothPayoutTimestamp = change.kothPayoutTimestamp;
  const cl = change.club;
  if (cl) {
    if (cl.id !== undefined) player.clubId = cl.id;
    if (cl.name !== undefined) player.clubName = cl.name;
    if (cl.avatarId !== undefined) player.clubAvatarId = cl.avatarId;
    if (cl.role !== undefined) player.clubRole = cl.role;
    if (cl.leftTimestamp !== undefined) player.leftClubTimestamp = cl.leftTimestamp;
    if (cl.joinLockLevel !== undefined) player.joinClubLockLevel = cl.joinLockLevel;
    if (cl.createdTimestamp !== undefined) player.createClubTimestamp = cl.createdTimestamp;
    if (cl.donationsRemaining !== undefined) player.clubItemDonationsRemaining = cl.donationsRemaining;
    if (cl.donationsReset !== undefined) player.clubItemDonationsResetTimestamp = cl.donationsReset;
    if (cl.fulfillCooldown !== undefined) player.clubSupportFulfillCooldownExpireTimestamp = cl.fulfillCooldown;
  }
  if (change.ageGate !== undefined) player.ageGateStatus = change.ageGate;
  const pr = change.profile;
  if (pr) {
    if (pr.username !== undefined) player.username = pr.username;
    if (pr.avatarId !== undefined) player.avatarId = pr.avatarId;
    if (pr.frameId !== undefined) player.profileFrameId = pr.frameId;
    if (pr.collectionPower !== undefined) player.collectionPower = pr.collectionPower;
    if (pr.showVipProfileBg !== undefined) player.showVipProfileBg = pr.showVipProfileBg;
    if (pr.availability !== undefined) player.availibilityStatus = pr.availability;
    if (pr.onlinePopups !== undefined) player.receivePlayerOnlinePopups = pr.onlinePopups;
  }
  const ts = change.timeSettings;
  if (ts) {
    player.kothPayoutCustomTimeOffset = ts.offset;
    player.timeSettingsChangedCount = ts.changed;
    player.kothPayoutTimestamp = ts.payoutAt;
  }
  const et = change.energyTracker;
  if (et) {
    let t = player.energyTrackers.find((x) => x.itemId === et.itemId);
    if (!t) player.energyTrackers.push((t = create(PlayerEnergyTrackerSchema, { itemId: et.itemId })));
    if (et.dailyGifts) t.dailyGifts = [...et.dailyGifts];
    if (et.dailyRefreshesPurchased !== undefined) t.dailyRefreshesPurchased = et.dailyRefreshesPurchased;
    if (et.dailyAdRewardCount !== undefined) t.dailyAdRewardCount = et.dailyAdRewardCount;
    if (et.bonusGenerateEndTimestamp !== undefined) t.bonusGenerateEndTimestamp = et.bonusGenerateEndTimestamp;
    if (et.bonusGenerateClaimed) t.dailyBonusGenerateClaims += 1n;
  }
}

/**
 * A claimed activity leaves the player. The watch-a-video quest leaves only with its last video (`at` + 1 reaching the
 * videos required, counted from where it stood when the claim was sent); before that the claim changes nothing: the
 * count is the server's, pushed with the claim's response.
 */
function claimActivity(player: Player, id: bigint, at: bigint): void {
  const i = player.activities.findIndex((a) => a.definitionId === id);
  const a = player.activities[i];
  if (!a) return;
  if (a.type === PlayerActivityType.DAILY_WATCH_AD_PLAYER_ACTIVITY && at + 1n < a.requiredValue) return;
  player.activities.splice(i, 1);
}

/** an event tier (EventIdentifier's fields) */
export interface TierId {
  eventContentId: bigint;
  tierIndex: bigint;
}

const sameTier = (a: TierId | undefined, b: TierId | undefined) => !!a && !!b && a.eventContentId === b.eventContentId && a.tierIndex === b.tierIndex;

function progressOf(player: Player, id: TierId): EventProgress | undefined {
  return player.eventProgress.find((p) => sameTier(p.id, id));
}

function upsertProgress(player: Player, e: EventProgress): EventProgress {
  const i = player.eventProgress.findIndex((x) => sameTier(x.id, e.id));
  if (i >= 0) player.eventProgress[i] = e;
  else player.eventProgress.push(e);
  return e;
}

/** the player has to see the name prompt (the server's age gate status asks for it) */
export const needsNamePrompt = (p: Pick<Player, "ageGateStatus">): boolean => p.ageGateStatus === AgeGateStatus.NEEDS_TO_SEE_AGE_GATE;
