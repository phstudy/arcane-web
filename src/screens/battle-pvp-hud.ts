// The players of a battle against another player (ui_view_pvpbattlehudview): the local player on the left, the
// opponent the start answered on the right, each with their avatar (and profile frame), name and club (NO CLUB when
// they have none). Shown in the arena, tournament and summoner showdown battles. Paths start below the view's root and
// were read from the v29 prefab.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { plainRichText } from "../ui/draw";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { avatarIcon, frameIcon } from "./avatar";
import { setTexture } from "./bind";

export const PVP_HUD_VIEW = "ui_view_pvpbattlehudview";

const O = "Overlay Canvas";
export const PVP_HUD = {
  one: `${O}/Player One Container`,
  two: `${O}/Player Two Container`,
} as const;
/** below each player container */
export const PVP_PLAYER = {
  avatar: "PlayerAvatar/Avatar",
  frame: "PlayerAvatar/Frame",
  name: "Player Name",
  club: "Club Name",
} as const;

export interface PvpHudPlayer {
  name: string;
  club: string;
  /** gamedata image names; "" when the item has none */
  avatar: string;
  frame: string;
}

export function pvpHudPlayer(p: Pick<Player, "username" | "clubName" | "avatarId" | "profileFrameId">, loc: Pick<Loc, "t">, gd: Gamedata): PvpHudPlayer {
  return {
    name: p.username,
    club: p.clubName || loc.t("PVP_BATTLE_HUD_NO_CLUB"), // its colour tag drawn (rich text)
    avatar: (p.avatarId && avatarIcon(gd, p.avatarId)) || "",
    frame: (p.profileFrameId && frameIcon(gd, p.profileFrameId)) || "",
  };
}

export function applyPvpHud(view: UiTree, players: { one: PvpHudPlayer; two: PvpHudPlayer }, icons: ReadonlyMap<string, ImageRef>): void {
  for (const [path, p] of [
    [PVP_HUD.one, players.one],
    [PVP_HUD.two, players.two],
  ] as const) {
    const c = view.root.find(path);
    setText(c.find(PVP_PLAYER.name), p.name);
    setText(c.find(PVP_PLAYER.club), p.club);
    const avatar = c.find(PVP_PLAYER.avatar);
    setActive(avatar, setTexture(avatar, icons.get(p.avatar)));
    const frame = c.find(PVP_PLAYER.frame);
    setActive(frame, setTexture(frame, icons.get(p.frame)));
  }
}

/** What the players' HUD shows (tests and the end-to-end hook). */
export function pvpHudTexts(view: UiTree): { one: { name: string; club: string }; two: { name: string; club: string } } {
  const of = (path: string) => {
    const c = view.root.find(path);
    return { name: textOf(c.find(PVP_PLAYER.name)), club: plainRichText(textOf(c.find(PVP_PLAYER.club))) };
  };
  return { one: of(PVP_HUD.one), two: of(PVP_HUD.two) };
}
