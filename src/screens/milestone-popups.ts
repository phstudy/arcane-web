// The milestone popups. The info popup (ui_view_eventmilestonerewardinfoview), from a milestone screen's info button,
// says how that kind of milestone works: its title and text are the view's own keys for the milestone's kind (a tower
// event, a raid, a contest, a summoner showdown, a club expedition). The settled rewards popup
// (ui_view_resolvedeventmilestonerewardsview) lists what the server granted by itself for milestones reached but not
// claimed before their time ran out (a contest's end among them): the limited time events show it when their events
// arrive with such rewards, every granted item (nothing taken away) as the reward lists show items. Both close on
// their close button or the scrim; a tap on a settled item opens its details popup over it (item-details.ts), whose
// FIND, GO and JOIN CLUB leave for their screens. Paths start below each view's root and were read from the v29
// prefabs.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { InventoryDelta } from "../gen/serverproto_pb";
import { setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import type { itemDetailsTexts } from "./item-details";
import { ItemDetailsPopup } from "./item-details-popup";
import type { Nav } from "./nav";
import { locateIcons } from "./bind";
import type { PopupLayer } from "./popup-layer";
import { bindRewardList, rewardIcons, rewardsOf, rewardTexts, type Reward } from "./reward-items";
import { sceneImages, type Scene } from "./view-canvas";

/** what a milestone screen's milestones belong to */
export type MilestoneKind = "tower" | "raid" | "contest" | "showdown" | "expedition";

export const MILESTONE_INFO_VIEW = "ui_view_eventmilestonerewardinfoview";
export const MILESTONE_INFO = { title: "Overlay Canvas/header TEXT", body: "Overlay Canvas/body TEXT" } as const;

/** the info popup's title and text keys per kind (the view's fields) */
export const MILESTONE_INFO_KEYS: Record<MilestoneKind, { title: string; body: string }> = {
  tower: { title: "EVENT_MILESTONE_INFO_HEADER", body: "EVENT_MILESTONE_INFO_BODY" },
  raid: { title: "RAID_MILESTONES", body: "RAID_MILESTONE_INFO_BODY" },
  contest: { title: "LC_MILESTONE_INFO_HEADER", body: "LC_MILESTONE_INFO_BODY" },
  showdown: { title: "LTA_MILESTONE_INFO_HEADER", body: "LTA_MILESTONE_INFO_BODY" },
  expedition: { title: "MILESTONE_CLUB_EXPEDITION_REWARD_NAME", body: "MILESTONE_CLUB_EXPEDITION_REWARD_DESC" },
};

export function applyMilestoneInfo(view: UiTree, kind: MilestoneKind, loc: Pick<Loc, "t">): void {
  const keys = MILESTONE_INFO_KEYS[kind];
  setText(view.root.find(MILESTONE_INFO.title), loc.t(keys.title));
  setText(view.root.find(MILESTONE_INFO.body), loc.t(keys.body));
}

export const milestoneInfoTexts = (view: UiTree) => ({ title: textOf(view.root.find(MILESTONE_INFO.title)), body: textOf(view.root.find(MILESTONE_INFO.body)) });

export const SETTLED_VIEW = "ui_view_resolvedeventmilestonerewardsview";
export const SETTLED = {
  list: "Overlay Canvas/Scroll View Canvas/Scroll View",
  content: "Overlay Canvas/Scroll View Canvas/Scroll View/Viewport/Content",
  scrim: "Overlay Canvas/Scrim",
  /** the parts drawn over the scrim (a tap on them is no tap on the scrim) */
  window: ["Overlay Canvas/BG", "Overlay Canvas/Image", "Overlay Canvas/border", "Overlay Canvas/banner", "Overlay Canvas/Scroll View Canvas"],
  continue: "Overlay Canvas/Continue Button",
} as const;

/** the rewards the popup lists: every item granted (a count taken away is left out) */
export const settledRewards = (delta: InventoryDelta, gd: Gamedata): Reward[] => rewardsOf(delta.items.filter((i) => i.count >= 0n), gd);

export function applySettledRewards(view: UiTree, rewards: readonly Reward[], icons: ReadonlyMap<string, ImageRef>): void {
  bindRewardList(view, SETTLED.list, rewards, icons);
}

export const settledTexts = (view: UiTree): string[] => rewardTexts(view, SETTLED.list);

/** Opens the info popup of `kind` on the screen's popup layer. */
export async function openMilestoneInfo(session: Pick<Session, "assets" | "loc">, layer: PopupLayer, kind: MilestoneKind): Promise<UiTree> {
  const tree = await session.assets.prefab(MILESTONE_INFO_VIEW);
  applyMilestoneInfo(tree, kind, session.loc);
  layer.open(tree, await sceneImages(session.assets, [tree]));
  return tree;
}

/** what the settled popup needs of the screen it shows over */
export interface SettledHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  /** the hits of a tree of the scene */
  hitsIn(index: number, x: number, y: number): UiNode[];
}

