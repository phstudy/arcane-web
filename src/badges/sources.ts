// The badge sources: every red count marker in the views is a Badge component whose two bit masks (`_source`,
// `_source2`, read from the prefab) name the sources it counts; its count is the sum of theirs. This is the one list of
// sources: each has its rule (or why it is not tracked) in rules.ts, and badges.test.ts checks every one.

/** One source: which mask (1: `_source`, 2: `_source2`) and its bit there. */
export interface BadgeSource {
  readonly name: string;
  readonly mask: 1 | 2;
  readonly bit: number;
}

const first = <const N extends readonly string[]>(names: N) => names.map((name, i) => ({ name, mask: 1 as const, bit: 2 ** i })) as { [K in keyof N]: { name: N[K]; mask: 1; bit: number } };
const second = <const N extends readonly string[]>(names: N) => names.map((name, i) => ({ name, mask: 2 as const, bit: 2 ** i })) as { [K in keyof N]: { name: N[K]; mask: 2; bit: number } };

/** the sources of the first mask, bit 0 first */
const MASK_1 = first([
  "unitTraining",
  "unitPromotion",
  "unitAbility",
  "unitGear",
  "dailyQuests",
  "inbox",
  "news",
  "clubJoinRequests",
  "dailyLogin",
  "pins",
  "clubDonations",
  "tournamentDefense",
  "achievements",
  "spellUpgrade",
  "store",
  "passholderQuests",
  "supportMessages",
  "shipments",
  "clubDungeon",
  "clubs",
  "clubInvites",
  "clubQuests",
  "unitSkin",
  "scheduledEvent",
  "scheduledEventGroup",
  "tournament",
  "newEmote",
  "clubWarRegister",
  "clubWarReward",
  "sorcererStone",
  "friendInvites",
  "friendGifts",
]);

/** the sources of the second mask, bit 0 first */
const MASK_2 = second([
  "eventMilestonePersonal",
  "eventMilestoneClub",
  "raidNew",
  "raidAttempts",
  "raidMilestones",
  "raidPendingRewards",
  "raidCurrency",
  "raidTierCurrency",
  "contestMilestones",
  "newCampaigns",
  "arenaMilestones",
  "arenaFirstSeenActive",
  "arenaJustClosed",
  "arenaFirstSeenPreview",
  "arenaPendingRewards",
  "arenaStaminaRefresh",
  "expeditionRewards",
  "friendlyBrawlInvitesMissed",
]);

export const BADGE_SOURCES = [...MASK_1, ...MASK_2] as const;

export type BadgeSourceName = (typeof BADGE_SOURCES)[number]["name"];

/** The sources a badge with these masks counts (a mask of -1 counts every source of its set). */
export function sourcesOf(mask1: number, mask2: number): BadgeSourceName[] {
  const on = (s: BadgeSource) => ((s.mask === 1 ? mask1 : mask2) & s.bit) !== 0 || ((s.mask === 1 ? mask1 : mask2) | 0) === -1;
  return BADGE_SOURCES.filter(on).map((s) => s.name);
}
