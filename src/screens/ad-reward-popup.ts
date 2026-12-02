// The video reward popup (ui_view_adrewardview): what a watched video gave, over the screen it was watched from. It
// lists the items a claim granted (the watch-a-video daily quest, the energy bonus), or says a reward as text (the
// energy generation bonus) in place of the list. CONTINUE or the scrim closes it. No video plays here: the reward comes
// as if one had been watched, as in the patched clients.
import type { Session } from "../app";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside, within } from "../ui/hit";
import { locateIcons } from "./bind";
import { bindRewardList, rewardIcons, rewardIn, rewardTexts, type Reward } from "./reward-items";
import { sceneImages, type Scene } from "./view-canvas";

export const AD_REWARD_VIEW = "ui_view_adrewardview";

export const AD_REWARD = {
  scrim: "Overlay Canvas/Scrim",
  continue: "Overlay Canvas/Continue Button",
  /** the granted items' list and the box it sits in */
  list: "Overlay Canvas/Scroll View Canvas/Scroll View",
  listBox: "Overlay Canvas/Scroll View Canvas",
  /** the reward said as text, and the box it sits in */
  textBox: "Overlay Canvas/Reward Text",
  text: "Overlay Canvas/Reward Text/Label",
} as const;

/** what the popup shows: the items granted, or a text */
export type AdReward = { kind: "items"; rewards: readonly Reward[] } | { kind: "text"; text: string };

/** Fills the popup: the list of items (the text box off), or the text (the list off). */
export function bindAdReward(tree: UiTree, reward: AdReward, icons: Parameters<typeof bindRewardList>[3]): void {
  const root = tree.root;
  const items = reward.kind === "items";
  setActive(root.find(AD_REWARD.listBox), items);
  setActive(root.find(AD_REWARD.textBox), !items);
  if (items) bindRewardList(tree, AD_REWARD.list, reward.rewards, icons);
  else setText(root.find(AD_REWARD.text), reward.text);
}

/** What the popup shows (tests, end-to-end hooks): the listed counts, or the text. */
export function adRewardTexts(tree: UiTree): { items: string[] | null; text: string | null } {
  const root = tree.root;
  return {
    items: root.find(AD_REWARD.listBox).active ? rewardTexts(tree, AD_REWARD.list) : null,
    text: root.find(AD_REWARD.textBox).active ? textOf(root.find(AD_REWARD.text)) : null,
  };
}

/** Whether a tap on these nodes closes the popup: its close handlers are CONTINUE and the scrim (a tap outside its parts). */
export function adRewardCloses(tree: UiTree, on: readonly UiNode[]): boolean {
  const canvas = tree.root.find("Overlay Canvas");
  const scrim = tree.root.find(AD_REWARD.scrim);
  return within(tree.root.find(AD_REWARD.continue), on as UiNode[]) || tappedOutside(on, scrim, ...canvas.children.filter((c) => c !== scrim));
}

export interface AdRewardHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(index: number, x: number, y: number): UiNode[];
  /** a listed reward tapped: its item's details (with the list's VIP flag); none: the list takes no item taps */
  details?(reward: { itemId: bigint; vip: boolean }): void;
}

export class AdRewardPopup {
  private tree: UiTree | null = null;
  private opening = 0;

  constructor(
    private readonly session: Pick<Session, "assets">,
    private readonly host: AdRewardHost,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  texts(): ReturnType<typeof adRewardTexts> | null {
    return this.tree ? adRewardTexts(this.tree) : null;
  }

  async show(reward: AdReward): Promise<void> {
    const opening = ++this.opening;
    const tree = await this.session.assets.prefab(AD_REWARD_VIEW);
    const icons = await locateIcons(this.session.assets, reward.kind === "items" ? rewardIcons(reward.rewards) : []);
    bindAdReward(tree, reward, icons);
    const images = await sceneImages(this.session.assets, [tree]);
    const scene = this.host.scene;
    if (!scene || opening !== this.opening) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    else v.close();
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

  /** a tap while open: true when the popup took it (the screen below takes no tap meanwhile) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    const on = this.host.hitsIn(scene.trees.indexOf(tree), x, y);
    const reward = this.host.details && rewardIn(on);
    if (reward) this.host.details!(reward);
    else if (adRewardCloses(tree, on)) this.close();
    return true;
  }
}
