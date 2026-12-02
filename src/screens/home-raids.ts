// The home screen's club adventures tile in the world: the first raid's name (in the response's order, its status by
// index, as the original's tile takes them; the original then cycles through the raids every 20 s), CLUB ADVENTURES under it and, while the
// raid has not opened or runs, its countdown (home_get_raid_statuses, asked only while raids are unlocked:
// home-requests.ts; raids-data.ts homeRaidItem); a tap opens club adventures. Before any raid the tile keeps the view's
// own texts: its title, the progress line while raids or the club dungeon are unlocked, the no-club part outside a
// club, no countdown. Paths start below the home view's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import type { HomeRaidStatusesResponse, Player } from "../gen/serverproto_pb";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { homeRaidItem } from "./raids-data";

const TILE = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons/Club Dungeon";
export const HOME_RAIDS = {
  /** opens club adventures */
  tile: TILE,
  title: `${TILE}/CLUB DUNGEON TEXT`,
  timer: `${TILE}/Unlocked/Dugeon Active/Dungeon Timer`,
  subtitle: `${TILE}/Unlocked/Dugeon Active/Attempts`,
  /** shown outside a club */
  noClub: `${TILE}/Unlocked/No Club`,
  badge: `${TILE}/Badge`,
  locked: `${TILE}/Locked`,
} as const;

/** the home views the server's raids were bound to (until then the tile shows the view's own placeholder texts) */
const bound = new WeakSet<UiTree>();

/** The tile before the raids answer (or without them): the parts the player's club and features show. */
export function applyHomeAdventureTile(view: UiTree, p: Pick<Player, "clubId" | "unlockedFeatures" | "disabledFeatures">): void {
  const root = view.root;
  setActive(root.find(HOME_RAIDS.noClub), !p.clubId);
  setActive(root.find(HOME_RAIDS.subtitle), featureUnlocked(p, featureId("RAIDS")) || featureUnlocked(p, featureId("CLUB_DUNGEON")));
  setActive(root.find(HOME_RAIDS.timer), false);
}

/** The tile for the home raid statuses; without raids it keeps the view's own texts. */
export function applyHomeRaids(view: UiTree, res: Pick<HomeRaidStatusesResponse, "raidDefinitions" | "raidStatuses">, loc: Pick<Loc, "t">, now: number): void {
  const root = view.root;
  bound.add(view);
  const item = homeRaidItem(res.raidDefinitions, res.raidStatuses, now);
  if (!item) return;
  setText(root.find(HOME_RAIDS.title), loc.t(item.nameKey));
  setText(root.find(HOME_RAIDS.subtitle), loc.t("HOME_CLUB_DUNGEON"));
  setActive(root.find(HOME_RAIDS.timer), item.until !== null);
  if (item.until !== null) setText(root.find(HOME_RAIDS.timer), formatTimeLeft(item.until - now, loc));
}

/** what the tile shows once the server's raids are bound (null before) */
export const homeRaidsTexts = (view: UiTree): { title: string; subtitle: string; timer: string | null } | null =>
  bound.has(view)
    ? {
        title: textOf(view.root.find(HOME_RAIDS.title)),
        subtitle: textOf(view.root.find(HOME_RAIDS.subtitle)),
        timer: view.root.find(HOME_RAIDS.timer).active ? textOf(view.root.find(HOME_RAIDS.timer)) : null,
      }
    : null;
