// The rewards preview popup (ui_view_itemrewardspreviewview): a title, an optional description and the items a reward
// may hold, each with its count range ("5" or "5 - 10"). A locked event chest shows what it may hold in it. The close
// button or a tap outside its window closes it. Paths start below the view's root and were read from the v29 prefab.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { ItemCountRange } from "../gen/serverproto_pb";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { bindRewardList, rangeText, rewardIcons, rewardTexts, type Reward } from "./reward-items";
import { sceneImages, type Scene } from "./view-canvas";

export const REWARDS_PREVIEW_VIEW = "ui_view_itemrewardspreviewview";
const B = "Overlay Canvas/Background";
export const REWARDS_PREVIEW = {
  scrim: "Overlay Canvas/Scrim",
  window: B,
  close: `${B}/Close Button`,
  title: `${B}/Title Label`,
  description: `${B}/Description Label`,
  list: `${B}/Rewards/Scroll View Canvas/Scroll View`,
} as const;

/** The items a preview lists: those gamedata knows, each with its count range. */
export function previewRewards(ranges: readonly ItemCountRange[], gd: Gamedata): Reward[] {
  const items = gd.byId("inventoryItem");
  return ranges.flatMap((r) => {
    const row = items.get(Number(r.itemId));
    return row ? [{ itemId: r.itemId, icon: String(row.icon ?? ""), count: rangeText(r.countMin, r.countMax), vip: r.vipExclusive, chance: !r.guaranteed }] : [];
  });
}

/** `title` / `description`: localised texts ("": that label stays empty) */
export function bindRewardsPreview(tree: UiTree, title: string, description: string, rewards: readonly Reward[], icons: ReadonlyMap<string, ImageRef>): void {
  const root = tree.root;
  setText(root.find(REWARDS_PREVIEW.title), title);
  setText(root.find(REWARDS_PREVIEW.description), description);
  setActive(root.find(REWARDS_PREVIEW.description), description !== "");
  bindRewardList(tree, REWARDS_PREVIEW.list, rewards, icons);
}

export function rewardsPreviewTexts(tree: UiTree): { title: string; description: string; counts: string[] } {
  const root = tree.root;
  return { title: textOf(root.find(REWARDS_PREVIEW.title)), description: textOf(root.find(REWARDS_PREVIEW.description)), counts: rewardTexts(tree, REWARDS_PREVIEW.list) };
}

export const rewardsPreviewCloses = (tree: UiTree, on: readonly UiNode[]): boolean =>
  on.includes(tree.root.find(REWARDS_PREVIEW.close)) || tappedOutside(on, tree.root.find(REWARDS_PREVIEW.scrim), tree.root.find(REWARDS_PREVIEW.window));

/** what the popup needs of the screen it opens over */
export interface RewardsPreviewHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(index: number, x: number, y: number): UiNode[];
}

export class RewardsPreviewPopup {
  private tree: UiTree | null = null;
  private opening = 0;

  constructor(
    private readonly session: Session,
    private readonly host: RewardsPreviewHost,
  ) {}

  texts(): ReturnType<typeof rewardsPreviewTexts> | null {
    return this.tree ? rewardsPreviewTexts(this.tree) : null;
  }

  /** `titleKey` / `descriptionKey`: loc keys ("": none) */
  async show(ranges: readonly ItemCountRange[], titleKey: string, descriptionKey = ""): Promise<void> {
    const s = this.session;
    const opening = ++this.opening;
    const [gd, tree] = await Promise.all([s.gamedata("inventoryItem"), s.assets.prefab(REWARDS_PREVIEW_VIEW)]);
    const rewards = previewRewards(ranges, gd);
    const [icons, images] = await Promise.all([locateIcons(s.assets, rewardIcons(rewards)), sceneImages(s.assets, [tree])]);
    bindRewardsPreview(tree, titleKey ? s.loc.t(titleKey) : "", descriptionKey ? s.loc.t(descriptionKey) : "", rewards, icons);
    const scene = this.host.scene;
    if (!scene || opening !== this.opening) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.tree = tree;
    this.host.invalidate();
  }

  close(): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    const was = this.tree !== null;
    this.tree = null;
    if (was) this.host.invalidate();
  }

  /** a tap while open: true when the popup took it */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    if (rewardsPreviewCloses(tree, this.host.hitsIn(scene.trees.indexOf(tree), x, y))) this.close();
    return true;
  }
}
