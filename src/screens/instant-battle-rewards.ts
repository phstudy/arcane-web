// The instant battle rewards popup (ui_view_instantbattlerewardsview): what an auto win won, shown after a tower's VIP
// auto win or a tower event's AUTO COMPLETE (and an event's instant battles). It lists the delta's items that were
// granted (a count above zero, or a club item), each as the reward lists show items; CONTINUE or a tap on the scrim
// closes it. Its REBATTLE buttons show only for a campaign run, which opens no rewards popup in this version, so they
// stay hidden (the view's own default). Paths start below the view's root and were read from the v29 prefab.
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { InventoryDelta } from "../gen/serverproto_pb";
import { tappedOutside } from "../ui/hit";
import { imageKey, setActive, setText, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { sceneImages, type Scene } from "./view-canvas";
import { bindRewardList, rewardsOf, rewardTexts, type Reward } from "./reward-items";

declare global {
  interface Window {
    /** an event's instant battle rewards popup while it is open, on pages opened with ?e2e */
    __arcaneInstantRewards?: ReturnType<typeof instantRewardsTexts>;
  }
}

export const INSTANT_REWARDS_VIEW = "ui_view_instantbattlerewardsview";
const C = "Overlay Canvas";
export const INSTANT_REWARDS = {
  scrim: `${C}/Scrim`,
  rebattle: `${C}/Rebattle Button`,
  rebattleMulti: `${C}/Rebattle Multi Button`,
  rebattleMultiText: `${C}/Rebattle Multi Button/Text`,
  done: `${C}/Continue Button`,
  list: `${C}/Scroll View Canvas/Scroll View`,
  title: `${C}/banner/Header`,
  /** the popup's panels: a tap on them is no tap on the scrim */
  windows: [`${C}/BG`, `${C}/Image`, `${C}/border`, `${C}/banner`, `${C}/Scroll View Canvas`],
} as const;

/** the rebattle count the multi button offers (the view's field; 5 in v29) */
export const REBATTLE_MULTI_COUNT = 5;

/** The items a run granted, as the popup lists them: a count above zero, or a club item. */
export function instantRewards(delta: InventoryDelta | undefined, gd: Gamedata): Reward[] {
  return rewardsOf((delta?.items ?? []).filter((i) => i.count > 0n || i.clubExclusive), gd);
}

/**
 * Fills the popup: the rewards, and the rebattle buttons for `maxBattles` battles left (0: none shown; the multi
 * button needs its count left).
 */
export function applyInstantRewards(view: UiTree, rewards: readonly Reward[], maxBattles: number, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setActive(root.find(INSTANT_REWARDS.rebattle), maxBattles !== 0);
  setActive(root.find(INSTANT_REWARDS.rebattleMulti), REBATTLE_MULTI_COUNT <= maxBattles);
  setText(root.find(INSTANT_REWARDS.rebattleMultiText), loc.t("INSTANT_BATTLE_REWARDS_REBATTLE_MULTI", REBATTLE_MULTI_COUNT));
  bindRewardList(view, INSTANT_REWARDS.list, rewards, icons);
}

/** What a tap on the popup does: close it (CONTINUE, the scrim), or nothing. */
export function instantRewardsTap(view: UiTree, hits: readonly UiNode[]): "close" | null {
  if (hits.includes(view.root.find(INSTANT_REWARDS.done))) return "close";
  return tappedOutside(hits, view.root.find(INSTANT_REWARDS.scrim), ...INSTANT_REWARDS.windows.map((p) => view.root.find(p))) ? "close" : null;
}

/** What the popup shows (tests and the end-to-end hooks). */
export function instantRewardsTexts(view: UiTree): { rewards: string[]; rebattle: boolean } {
  return { rewards: rewardTexts(view, INSTANT_REWARDS.list), rebattle: view.root.find(INSTANT_REWARDS.rebattle).active };
}

/** what the popup needs of its screen */
export interface InstantRewardsHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(i: number, x: number, y: number): UiNode[];
}

/** The popup over a screen: opened with what a run granted, closed by CONTINUE or the scrim. */
export class InstantRewardsPopup {
  tree: UiTree | null = null;

  constructor(
    private readonly session: { readonly assets: Assets; readonly loc: Pick<Loc, "t">; gamedata(...tables: string[]): Promise<Gamedata> },
    private readonly host: InstantRewardsHost,
  ) {}

  async open(delta: InventoryDelta | undefined): Promise<void> {
    const rewards = instantRewards(delta, await this.session.gamedata("inventoryItem"));
    const [tree, icons] = await Promise.all([this.session.assets.prefab(INSTANT_REWARDS_VIEW), locateIcons(this.session.assets, rewards.map((r) => r.icon))]);
    applyInstantRewards(tree, rewards, 0, icons, this.session.loc);
    const scene = this.host.scene;
    if (!scene) return;
    this.close();
    for (const [k, v] of await sceneImages(this.session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
    for (const ref of icons.values()) if (!scene.images.has(imageKey(ref))) scene.images.set(imageKey(ref), await this.session.assets.image(ref.bundle, ref.pathId));
    scene.trees.push(tree);
    this.tree = tree;
    this.host.invalidate();
  }

  close(): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    this.tree = null;
    this.host.invalidate();
  }

  /** a tap: true when the popup was open (it took the tap) */
  tap(x: number, y: number): boolean {
    const scene = this.host.scene;
    if (!this.tree || !scene) return false;
    if (instantRewardsTap(this.tree, this.host.hitsIn(scene.trees.lastIndexOf(this.tree), x, y)) === "close") this.close();
    return true;
  }

  texts(): ReturnType<typeof instantRewardsTexts> | null {
    return this.tree ? instantRewardsTexts(this.tree) : null;
  }
}
