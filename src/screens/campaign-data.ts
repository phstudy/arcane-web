// The campaign as the campaign screens read it: the structure from gamedata `campaign` (campaign → maps → nodes →
// battles; each node of the v29 set has one battle), the player's place in it from Player.campaign_progress. The
// server opens a battle by sending its progress entry (star_level 0 until won; arcane-server handlers/campaign.py
// push_unlocked_battles), so a battle without an entry is locked, and a campaign without any entry is not open yet.
// Squads follow gamedata `battleRestriction` as arcane-server's battle_restrictions.py checks them.
import { create } from "@bufbuild/protobuf";
import type { Gamedata, Row } from "../content/gamedata";
import { PveBattleStartRequestSchema, PveBattleStartResponseSchema, type BattleNode, type Player, type PveBattleStartRequest, type Unit } from "../gen/serverproto_pb";
import { writeLastBattle } from "./campaign-marker";
import { compareNameKeys } from "./collection-data";
import type { Squad, SquadSlot, SquadTarget } from "./squad-target";

/** the gamedata tables the campaign screens (selector, map, node details, squad select) read: one list for all */
export const CAMPAIGN_TABLES = ["campaign", "campaignGroup", "battleRestriction", "unit", "unitCategory", "spell", "inventoryItem", "constants", "vipPerks", "energyConstants"];

/** BattleSquadSaveInfo.game_mode of campaign squads (the server keeps one per campaign: slot = the campaign's id) */
export const GM_CAMPAIGN = 1;
/** squad size and spell count the server accepts (arcane-server campaign.py MAX_SQUAD / MAX_SPELLS) */
export const MAX_SQUAD = 5;
export const MAX_SPELLS = 2;

export interface Ident {
  campaignId: number;
  mapIndex: number;
  nodeIndex: number;
  battleIndex: number;
}

/** a battle's identifier as the server takes it */
export const identMsg = (i: Ident) => ({ campaignId: BigInt(i.campaignId), mapIndex: BigInt(i.mapIndex), nodeIndex: BigInt(i.nodeIndex), battleIndex: BigInt(i.battleIndex) });

const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);

export interface CampaignGroup {
  id: number;
  nameKey: string;
  /** gamedata icon "<bundle>/<asset>" */
  icon: string;
}

export function campaignGroups(gd: Gamedata): CampaignGroup[] {
  return [...gd.table("campaignGroup")]
    .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
    .map((g) => ({ id: Number(g.id), nameKey: String(g.nameKey ?? ""), icon: String(g.icon ?? "") }));
}

/** star_level by "campaign:map:node:battle" */
function starsByBattle(player: Player): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of player.campaignProgress) {
    const c = p.campaignIdentifier;
    if (c) out.set(`${c.campaignId}:${c.mapIndex}:${c.nodeIndex}:${c.battleIndex}`, Number(p.starLevel));
  }
  return out;
}
const key = (i: Ident) => `${i.campaignId}:${i.mapIndex}:${i.nodeIndex}:${i.battleIndex}`;

function battleCount(c: Row): number {
  return rows(c.maps).reduce((n, m) => n + rows(m.nodes).reduce((k, node) => k + rows(node.battles).length, 0), 0);
}
function campaignStars(c: Row, stars: Map<string, number>): number {
  let n = 0;
  for (const [k, s] of stars) if (k.startsWith(`${Number(c.id)}:`)) n += s;
  return n;
}

export interface CampaignCard {
  id: number;
  nameKey: string;
  /** the card's picture, gamedata icon "<bundle>/<asset>" */
  image: string;
  /** item ids the card shows as rewards */
  showcaseItems: number[];
  /** the campaign's world prefab, "<bundle>/<prefab>" */
  world: string;
  unlocked: boolean;
  /** the player level the campaign asks for (lockingInfo.requiredLevel; 0: none) */
  requiredLevel: number;
  stars: number;
  maxStars: number;
  /** a bonus loot runs on the campaign (the server's battle select answer names it) */
  bonus?: boolean;
}