/**
 * The settled rewards popup with its items' details: over the screen's views, it takes every tap while open. Its
 * scrim and CONTINUE close it; an item opens the item's details over it (their close button or scrim close them; FIND,
 * GO and JOIN CLUB leave for their screens).
 */
export class SettledRewardsPopup {
  private tree: UiTree | null = null;
  private rewards: Reward[] = [];
  /** the details of an item tapped, over the popup */
  private readonly details: ItemDetailsPopup;

  constructor(
    private readonly nav: Nav,
    private readonly host: SettledHost,
  ) {
    this.details = new ItemDetailsPopup(nav, host);
  }

  get open(): boolean {
    return this.tree !== null;
  }

  /** the settled items (their counts) and the open details' texts, for tests */
  texts(): { items: string[]; details: ReturnType<typeof itemDetailsTexts> | null } | null {
    return this.tree ? { items: settledTexts(this.tree), details: this.details.texts() } : null;
  }

  async show(delta: InventoryDelta): Promise<void> {
    const session = this.nav.session;
    const gd = await session.gamedata("inventoryItem");
    const rewards = settledRewards(delta, gd);
    const [tree, icons] = await Promise.all([session.assets.prefab(SETTLED_VIEW), locateIcons(session.assets, rewardIcons(rewards))]);
    applySettledRewards(tree, rewards, icons);
    this.push(tree, await sceneImages(session.assets, [tree]));
    this.close();
    this.tree = tree;
    this.rewards = rewards;
  }

  private push(tree: UiTree, images: Scene["images"]): boolean {
    const scene = this.host.scene;
    if (!scene) {
      for (const img of images.values()) img.close();
      return false;
    }
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.host.invalidate();
    return true;
  }

  private pop(tree: UiTree | null): void {
    const scene = this.host.scene;
    const i = tree && scene ? scene.trees.lastIndexOf(tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    this.host.invalidate();
  }

  close(): void {
    this.details.close();
    this.pop(this.tree);
    this.tree = null;
  }

  /** a tap: true when the popup was open (it takes every tap then) */
  tap(x: number, y: number): boolean {
    const scene = this.host.scene;
    if (!this.tree || !scene) return false;
    if (this.details.tap(x, y)) return true;
    const root = this.tree.root;
    const on = this.host.hitsIn(scene.trees.indexOf(this.tree), x, y);
    const at = root.find(SETTLED.content).children.findIndex((item) => on.includes(item));
    const reward = this.rewards[at];
    if (reward) {
      // only while this popup is still open when the details come
      this.details.show(reward.itemId).then(() => !this.tree && this.details.close()).catch((e: unknown) => this.nav.log(e));
      return true;
    }
    if (on.includes(root.find(SETTLED.continue)) || tappedOutside(on, root.find(SETTLED.scrim), ...SETTLED.window.map((p) => root.find(p)))) this.close();
    return true;
  }
}
