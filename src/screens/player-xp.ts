// A view's player XP container (the home header's top left, the quests banner, the profile): the player's avatar and
// profile frame, the XP bar's fill and the XP label ("held / needed", or the max level text at the last level). The
// container's component names its parts by its fields; a view that shows the progress (the player's own profile) turns
// the bar and the label on. The level and name labels are bound by each view.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { refNode, setActive, setText, type ImageRef, type UiNode } from "../ui/tree";
import { avatarIcon, frameIcon } from "./avatar";
import type { Assets } from "../content/assets";
import { locateIcons, showTexture } from "./bind";

/** the container's component */
const CONTAINER = "PlayerXpContainer";
/** the label the last level shows in place of the XP */
const MAX_LEVEL = "PLAYER_LEVEL_MAX";

export interface XpProgress {
  /** the bar's fill, 0..1 */
  fill: number;
  /** "held / needed" of the next level's XP; null at the last level */
  next: { held: number; needed: number } | null;
}

/** The player's XP toward the next level: the XP item held of its requirement; the last level is full. */
export function xpProgress(gd: Gamedata, player: Player): XpProgress {
  const t = gd.single("constants").playerLevelTable as { xpInventoryItem?: number; levels?: { xpRequired?: number }[] } | undefined;
  const levels = t?.levels ?? [];
  const next = Number(player.level) + 1;
  if (next >= levels.length) return { fill: 1, next: null };
  const needed = Number(levels[next]?.xpRequired ?? 0);
  const xpId = BigInt(t?.xpInventoryItem ?? 0);
  const held = player.itemInventory.filter((i) => i.id === xpId).reduce((n, i) => n + Number(i.count), 0);
  return { fill: needed > 0 ? Math.min(1, Math.max(0, held / needed)) : 1, next: { held, needed } };
}

/** the gamedata image names of the player's avatar and frame, to locate */
export function avatarIcons(gd: Gamedata, player: Pick<Player, "avatarId" | "profileFrameId">): string[] {
  return [player.avatarId ? avatarIcon(gd, player.avatarId) : undefined, player.profileFrameId ? frameIcon(gd, player.profileFrameId) : undefined].filter((x): x is string => !!x);
}

export interface PlayerXpModel {
  xp: XpProgress;
  avatar: ImageRef | undefined;
  frame: ImageRef | undefined;
}

/** the model of `player`'s container, with the located avatar images (`icons`, by gamedata name) */
export function playerXpModel(gd: Gamedata, player: Player, icons: ReadonlyMap<string, ImageRef>): PlayerXpModel {
  const avatar = player.avatarId ? avatarIcon(gd, player.avatarId) : undefined;
  const frame = player.profileFrameId ? frameIcon(gd, player.profileFrameId) : undefined;
  return { xp: xpProgress(gd, player), avatar: avatar ? icons.get(avatar) : undefined, frame: frame ? icons.get(frame) : undefined };
}

/** the view's XP containers (the nodes carrying the container component) */
export function xpContainers(root: UiNode): UiNode[] {
  const out: UiNode[] = [];
  const walk = (n: UiNode) => {
    if (n.components.some((c) => c.type === CONTAINER)) out.push(n);
    n.children.forEach(walk);
  };
  walk(root);
  return out;
}

/**
 * Binds the container at `container` (in the view at `root`): the avatar and frame (an image without its picture is
 * off), the bar's fill and the XP label. `showProgress`: the bar and the label shown (the player's own profile); null
 * leaves them as the prefab has them.
 */
export function bindPlayerXp(root: UiNode, container: UiNode, m: PlayerXpModel, loc: Pick<Loc, "t">, showProgress: boolean | null = null): void {
  const field = (f: string) => refNode(root, container, f);
  const avatar = field("_playerAvatar");
  if (avatar) {
    const image = (f: string) => refNode(root, avatar, f);
    const a = image("_avatar");
    const fr = image("_frame");
    if (a) showTexture(a, m.avatar);
    if (fr) showTexture(fr, m.frame);
  }
  const label = field("_xpProgressLabel");
  const level = field("_playerLevelLabel");
  // a container whose XP label is its level label shows the level there (the level is written last)
  if (label && label !== level) setText(label, m.xp.next ? `${m.xp.next.held} / ${m.xp.next.needed}` : loc.t(MAX_LEVEL));
  const fill = field("_playerLevelProgressFillImage");
  const image = fill?.components.find((c) => c.kind === "Image");
  if (fill && image && "fillAmount" in image) {
    image.fillAmount = m.xp.fill;
    setActive(fill, true);
  }
  if (showProgress !== null) {
    const bar = field("_progressBar");
    if (bar) setActive(bar, showProgress);
    if (label && label !== level) setActive(label, showProgress);
  }
}

/** Binds every XP container of the view at `root` to `player`, locating the avatar images first. */
export async function bindViewXp(assets: Pick<Assets, "named">, root: UiNode, gd: Gamedata, player: Player, loc: Pick<Loc, "t">, showProgress: boolean | null = null): Promise<void> {
  const icons = await locateIcons(assets, avatarIcons(gd, player));
  const m = playerXpModel(gd, player, icons);
  for (const c of xpContainers(root)) bindPlayerXp(root, c, m, loc, showProgress);
}
