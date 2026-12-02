// The home screen's banners and timers around the store and BATTLE buttons, as the game binds them from its home
// answers:
// - the store's FREE banner while the home answer's store part counts free packs to take (numAvailableFreeItems > 0;
//   the game asks the store only as a part of its home request);
// - the store's offer wall banner while a special of the gamedata's constants runs (its text);
// - BATTLE's bonus loot timer (home_battle_select): to the answer's expiry when a mode has bonus loot (PvP's counting
//   only while PvP is unlocked), shown while the bonus loot feature is unlocked and that time is not past;
// - BATTLE's limited time arena timer: while the arenas are unlocked and one runs (not regrouping), to its next
//   regroup's start, else to its end; bound again as the events answer comes and at each timer's end.
// Paths start below the home view's root and were read from the v29 prefab.
import type { HomeBattleSelectResponse, HomeStoreResponse, LimitedTimeArena, Player } from "../gen/serverproto_pb";
import type { Loc } from "../content/loc";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { closedRange, isActive } from "./lta-data";

const O = "Overlay Canvas";
const BANNERS = `${O}/Left column/Store/Indicator Banner Things`;
export const HOME_BANNERS = {
  banners: BANNERS,
  free: `${BANNERS}/Free Indicator`,
  offerWall: `${BANNERS}/OfferWallSpecial`,
  offerWallText: `${BANNERS}/OfferWallSpecial/Offers Label`,
  bonusLoot: `${O}/Battle Button Bonus Loot Container`,
  bonusLootTimer: `${O}/Battle Button Bonus Loot Container/Battle Button Bonus Loot Timer Label`,
  arena: `${O}/Battle Button Limited Time Arena Container`,
  arenaTimer: `${O}/Battle Button Limited Time Arena Container/Battle Button Limited Time Arena Timer Label`,
} as const;

type Features = Pick<Player, "unlockedFeatures" | "disabledFeatures">;
const unlocked = (p: Features, name: string) => featureUnlocked(p, featureId(name));

/** an offer wall special of the constants (epoch seconds) */
export interface OfferWallSpecial {
  specialTextKey?: string;
  startTimestampS?: number;
  endTimestampS?: number;
}

/** The offer wall special running at `now` (the first), if any. */
export function offerWallSpecial(specials: readonly OfferWallSpecial[], now: number): OfferWallSpecial | null {
  return specials.find((s) => Number(s.startTimestampS ?? 0) <= now && now < Number(s.endTimestampS ?? 0)) ?? null;
}

/** The bonus loot timer's end (0: none): the answer's expiry when a mode has bonus loot, PvP's only while PvP is unlocked. */
export function bonusLootExpiry(r: Pick<HomeBattleSelectResponse, "bonusLootExpireTimestamp" | "bonusLootGameModeIds" | "pvpHasBonusLoot">, p: Features): number {
  const modes = r.bonusLootGameModeIds.length > 0;
  const has = r.pvpHasBonusLoot ? modes || unlocked(p, "PVP") : modes;
  return has ? Number(r.bonusLootExpireTimestamp) : 0;
}

/** The arena timer's end (null: hidden): the first running arena not regrouping (by its end), to its next regroup's start, else to its end. */
export function arenaTimerEnd(arenas: readonly LimitedTimeArena[], p: Features, now: number): number | null {
  if (!unlocked(p, "LIMITED_TIME_ARENA")) return null;
  const running = arenas.filter((a) => isActive(a, now) && !closedRange(a, now)).sort((a, b) => Number(a.endTime - b.endTime));
  const a = running[0];
  if (!a) return null;
  const next = a.closedTimes.map((t) => Number(t.closedStartTime)).filter((s) => s > now).sort((x, y) => x - y)[0];
  return next ?? Number(a.endTime);
}

/** what the banners and timers show (the home answers known so far) */
export interface HomeBannerState {
  store?: Pick<HomeStoreResponse, "numAvailableFreeItems">;
  offerWall?: OfferWallSpecial | null;
  /** the bonus loot timer's end (0: none) */
  bonusLoot?: number;
  /** the arenas the events answer brought */
  arenas?: readonly LimitedTimeArena[];
}

/** Binds the banners and timers for `now`; a part whose answer has not come stays hidden. */
export function applyHomeBanners(view: UiTree, s: HomeBannerState, p: Features, now: number, loc: Pick<Loc, "t">): void {
  const at = (path: string) => view.root.find(path);
  setActive(at(HOME_BANNERS.banners), true);
  setActive(at(HOME_BANNERS.free), (s.store?.numAvailableFreeItems ?? 0) > 0);
  const offer = s.offerWall?.specialTextKey ? s.offerWall : null;
  setActive(at(HOME_BANNERS.offerWall), offer !== null);
  if (offer) setText(at(HOME_BANNERS.offerWallText), loc.t(offer.specialTextKey!));
  const bonus = s.bonusLoot ?? 0;
  const bonusShown = unlocked(p, "BONUS_LOOT_UI") && bonus >= now;
  setActive(at(HOME_BANNERS.bonusLoot), bonusShown);
  if (bonusShown) setText(at(HOME_BANNERS.bonusLootTimer), formatTimeLeft(bonus - now, loc));
  const arena = s.arenas ? arenaTimerEnd(s.arenas, p, now) : null;
  setActive(at(HOME_BANNERS.arena), arena !== null);
  if (arena !== null) setText(at(HOME_BANNERS.arenaTimer), formatTimeLeft(arena - now, loc));
}

/** What the banners and timers show (tests and the end-to-end hook). */
export function homeBannerTexts(view: UiTree): { free: boolean; offerWall: string | null; bonusLoot: string | null; arena: string | null } {
  const at = (path: string) => view.root.find(path);
  const shown = (path: string, text: string) => (at(path).active ? textOf(at(text)) : null);
  return { free: at(HOME_BANNERS.free).active, offerWall: shown(HOME_BANNERS.offerWall, HOME_BANNERS.offerWallText), bonusLoot: shown(HOME_BANNERS.bonusLoot, HOME_BANNERS.bonusLootTimer), arena: shown(HOME_BANNERS.arena, HOME_BANNERS.arenaTimer) };
}