/**
 * The campaigns of a group as the selector lists them, in their sort order. Hidden ones (lockingInfo.alwaysHidden) and
 * the Elite (HARD) campaigns, which belong to no group and open from their normal campaign, are left out.
 */
export function campaignCards(gd: Gamedata, player: Player, groupId: number): CampaignCard[] {
  const stars = starsByBattle(player);
  return gd
    .table("campaign")
    .filter((c) => Number(c.campaignGroup) === groupId && !(c.lockingInfo as Row | undefined)?.alwaysHidden && battleCount(c) > 0)
    .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
    .map((c) => ({
      id: Number(c.id),
      nameKey: String(c.nameKey ?? ""),
      image: String(c.showcaseImage ?? ""),
      showcaseItems: nums(c.showcaseItems),
      world: String(c.worldAsset ?? ""),
      unlocked: player.campaignProgress.some((p) => Number(p.campaignIdentifier?.campaignId) === Number(c.id)),
      requiredLevel: Number((c.lockingInfo as Row | undefined)?.requiredLevel ?? 0),
      stars: campaignStars(c, stars),
      maxStars: 3 * battleCount(c),
    }));
}

export interface StarTotal {
  starType: number;
  icon: string;
  count: number;
}

/** Stars won per star type (the currency items the selector's header counts), Elite campaigns included. */
export function starTotals(gd: Gamedata, player: Player): StarTotal[] {
  const stars = starsByBattle(player);
  const items = gd.byId("inventoryItem");
  const out = new Map<number, StarTotal>();
  const order = new Map(campaignGroups(gd).map((g, i) => [g.id, i]));
  const campaigns = [...gd.table("campaign")].sort((a, b) => (order.get(Number(a.campaignGroup)) ?? 99) - (order.get(Number(b.campaignGroup)) ?? 99));
  for (const c of campaigns) {
    const type = Number(c.starType ?? 0);
    if (!type) continue;
    const t = out.get(type) ?? { starType: type, icon: String(items.get(type)?.icon ?? ""), count: 0 };
    t.count += campaignStars(c, stars);
    out.set(type, t);
  }
  return [...out.values()];
}

export interface MapNode {
  ident: Ident;
  nameKey: string;
  unlocked: boolean;
  /** 0..3 */
  stars: number;
  /** the entry cost (energy), if any */
  energy: { itemId: number; count: number } | null;
  /** the campaign's final boss (gamedata): its tile is the boss tile */
  finalBoss: boolean;
  /** the boss marker: the server's preview of the node names one of its enemies as the boss */
  bossMarker: boolean;
  /** gamedata battleRestriction id (0: none) */
  restriction: number;
  /** the daily attempts left (attempt-limited campaigns, Elite); null: no limit */
  attempts: number | null;
  /** a battle of the Elite campaign (its tile stands on the Elite path) */
  elite?: boolean;
  /** the BONUS banner: the server's preview of the node drops a boosted item (bonus loot) */
  bonusLoot?: boolean;
}

export interface CampaignMap {
  index: number;
  nodes: MapNode[];
  unlocked: boolean;
  stars: number;
  maxStars: number;
}

export function campaignRow(gd: Gamedata, campaignId: number): Row {
  const c = gd.byId("campaign").get(campaignId);
  if (!c) throw new Error(`campaign ${campaignId} is not in the gamedata`);
  return c;
}

/** The Elite (HARD) campaign that opens from a campaign's map (the campaign's hardCampaign), if any. */
export function eliteCampaignOf(gd: Gamedata, campaignId: number): Row | undefined {
  const id = Number(campaignRow(gd, campaignId).hardCampaign ?? 0);
  return id ? gd.byId("campaign").get(id) : undefined;
}

/** The battle row of a node (gamedata). */
export function battleRow(gd: Gamedata, ident: Ident): Row {
  const b = rows(rows(rows(campaignRow(gd, ident.campaignId).maps)[ident.mapIndex]?.nodes)[ident.nodeIndex]?.battles)[ident.battleIndex];
  if (!b) throw new Error(`campaign battle ${key(ident)} is not in the gamedata`);
  return b;
}

