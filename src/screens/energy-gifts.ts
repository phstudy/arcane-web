// The daily energy gifts: each energy's free energy, open for a while at set times of the player's day (the server's
// energy trackers list today's gifts). The daily quest list shows one row per energy (its next gift not claimed and not
// expired), the home's quests badge counts the ones open now, and the quest screen's CLAIM takes the selected one.
import type { Gamedata } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Player } from "../gen/serverproto_pb";

/** the gamedata tables the gifts are read from */
export const ENERGY_GIFT_TABLES = ["constants", "energyConstants"];

/** One energy's gift as the quest list shows it. */
export interface EnergyGift {
  /** the energy's inventory item */
  itemId: bigint;
  nameKey: string;
  descKey: string;
  /** what it gives at the player's level */
  amount: bigint;
  /** when it opens and when it expires, epoch seconds */
  start: number;
  expire: number;
}

/** the gift can be claimed at `now` (epoch seconds): it opened and has not expired */
export const giftReady = (g: EnergyGift, now: number): boolean => now >= g.start && now < g.expire;

type Row = Record<string, unknown>;

/** an energy's name in the constants' energy ids (pve, grandCampaign, …) and its constants row */
function energyOf(gd: Gamedata, itemId: bigint): { name: string; row: Row } | undefined {
  const ids = (gd.single("constants").energyIds ?? {}) as Record<string, { itemId?: number; energyConstants?: number }>;
  const hit = Object.entries(ids).find(([, m]) => BigInt(m.itemId ?? 0) === itemId);
  const row = hit && gd.byId("energyConstants").get(Number(hit[1].energyConstants ?? 0));
  return hit && row ? { name: hit[0], row } : undefined;
}

/**
 * The gifts the quest list shows at `now`: none until daily energy gifts are unlocked; per energy (the grand campaign's
 * once the grand campaign is open, the campaign's once a campaign is) its earliest gift neither claimed nor expired;
 * by opening time, the campaign energy's first among gifts opening together.
 */
export function energyGifts(player: Pick<Player, "energyTrackers" | "level" | "unlockedFeatures" | "disabledFeatures">, gd: Gamedata, now: number): EnergyGift[] {
  const open = (name: string) => featureUnlocked(player, featureId(name));
  if (!open("DAILY_ENERGY_GIFT")) return [];
  const out: EnergyGift[] = [];
  for (const t of player.energyTrackers) {
    const energy = energyOf(gd, t.itemId);
    if (!energy) continue;
    if (energy.name === "grandCampaign" && !open("GRAND_CAMPAIGN")) continue;
    if (energy.name === "pve" && !open("HERO_CAMPAIGN") && !open("VILLAIN_CAMPAIGN")) continue;
    const window = Number(energy.row.dailyGiftExpireSeconds ?? 0);
    let next: number | null = null;
    for (const g of t.dailyGifts) {
      const start = Number(g.startTimestamp);
      if (!g.claimed && now < start + window && (next === null || start < next)) next = start;
    }
    if (next === null) continue;
    const levels = (energy.row.levelConstants ?? []) as { dailyGiftAmount?: number }[];
    const level = levels[Math.min(Number(player.level), levels.length - 1)];
    out.push({
      itemId: t.itemId,
      nameKey: String(energy.row.dailyGiftTitleKey ?? ""),
      descKey: String(energy.row.dailyGiftDescKey ?? ""),
      amount: BigInt(level?.dailyGiftAmount ?? 0),
      start: next,
      expire: next + window,
    });
  }
  if (out.length < 2) return out;
  const pve = BigInt(((gd.single("constants").energyIds ?? {}) as Record<string, { itemId?: number }>).pve?.itemId ?? 0);
  return out.sort((a, b) => a.start - b.start || (a.itemId === pve ? -1 : 1));
}

/** the energy's count is at its global cap: its gift cannot be claimed (the claim is refused before it is sent) */
export function atGlobalCap(player: Pick<Player, "itemInventory">, gd: Gamedata, itemId: bigint): boolean {
  const cap = Number(energyOf(gd, itemId)?.row.globalCap ?? Infinity);
  const held = player.itemInventory.find((i) => i.id === itemId)?.count ?? 0n;
  return Number(held) >= cap;
}
