// A campaign battle's attempt refresh popup (ui_view_campaignlimitedattemptrefreshpopupview) over a screen: what
// buying the day's attempts back costs, REFRESH buys them once (buy_pve_refresh), the VIP heart opens the VIP store,
// its close button or a tap outside its window closes it. Opened by the node details' REFRESH ATTEMPTS and by the
// auto-win popup's (node details, an item find row).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { BuyPveRefreshRequestSchema, BuyPveRefreshResponseSchema, type Player } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { imageKey, textOf, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { applyRefreshBindings, attemptInfo, REFRESH, REFRESH_VIEW, refreshIcon, refreshTap, VIP_FEATURE, type AttemptInfo, type VipState } from "./campaign-attempts";
import { CAMPAIGN_TABLES, identMsg, type Ident } from "./campaign-data";
import { RESTRICTION_TABLES } from "./restriction-labels";
import { plainText } from "./squad-bindings";
import { isVip } from "./unit-upgrades";
import { sceneImages, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

/** the tables the attempts and their refresh read */
export const ATTEMPT_TABLES = [...CAMPAIGN_TABLES, "lockableFeatures", ...RESTRICTION_TABLES];

/** the player's VIP marks: the VIP feature open, VIP now */
export const vipState = (player: Player, now: number): VipState => ({ unlocked: featureUnlocked(player, featureId(VIP_FEATURE)), vip: isVip(player, now) });

/** a battle's daily attempts now (null: no limit) */
export const attemptsOf = (gd: Gamedata, player: Player, ident: Ident | undefined, now: number): AttemptInfo | null => (ident ? attemptInfo(gd, player, ident, isVip(player, now), now) : null);

/** the request lock's key of a battle's attempt refresh (the club's free one too) */
export const refreshKey = (ident: Ident): string => `attempt refresh ${ident.campaignId}:${ident.mapIndex}:${ident.nodeIndex}:${ident.battleIndex}`;

/** Buys a battle's attempts back (with the club's free refresh: `free`) once, and applies the answer to the player. */
export async function buyAttemptRefresh(session: Session, ident: Ident, free: boolean): Promise<"done" | "busy"> {
  const got = await sendOnce(session, refreshKey(ident), LIGHT_SCRIM, async (send) => {
    const res = await send.call("buy_pve_refresh", create(BuyPveRefreshRequestSchema, { campaignIdentifier: identMsg(ident), ...(free ? { useFreeClubSupport: true } : {}) }), BuyPveRefreshResponseSchema);
    await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), ...(res.updatedProgress ? { campaignProgress: [res.updatedProgress] } : {}) });
  });
  return got === "busy" ? "busy" : "done";
}

/** what the popup needs of its screen */
export interface RefreshHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(i: number, x: number, y: number): UiNode[];
  notice(text: string): void;
  log(e: unknown): void;
  /** the VIP heart: the VIP store */
  vipStore(): void;
  /** the attempts were bought back (the screen binds them again) */
  refreshed(): Promise<void>;
}

export class AttemptRefreshPopup {
  /** the popup while open */
  tree: UiTree | null = null;

  constructor(
    private readonly session: Session,
    private readonly host: RefreshHost,
    private readonly ident: Ident,
    private readonly now: () => number = serverNow,
  ) {}

  async open(): Promise<void> {
    const session = this.session;
    const [gd, player, tree] = await Promise.all([session.gamedata(...ATTEMPT_TABLES), session.player(), session.assets.prefab(REFRESH_VIEW)]);
    const t = this.now();
    const a = attemptsOf(gd, player, this.ident, t);
    if (!a) return;
    const icons = await locateIcons(session.assets, [refreshIcon(gd, a)]);
    applyRefreshBindings(tree, a, gd, vipState(player, t), session.loc, icons, t);
    const scene = this.host.scene;
    if (!scene) return;
    for (const [k, v] of await sceneImages(session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
    for (const ref of icons.values()) if (!scene.images.has(imageKey(ref))) scene.images.set(imageKey(ref), await session.assets.image(ref.bundle, ref.pathId));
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

  /** what the popup shows (the end-to-end hooks) */
  texts(): { cost: string } | null {
    return this.tree ? { cost: textOf(this.tree.root.find(REFRESH.cost)) } : null;
  }

  /** a tap: true when the popup was open (it took the tap) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    const on = this.host.hitsIn(scene.trees.lastIndexOf(tree), x, y);
    if (on.includes(tree.root.find(REFRESH.button))) {
      if (!this.session.requests.has(refreshKey(this.ident))) void this.buy().catch((e: unknown) => this.host.log(e));
    } else if (on.includes(tree.root.find(REFRESH.vipHeart))) this.host.vipStore();
    else if (on.includes(tree.root.find(REFRESH.close)) || tappedOutside(on, tree.root.find(REFRESH.scrim), tree.root.find(REFRESH.window))) this.close();
    return true;
  }

  /** REFRESH: buy the day's attempts back, once */
  private async buy(): Promise<void> {
    const session = this.session;
    const [gd, player] = await Promise.all([session.gamedata(...ATTEMPT_TABLES), session.player()]);
    const a = attemptsOf(gd, player, this.ident, this.now());
    if (!a) return;
    const owned = player.itemInventory.filter((i) => Number(i.id) === a.refreshItem).reduce((n, i) => n + i.count, 0n);
    const did = refreshTap(gd, session.loc, a, owned);
    if (did.kind === "short") return this.host.notice(plainText(did.text));
    try {
      if ((await buyAttemptRefresh(session, this.ident, false)) === "busy") return;
    } catch (e) {
      this.host.log(e);
      return;
    }
    this.close();
    await this.host.refreshed();
  }
}