/**
 * The battle after a campaign battle, as a result offers it: the same battle of the map's next node, else of the next
 * map's first node; null after the campaign's last node, or when that node has no such battle.
 */
export function nextCampaignBattle(gd: Gamedata, ident: Ident): Ident | null {
  const maps = rows(campaignRow(gd, ident.campaignId).maps);
  const nodes = rows(maps[ident.mapIndex]?.nodes);
  const next =
    ident.nodeIndex < nodes.length - 1 ? { ...ident, nodeIndex: ident.nodeIndex + 1 } : ident.mapIndex < maps.length - 1 ? { ...ident, mapIndex: ident.mapIndex + 1, nodeIndex: 0 } : null;
  return next && rows(rows(maps[next.mapIndex]?.nodes)[next.nodeIndex]?.battles)[next.battleIndex] ? next : null;
}

/** Whether a node's preview names a boss: its boss index points at one of its possible enemies. */
export function previewNamesBoss(node: BattleNode | undefined): boolean {
  return node !== undefined && node.overrideBossIndex >= 0 && node.overrideBossIndex < node.possibleEnemies.length;
}

/**
 * The campaign's maps with their nodes (battle 0 of each node). `previews`: the server's node previews
 * (campaign_map_detail, battle 0 of each node) by map, where loaded; without one a node shows no boss marker.
 */
export function campaignMaps(
  gd: Gamedata,
  player: Player,
  campaignId: number,
  previews: readonly (readonly (BattleNode | undefined)[] | undefined)[] = [],
  /** the daily attempts left of a battle (campaign-attempts.ts); null: no limit */
  attempts: (ident: Ident) => number | null = () => null,
): CampaignMap[] {
  const stars = starsByBattle(player);
  return rows(campaignRow(gd, campaignId).maps).map((m, mapIndex) => {
    const nodes = rows(m.nodes).map((n, nodeIndex): MapNode => {
      const ident = { campaignId, mapIndex, nodeIndex, battleIndex: 0 };
      const b = rows(n.battles)[0] ?? {};
      const cost = Number(b.entryCostId ?? 0);
      const won = stars.get(key(ident));
      return {
        ident,
        nameKey: String(b.nameKey ?? ""),
        unlocked: won !== undefined,
        stars: won ?? 0,
        energy: cost && Number(b.entryCostCount ?? 0) ? { itemId: cost, count: Number(b.entryCostCount) } : null,
        finalBoss: Boolean(b.finalBoss),
        bossMarker: previewNamesBoss(previews[mapIndex]?.[nodeIndex]),
        bonusLoot: !!previews[mapIndex]?.[nodeIndex]?.showBonusLootLabel,
        restriction: Number(b.battleRestriction ?? 0),
        attempts: attempts(ident),
      };
    });
    return {
      index: mapIndex,
      nodes,
      unlocked: nodes.some((n) => n.unlocked),
      stars: nodes.reduce((s, n) => s + n.stars, 0),
      maxStars: 3 * nodes.length,
    };
  });
}

/** The map the player has reached (the last one with an open battle), where the campaign opens. */
export function currentMapIndex(maps: readonly CampaignMap[]): number {
  for (let i = maps.length - 1; i >= 0; i--) if (maps[i]!.unlocked) return i;
  return 0;
}

// ---- squads ------------------------------------------------------------------------------------------------------

export type { Squad } from "./squad-target";

function restrictionRow(gd: Gamedata, restriction: number): Row | undefined {
  return restriction ? gd.byId("battleRestriction").get(restriction) : undefined;
}

/**
 * Whether a unit may join a squad for a battle with this restriction: its unitFilter's stars, gear tier and level, and
 * its categories unless the restriction names the unit. (The category filters with counts are not checked here.)
 */
