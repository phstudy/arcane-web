// The chat's MANAGE popup (ui_view_chatsettingspopupview): the players the player blocked, one row each (avatar,
// level, name, club; the leader icon only for a club's leader) with its UNBLOCK button, or the empty list's text.
// Paths start below the prefab's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import { ClubRole, type PlayerProfileSimple } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { listItemIn, showTexture } from "./bind";

export const CHAT_SETTINGS_VIEW = "ui_view_chatsettingspopupview";
const P = "Overlay Canvas/Popup";
export const SETTINGS = {
  scrim: "Overlay Canvas/Scrim",
  window: P,
  close: `${P}/Close Button`,
  title: `${P}/Header Label`,
  list: `${P}/Blocked Users Scroll View Canvas/Scroll View`,
  content: `${P}/Blocked Users Scroll View Canvas/Scroll View/Viewport/Content`,
  empty: `${P}/Blocked Users Scroll View Canvas/Nothing label`,
} as const;
/** below each blocked player's row */
export const BLOCKED = {
  avatar: "Icon container/PlayerAvatar/Avatar",
  frame: "Icon container/PlayerAvatar/Frame",
  level: "Player/Club/Level/Name/Level",
  name: "Player/Club/Level/Name/Name",
  club: "Player/Club/Club/Name",
  leader: "Player/Club/Club/Leader icon container",
  unblock: "Unblock button",
} as const;

export function applyBlockedBindings(view: UiTree, players: readonly PlayerProfileSimple[], avatars: ReadonlyMap<bigint, ImageRef>, loc: Loc): void {
  const root = view.root;
  const item = listItemIn(view, SETTINGS.list);
  setText(root.find(SETTINGS.title), loc.t("CHAT_SETTINGS_POPUP_TITLE"));
  root.find(SETTINGS.content).children = players.map((p) => {
    const row = item.clone();
    setActive(row, true);
    setText(row.find(BLOCKED.level), String(p.level));
    setText(row.find(BLOCKED.name), p.username);
    setText(row.find(BLOCKED.club), p.clubName);
    setActive(row.find(BLOCKED.leader), p.clubRole === ClubRole.LEADER_ROLE);
    showTexture(row.find(BLOCKED.avatar), avatars.get(p.avatarId));
    setActive(row.find(BLOCKED.frame), false);
    return row;
  });
  setActive(root.find(SETTINGS.empty), players.length === 0);
}

export function blockedTexts(view: UiTree): { title: string; players: string[]; empty: boolean } {
  const root = view.root;
  return {
    title: textOf(root.find(SETTINGS.title)),
    players: root.find(SETTINGS.content).children.map((r) => textOf(r.find(BLOCKED.name))),
    empty: root.find(SETTINGS.empty).active,
  };
}
