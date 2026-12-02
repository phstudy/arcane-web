// A campaign map's reward chests: each map of the gamedata that names a reward player activity puts a chest on the
// world's "<map>-Reward" marker ("… H" on the Elite path). The chest is locked while its activity is not complete
// (the lock shows), claimable once it is, and claimed once the server took the activity away. While a chest is
// claimable, the battles of the maps after it stay locked. A tap on a claimable chest opens the choose-reward popup
// (one option per reward choice; CLAIM sends claim_activity with the choice once and opens the granted items); a tap
// on a locked chest lists what it holds (a claimed one has no activity left: the tap does nothing). Paths start below each prefab's root and were read from the v29
// prefabs.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player, PlayerActivity } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, prefabOf, setTexture, type Hidden } from "./bind";
import { campaignRow } from "./campaign-data";
import { abbreviated } from "../ui/number-format";

export type ChestState = "locked" | "claimable" | "claimed";

export interface Chest {
  mapIndex: number;
  /** on the Elite path ("… H" markers) */
  elite: boolean;
  activityId: bigint;
  state: ChestState;
  /** the gamedata asset of the chest's own picture ("<bundle>/<asset>"), "" for none */
  rewardAsset: string;
}

/** a chest's state from its activity: gone once claimed, locked until complete */
export function chestState(activity: PlayerActivity | undefined): ChestState {
  if (!activity) return "claimed";
  return activity.currentValue < activity.requiredValue ? "locked" : "claimable";
}

/** The chests of a campaign's maps (gamedata map rewardPlayerActivityId). */
export function campaignChests(gd: Gamedata, player: Pick<Player, "activities">, campaignId: number, elite = false): Chest[] {
  const maps = (campaignRow(gd, campaignId).maps as Row[] | undefined) ?? [];
  return maps.flatMap((m, mapIndex) => {
    const id = BigInt(Number(m.rewardPlayerActivityId ?? 0));
    if (!id) return [];
    const activity = player.activities.find((a) => a.definitionId === id);
    return [{ mapIndex, elite, activityId: id, state: chestState(activity), rewardAsset: String(m.rewardAsset ?? "") }];
  });
}

/** the maps whose battles stay locked: every map after one whose chest waits to be claimed */
export function blockedFrom(chests: readonly Chest[]): number {
  const first = chests.filter((c) => c.state === "claimable").map((c) => c.mapIndex);
  return first.length ? Math.min(...first) + 1 : Infinity;
}

export const chestMarker = (c: Pick<Chest, "mapIndex" | "elite">): string => `${c.mapIndex + 1}-Reward${c.elite ? " H" : ""}`;
/** a world marker that holds a map's chest (not a battle) */
export const isChestMarker = (name: string): boolean => /^\d+-Reward( H)?$/.test(name);

export const CHEST_FIELD = "_campaignWorldRewardNodeArchetype";
const MAIN = "Main Container";
export const CHEST = {
  button: MAIN,
  title: `${MAIN}/Title Label`,
  unclaimed: `${MAIN}/Unclaimed`,
  claimable: `${MAIN}/Claimable`,
  claimed: `${MAIN}/Claimed`,
  /** the chest picture of each state root, and the campaign's own picture over it */
  chest: "Chest",
  custom: "Custom",
} as const;
const CHEST_HIDDEN: readonly Hidden[] = [
  { path: `${MAIN}/Campaign3DReward`, why: "the 3D chest is filmed by its own camera into the state's chest picture (campaign-map-3d.ts), not drawn in the view" },
  { path: `${MAIN}/Node`, why: "the node picture is the 3D render target" },
  { path: `${MAIN}/Claimed/Node`, why: "the node picture is the 3D render target" },
];

/** Puts a chest tile on each chest's marker of the world. */
export function applyChestTiles(world: UiTree, content: string, chests: readonly Chest[], loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const w = world.root;
  const archetype = prefabOf(world, w, CHEST_FIELD);
  for (const c of chests) {
    const marker = w.find(`${content}/${chestMarker(c)}`);
    const tile = archetype.clone();
    setActive(tile, true);
    setText(tile.find(CHEST.title), loc.t("CAMPAIGN_REWARD_NODE_TEXT"));
    setActive(tile.find(CHEST.unclaimed), c.state === "locked");
    setActive(tile.find(CHEST.claimable), c.state === "claimable");
    setActive(tile.find(CHEST.claimed), c.state === "claimed");
    for (const root of [CHEST.unclaimed, CHEST.claimable, CHEST.claimed]) {
      // the state's chest picture shows the reward camera's picture of the 3D chest in place of its own texture
      // (drawn under the view: campaign-map-3d.ts)
      const chest = tile.find(`${root}/${CHEST.chest}`).component("RawImage");
      if (chest) {
        chest.texture = null;
        chest.renderTarget = true;
      }
      const custom = tile.find(`${root}/${CHEST.custom}`);
      // an image the worker could not locate stays hidden: an empty RawImage would draw as a white box
      setActive(custom, setTexture(custom, icons.get(c.rewardAsset)));
    }
    hide(tile, CHEST_HIDDEN);
    marker.children = [tile];
  }
}

/** The chest tile on a chest's marker. */
export function chestTileOf(world: UiTree, content: string, c: Pick<Chest, "mapIndex" | "elite">): UiNode | undefined {
  return world.root.find(`${content}/${chestMarker(c)}`).children[0];
}