export function eligibleUnit(gd: Gamedata, restriction: number, unit: Unit): boolean {
  const r = restrictionRow(gd, restriction);
  if (!r) return true;
  const f = (r.unitFilter as Row | undefined) ?? {};
  if (unit.level < BigInt(Number(f.level ?? 0)) || unit.gearTier < BigInt(Number(f.gearTier ?? 0)) || unit.rarity < BigInt(Number(f.rarity ?? 0))) return false;
  // a named (required) character is let in whatever its categories
  if (nums((r.squadRequirement as Row | undefined)?.units).includes(Number(unit.definitionId))) return true;
  const cats = nums(f.categories);
  if (!cats.length) return true;
  const own = nums(gd.byId("unit").get(Number(unit.definitionId))?.categories);
  return own.some((c) => cats.includes(c));
}

const byPower = <T extends { powerRating: bigint; definitionId: bigint }>(a: T, b: T) =>
  b.powerRating > a.powerRating ? 1 : b.powerRating < a.powerRating ? -1 : a.definitionId < b.definitionId ? -1 : 1;
/** the units as the squad select fills an empty squad: the strongest first, equal ones by their name key */
const unitsByPower = (gd: Gamedata) => {
  const key = (u: Unit) => String(gd.byId("unit").get(Number(u.definitionId))?.nameKey ?? "");
  return (a: Unit, b: Unit) => (b.powerRating > a.powerRating ? 1 : b.powerRating < a.powerRating ? -1 : compareNameKeys(key(a), key(b)));
};

/**
 * The squad the screen opens with: the squad saved in its slot (what the server kept from the last start: a campaign's,
 * an event's), without the units and spells the player no longer has or the battle does not let in; with nothing
 * saved, the strongest eligible units (equal ones by name key) and spells. The leader is the saved one while still in the squad, else the first
 * unit.
 */
export function prefillSquad(gd: Gamedata, player: Player, save: SquadSlot, restriction: number): Squad {
  const units = new Map(player.unitInventory.map((u) => [u.definitionId, u]));
  const spells = new Set(player.spellInventory.map((s) => s.definitionId));
  const saved = player.squadSelections.find((s) => s.gameMode === save.gameMode && s.slot === save.slot && s.unitIds.length);
  let squad: Squad;
  if (saved) {
    squad = {
      units: saved.unitIds.filter((id) => units.has(id) && eligibleUnit(gd, restriction, units.get(id)!)).slice(0, MAX_SQUAD),
      spells: saved.spellIds.filter((id) => spells.has(id)).slice(0, MAX_SPELLS),
      leader: saved.leaderUnitId,
    };
  } else {
    squad = {
      units: [...player.unitInventory].filter((u) => gd.byId("unit").has(Number(u.definitionId)) && eligibleUnit(gd, restriction, u)).sort(unitsByPower(gd)).slice(0, MAX_SQUAD).map((u) => u.definitionId),
      spells: [...player.spellInventory].sort(byPower).slice(0, MAX_SPELLS).map((s) => s.definitionId),
      leader: 0n,
    };
  }
  if (!squad.units.includes(squad.leader)) squad.leader = squad.units[0] ?? 0n;
  return squad;
}

/**
 * Whether the player's collection can field a squad this restriction lets in: every unit it names owned and eligible,
 * a full squad of eligible units when it asks for one, else at least one; and likewise the spells (two for a full
 * squad, else one, passing its spell filter, the named ones among them).
 */
export function restrictionPasses(gd: Gamedata, player: Player, restriction: number): boolean {
  const eligible = player.unitInventory.filter((u) => gd.byId("unit").has(Number(u.definitionId)) && eligibleUnit(gd, restriction, u));
  const r = restrictionRow(gd, restriction);
  const named = nums((r?.squadRequirement as Row | undefined)?.units);
  if (named.some((id) => !eligible.some((u) => Number(u.definitionId) === id))) return false;
  if (eligible.length < (r?.requiresFullSquad ? MAX_SQUAD : 1)) return false;
  if (!r) return true;
  // the spells as the units: enough that pass the spell filter (two for a full squad), the named ones among them
  const filter = (r.spellFilter as Row | undefined) ?? {};
  const level = Number(filter.level ?? 0);
  const cats = nums(filter.categories);
  const spellCats = (id: bigint) => nums(gd.byId("spell").get(Number(id))?.categories);
  const spells = player.spellInventory.filter((sp) => sp.level >= BigInt(level) && (!cats.length || spellCats(sp.definitionId).some((c) => cats.includes(c))));
  const namedSpells = nums((r.squadRequirement as Row | undefined)?.spells);
  if (namedSpells.some((id) => !spells.some((sp) => Number(sp.definitionId) === id))) return false;
  return spells.length >= (r.requiresFullSquad ? MAX_SPELLS : 1);
}

