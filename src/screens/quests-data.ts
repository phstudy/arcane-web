// The player's quests (daily missions) as the quest screen and the home screen pick and order them: the daily ones
// (with the complete-all quest apart, shown in its banner), sorted the way the original sorts them, which can be
// claimed, how many are left, and the one quest the home screen shows.
import type { Loc } from "../content/loc";
import { PlayerActivityType as T, type Player, type PlayerActivity } from "../gen/serverproto_pb";

/** the activity types the daily quest list shows (the complete-all one goes to its banner) */
const DAILY_LIST = new Set([T.DAILY_PLAYER_ACTIVITY, T.DAILY_COMPLETE_ALL, T.TUTORIAL_PLAYER_ACTIVITY, T.DAILY_WATCH_AD_PLAYER_ACTIVITY, T.DAILY_OPTIONAL_ACTIVITY]);
/** the types the "quests remaining" count counts */
const COUNTED = new Set([T.DAILY_PLAYER_ACTIVITY, T.TUTORIAL_PLAYER_ACTIVITY]);
/** the types the home screen's quest row may show */
const HOME_ROW = new Set([T.DAILY_PLAYER_ACTIVITY, T.DAILY_COMPLETE_ALL, T.TUTORIAL_PLAYER_ACTIVITY]);

const ratio = (a: PlayerActivity) => (a.requiredValue === 0n ? 1 : Number(a.currentValue) / Number(a.requiredValue));
const cmp = (x: number | bigint, y: number | bigint) => (x < y ? -1 : x > y ? 1 : 0);

/** The quest list's order: the watch-a-video quest last; the furthest along first; then by the quests' sort order. */
export function sortQuests(a: PlayerActivity, b: PlayerActivity): number {
  if (a.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY) return 1;
  if (b.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY) return -1;
  return cmp(ratio(b), ratio(a)) || cmp(a.sortOrder, b.sortOrder);
}

export const isComplete = (a: PlayerActivity): boolean => a.currentValue >= a.requiredValue;

/** CLAIM applies: the quest is done, or it is the watch-a-video quest (each video is claimed on its own) with videos left. */
export const isClaimable = (a: PlayerActivity): boolean =>
  a.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY ? a.currentValue < a.requiredValue : isComplete(a);

export const hasTutorialQuests = (p: Player): boolean => p.activities.some((a) => a.type === T.TUTORIAL_PLAYER_ACTIVITY);

/** quests left before the complete-all reward */
export const remainingQuests = (p: Player): number => p.activities.filter((a) => COUNTED.has(a.type)).length;

export interface DailyQuests {
  /** the list, in its order */
  list: PlayerActivity[];
  /** the complete-all quest; null once it was claimed today */
  completeAll: PlayerActivity | null;
  remaining: number;
  /** tutorial quests are running (the banner then hides its "n REMAINING" count) */
  tutorial: boolean;
}

export function dailyQuests(p: Player): DailyQuests {
  const daily = p.activities.filter((a) => DAILY_LIST.has(a.type));
  const all = daily.filter((a) => a.type === T.DAILY_COMPLETE_ALL);
  return {
    list: daily.filter((a) => a.type !== T.DAILY_COMPLETE_ALL).sort(sortQuests),
    completeAll: all[all.length - 1] ?? null,
    remaining: remainingQuests(p),
    tutorial: hasTutorialQuests(p),
  };
}

/** The complete-all banner's CLAIM applies: no quest left and the complete-all quest is done. */
export const completeAllClaimable = (q: DailyQuests): boolean => !!q.completeAll && q.remaining === 0 && isComplete(q.completeAll);

/** The quest the home screen's row shows: by sort order, the furthest along first among equals; none without quests. */
export function homeQuest(p: Player): PlayerActivity | null {
  const tutorial = hasTutorialQuests(p);
  const pick = p.activities.filter((a) => HOME_ROW.has(a.type) && !(tutorial && a.type === T.DAILY_COMPLETE_ALL));
  pick.sort((a, b) => cmp(a.sortOrder, b.sortOrder) || cmp(ratio(b), ratio(a)));
  return pick[0] ?? null;
}

/** The home tile's line under DAILY QUESTS (none while tutorial quests exist). */
export function homeQuestCount(p: Player, loc: Pick<Loc, "t">): string | null {
  if (hasTutorialQuests(p)) return null;
  const n = remainingQuests(p);
  if (n === 1) return loc.t("DAILY_COMPLETE_ALL_HOME_REMAINING_COUNT_SINGULAR");
  if (n > 1) return loc.t("DAILY_COMPLETE_ALL_HOME_REMAINING_COUNT", n);
  const claimed = !p.activities.some((a) => a.type === T.DAILY_COMPLETE_ALL);
  return loc.t(claimed ? "DAILY_COMPLETE_ALL_HOME_CLAIMED_TODAY" : "DAILY_COMPLETE_ALL_HOME_READY_TO_CLAIM");
}

/** The LIFETIME tab's quests: the lifetime ones (a reward-choice lifetime quest is not listed), in the list's order. */
export const lifetimeQuests = (p: Player): PlayerActivity[] => p.activities.filter((a) => a.type === T.LIFETIME_PLAYER_ACTIVITY).sort(sortQuests);
