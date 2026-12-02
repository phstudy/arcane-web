// The home screen's Club War tile in the world: the war's current phase (home_club_war with the war definition's
// phases); a tap opens the club war. Paths start below the home view's root and were read from the v29 prefab.
import type { Gamedata } from "../content/gamedata";
import type { HomeClubWarResponse } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { showUnlockedPart } from "./lockable-features";
import { phaseHeaderKey, phaseType, warDef } from "./club-war-data";
import { plainText } from "./squad-bindings";

const WORLD = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons";
export const HOME_CLUB_WAR = {
  /** opens the club war */
  tile: `${WORLD}/Club War`,
  unlocked: `${WORLD}/Club War/Unlocked`,
  phase: `${WORLD}/Club War/Unlocked/Current Phase Label`,
  locked: `${WORLD}/Club War/Locked`,
} as const;

/** A player outside a club has no war: the tile shows locked (its lock) and opens nothing. */
export function applyHomeClubWarLocked(view: UiTree): void {
  setActive(view.root.find(HOME_CLUB_WAR.unlocked), false);
  setActive(view.root.find(HOME_CLUB_WAR.locked), true);
}

/** The phase's header text on the tile; a club outside any war (no definition) shows no phase. */
export function applyHomeClubWar(view: UiTree, res: Pick<HomeClubWarResponse, "clubWarDefId" | "currentPhase">, gd: Gamedata, t: (key: string) => string): void {
  const type = res.clubWarDefId ? phaseType(warDef(gd, res.clubWarDefId), res.currentPhase) : "";
  showUnlockedPart(view.root.find(HOME_CLUB_WAR.unlocked), type !== "");
  if (view.root.find(HOME_CLUB_WAR.unlocked).active) setActive(view.root.find(HOME_CLUB_WAR.locked), false);
  if (type) setText(view.root.find(HOME_CLUB_WAR.phase), plainText(t(phaseHeaderKey(type))));
}

export const homeClubWarText = (view: UiTree): string | null =>
  view.root.find(HOME_CLUB_WAR.locked).active ? "locked" : view.root.find(HOME_CLUB_WAR.unlocked).active ? textOf(view.root.find(HOME_CLUB_WAR.phase)) : null;