/** what the chests show, for tests */
export function chestTexts(world: UiTree, content: string, chests: readonly Chest[]): { marker: string; state: ChestState | null }[] {
  return chests.map((c) => {
    const t = chestTileOf(world, content, c);
    const state = !t ? null : t.find(CHEST.unclaimed).active ? "locked" : t.find(CHEST.claimable).active ? "claimable" : t.find(CHEST.claimed).active ? "claimed" : null;
    return { marker: chestMarker(c), state };
  });
}

// ---- the choose-reward popup (a claimable chest) --------------------------------------------------------------------

export const CHOOSE_VIEW = "ui_view_playeractivitychooserewardview";
const O = "Overlay Canvas";
export const CHOOSE = {
  scrim: `${O}/Scrim`,
  header: `${O}/Header Label`,
  options: `${O}/Options container`,
  /** below each option */
  claim: "Claim button",
  claimText: "Claim button/Text",
  pack: "Pack transform",
} as const;
const OPTION_HIDDEN = ["Camera", "vfx_ui_tile_reward_l_01", "dots"];

/** One option per reward choice of the activity (one for an activity without choices). */
export function applyChooseBindings(view: UiTree, activity: PlayerActivity, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setText(root.find(CHOOSE.header), loc.t("PLAYER_ACTIVITY_CHOOSE_REWARD_POPUP_TITLE"));
  const options = root.find(CHOOSE.options);
  const template = options.children[0];
  if (!template) throw new Error(`${view.bundle}: ${CHOOSE.options} holds no option`);
  const n = Math.max(1, activity.rewardChoices.length);
  options.children = Array.from({ length: n }, () => {
    const o = template.clone();
    setActive(o, true);
    setText(o.find(CHOOSE.claimText), loc.t("PLAYER_ACTIVITY_CLAIM"));
    // the pack picture is a 3D render of the choice's preview; not drawn yet
    setActive(o.find(CHOOSE.pack), false);
    for (const p of OPTION_HIDDEN) setActive(o.find(p), false);
    return o;
  });
}

/** the option whose CLAIM a tap hit (0-based), or -1 */
export function chooseAt(view: UiTree, on: readonly UiNode[]): number {
  return view.root.find(CHOOSE.options).children.findIndex((o) => on.includes(o.find(CHOOSE.claim)));
}

/** the claim request's reward choice: the option's index + 1, 0 for an activity without choices */
export const rewardChoice = (activity: PlayerActivity, option: number): bigint => (activity.rewardChoices.length ? BigInt(option + 1) : 0n);

// ---- what a locked or claimed chest holds -----------------------------------------------------------------------------

export const INFO_VIEW = "ui_view_itemcountinfopopupview";
const MC = `${O}/Main Container`;
export const CHEST_INFO = {
  scrim: `${O}/Scrim`,
  window: MC,
  close: `${MC}/Close Button`,
  title: `${MC}/Banner/Chance title`,
  list: `${MC}/Chance Items Scroll Canvas/Chance Items Scroll Rect`,
  content: `${MC}/Chance Items Scroll Canvas/Chance Items Scroll Rect/Viewport/Content`,
} as const;
const ROW = { icon: "Image/InventoryItemIconWidget/Icon", name: "Item Name", prefix: "Quantity/Prefix", quantity: "Quantity/Quantity", owned: "Owned", chance: "ChanceIcon", vip: "Image/VipIcon", overlays: ["Image/InventoryItemIconWidget/Overlay 1", "Image/InventoryItemIconWidget/Overlay 2"] } as const;

export interface ChestItem {
  itemId: bigint;
  count: bigint;
  icon: string;
  nameKey: string;
}

/** Every item the chest's activity holds (its rewards, then each choice's), in order. */
export function chestItems(gd: Gamedata, activity: PlayerActivity): ChestItem[] {
  const items = gd.byId("inventoryItem");
  return [...activity.rewards, ...activity.rewardChoices.flatMap((c) => c.rewards)].map((r) => {
    const row = items.get(Number(r.id));
    return { itemId: r.id, count: r.count, icon: String(row?.icon ?? ""), nameKey: String(row?.nameKey ?? "") };
  });
}

/** Binds the chest's contents: the PRIZE title and a row per item (picture, name, count). */
export function applyChestInfoBindings(view: UiTree, items: readonly ChestItem[], loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(CHEST_INFO.title), loc.t("CAMPAIGN_REWARD_NODE_TEXT"));
  const template = listItemIn(view, CHEST_INFO.list);
  root.find(CHEST_INFO.content).children = items.map((it) => {
    const row = template.clone();
    setActive(row, true);
    const icon = row.find(ROW.icon);
    setActive(icon, setTexture(icon, icons.get(it.icon)));
    for (const p of ROW.overlays) setActive(row.find(p), false);
    setActive(row.find(ROW.vip), false);
    setText(row.find(ROW.name), loc.t(it.nameKey));
    setActive(row.find(ROW.prefix), false);
    setText(row.find(ROW.quantity), abbreviated(it.count));
    setActive(row.find(ROW.owned), false);
    setActive(row.find(ROW.chance), false);
    return row;
  });
}

/** the rows the chest's contents list, for tests */
export const chestInfoTexts = (view: UiTree): string[] => view.root.find(CHEST_INFO.content).children.map((r) => `${textOf(r.find(ROW.name))} ${textOf(r.find(ROW.quantity))}`);
