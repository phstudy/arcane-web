// The home screen's player widgets the original fills from the player and the gamedata (the XP container: player-xp.ts): the VIP
// button (JOIN NOW for a player without VIP, its time left for a VIP; hidden while the VIP feature is locked). The
// header's items are hud-config.ts; the chat preview at the bottom left is chat-preview.ts.
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, type UiTree } from "../ui/tree";

export const HOME_HUD_TABLES = ["constants", "energyConstants", "inventoryItem"];

const VIP = "Overlay Canvas/Vip Container";
export const HOME_VIP = { container: VIP, button: `${VIP}/Vip Button`, timer: `${VIP}/Vip Button/Vip Timer Label`, get: `${VIP}/Vip Button/Vip Get Text` } as const;

/** The VIP button: hidden while VIP is locked; else JOIN NOW at half opacity, or the VIP's time left at full. */
export function applyHomeVip(view: UiTree, player: Player, now: number, loc: Pick<Loc, "t">): void {
  const root = view.root;
  const open = featureUnlocked(player, featureId("VIP"));
  const vip = open && Number(player.vipExpireTimestamp) > now;
  setActive(root.find(HOME_VIP.container), open);
  setActive(root.find(HOME_VIP.button), open);
  setActive(root.find(HOME_VIP.timer), vip);
  setActive(root.find(HOME_VIP.get), open && !vip);
  const group = root.find(HOME_VIP.container).components.find((c) => c.type === "CanvasGroup");
  if (group && "alpha" in group) group.alpha = vip ? 1 : 0.5;
  if (vip) setText(root.find(HOME_VIP.timer), formatTimeLeft(Number(player.vipExpireTimestamp) - now, loc));
}