/** pve_battle_start for a node with a squad; the server saves the squad as the campaign's (squad_save). */
export function battleStartRequest(ident: Ident, squad: Squad): PveBattleStartRequest {
  return create(PveBattleStartRequestSchema, {
    campaignIdentifier: identMsg(ident),
    units: squad.units,
    spells: squad.spells,
    leaderUnit: squad.leader,
    squadSave: { gameMode: GM_CAMPAIGN, slot: BigInt(ident.campaignId) },
  });
}

/**
 * A campaign node as the squad select's target: its restriction and entry cost from gamedata, the campaign's squad
 * slot, pve_battle_start; leaving the battle goes back past the squad select and the node details, to the map.
 */
export function campaignTarget(gd: Gamedata, ident: Ident): SquadTarget {
  const battle = battleRow(gd, ident);
  const costId = Number(battle.entryCostId ?? 0);
  const count = Number(battle.entryCostCount ?? 0);
  return {
    restriction: Number(battle.battleRestriction ?? 0),
    entryCost: costId && count ? { itemId: costId, count } : null,
    save: { gameMode: GM_CAMPAIGN, slot: BigInt(ident.campaignId) },
    request: (squad) => battleStartRequest(ident, squad),
    send: async (session, req, send) => {
      const got = await send.remoteBattleStart(req, "pve_battle_start", PveBattleStartResponseSchema);
      // the map opens at the last battle started (campaign-marker.ts)
      writeLastBattle((await session.player()).id, ident);
      return got;
    },
    back: 3,
    campaign: ident,
  };
}

/** The energies a campaign's battles cost, each once, in map, node and battle order (the campaign's header shows them). */
export function campaignEnergies(gd: Gamedata, campaignId: number): number[] {
  const out = new Set<number>();
  for (const m of rows(campaignRow(gd, campaignId).maps)) for (const n of rows(m.nodes)) for (const b of rows(n.battles)) if (Number(b.entryCostId ?? 0)) out.add(Number(b.entryCostId));
  return [...out];
}

/**
 * The header items of a campaign's map: the energies and the campaign's own header items (campaign.hudItems), of the
 * campaign and then of its Elite campaign.
 */
export function campaignHud(gd: Gamedata, campaignId: number): { energies: number[]; items: number[] } {
  const ids = [campaignId, ...(eliteCampaignOf(gd, campaignId) ? [Number(eliteCampaignOf(gd, campaignId)!.id)] : [])];
  return {
    energies: ids.flatMap((id) => campaignEnergies(gd, id)),
    items: ids.flatMap((id) => ((campaignRow(gd, id).hudItems ?? []) as unknown[]).map(Number)),
  };
}

/**
 * The text key of a campaign map's club support button: the first of the campaign's energies whose energy constants
 * name a club support type asks for it ("CLUB_SUPPORT_REQUEST_BTN_GRAND_ENERGY_REQUEST"); null when none does (no
 * button).
 */
export function campaignSupportRequest(gd: Gamedata, campaignId: number): string | null {
  const constants = [...gd.byId("energyConstants").values()];
  for (const item of campaignEnergies(gd, campaignId)) {
    const type = String(constants.find((c) => Number(c.inventoryItem ?? 0) === item)?.clubSupportEnergyType ?? "INVALID");
    if (type !== "INVALID") return `CLUB_SUPPORT_REQUEST_BTN_${type}_REQUEST`;
  }
  return null;
}

/** The header energies of the campaign selector's tab: those the listed campaigns spend, each once, in list order. */
export function selectorEnergies(gd: Gamedata, cards: readonly { id: number }[]): number[] {
  return [...new Set(cards.flatMap((c) => campaignEnergies(gd, c.id)))];
}
