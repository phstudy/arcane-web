// An inventory item's details popup (item-details.ts) over a screen's views: opened for an item (a reward list's item,
// a header's item), it takes every tap while open. Its close button and scrim close it; FIND opens item find, GO
// follows the item's deep link, JOIN CLUB the club list, REQUEST asks the club for the item (or opens the club's
// requests while the next request is not due), a unit of a gear piece's used-by list opens its details, and a VIP-only
// item's marker the store's VIP offer.
import { create } from "@bufbuild/protobuf";
import { GetClubItemInventoryRequestSchema, GetClubItemInventoryResponseSchema } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import type { UiNode, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { clubListScreen } from "./club-list";
import { pressRequest } from "./club-item-request";
import type { Player } from "../gen/serverproto_pb";
import { ConfirmDialog } from "./confirm-dialog";
import { followDeepLink } from "./deep-link";
import { emoteFrame, loadEmoteClip } from "./battle-emotes";
import { Ease } from "../motion/ease";
import { motion } from "../motion/clock";
import { tween, type Channel, type Tween } from "../motion/tween";
import { applyItemDetails, bindRequestButton, ITEM_DETAILS, ITEM_DETAILS_TABLES, ITEM_DETAILS_VIEW, itemDetails, itemDetailsIcons, itemDetailsTap, itemDetailsTexts, type ItemDetails } from "./item-details";
import { itemFindScreen } from "./item-find-screen";
import type { Nav } from "./nav";
import { rosterLook } from "./roster-bindings";
import { vipStoreItem } from "./saved-squads";
import { unitDetailsScreen } from "./unit-details";
import { sceneImages, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

/** what the popup needs of the screen it shows over */
export interface ItemDetailsHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  /** the hits of a tree of the scene */
  hitsIn(index: number, x: number, y: number): UiNode[];
}

/** the time into an emote's clip, showing its frame as it moves */
const EMOTE_TIME: Channel<{ t: number; show(t: number): void }> = {
  size: 1,
  get: (s, out) => void (out[0] = s.t),
  set: (s, v) => {
    s.t = v[0]!;
    s.show(s.t);
  },
};

export class ItemDetailsPopup {
  private details: { tree: UiTree; data: ItemDetails } | null = null;
  /** an emote item's emote playing over its icon (on real time, on a loop) */
  private emote: Tween | null = null;
  /** the item request's OK dialog (a refused request) */
  private dialog: ConfirmDialog | null = null;
  /** the item asked for last (a later ask replaces an earlier one still loading) */
  private asked = 0n;

  constructor(
    private readonly nav: Nav,
    private readonly host: ItemDetailsHost,
  ) {}

  get open(): boolean {
    return this.details !== null;
  }

  /** the open popup's texts (tests), null when closed */
  texts(): ReturnType<typeof itemDetailsTexts> | null {
    return this.details ? itemDetailsTexts(this.details.tree) : null;
  }

  /**
   * Opens the details of `itemId` over the screen (in place of details already open); nothing for an item gamedata does
   * not know. `vip`: the item was a VIP-only reward of the list it was tapped in (the popup marks it).
   */
  async show(itemId: bigint, { vip = false }: { vip?: boolean } = {}): Promise<void> {
    this.asked = itemId;
    const session = this.nav.session;
    const [gd, player, tree] = await Promise.all([session.gamedata(...ITEM_DETAILS_TABLES), session.player(), session.assets.prefab(ITEM_DETAILS_VIEW)]);
    const row = gd.byId("inventoryItem").get(Number(itemId));
    // a club item: the club's count (its item inventory, read as the popup opens)
    const clubCount =
      row?.isClubInventoryExclusive && player.clubId
        ? ((await read(session, "get_club_item_inventory", create(GetClubItemInventoryRequestSchema, {}), GetClubItemInventoryResponseSchema, NO_SCRIM).catch(() => null))?.clubItemInventory ?? [])
            .filter((i) => i.id === itemId)
            .reduce((n, i) => n + i.count, 0n)
        : 0n;
    const data = itemDetails(gd, player, Number(itemId), session.loc, { clubCount, vip });
    if (!data || this.asked !== itemId) return;
    applyItemDetails(tree, data, await locateIcons(session.assets, itemDetailsIcons(data)), session.loc, rosterLook(gd));
    const images = await sceneImages(session.assets, [tree]);
    const scene = this.host.scene;
    if (!scene || this.asked !== itemId) {
      for (const img of images.values()) img.close();
      return;
    }
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    this.close();
    this.asked = itemId;
    scene.trees.push(tree);
    this.details = { tree, data };
    this.host.invalidate();
    if (data.emote) void this.playEmote(tree, data.emote).catch((e: unknown) => console.warn(`item details emote ${data.emote}:`, e));
  }

  /** An emote item's emote over its icon: its frames at the clip's rate, on real time, starting over at its end. */
  private async playEmote(tree: UiTree, prefab: string): Promise<void> {
    const clip = await loadEmoteClip(this.nav.session.assets, prefab);
    const raw = tree.root.find(ITEM_DETAILS.icon).component("RawImage");
    if (this.details?.tree !== tree || !raw || !clip.frames.length || clip.duration <= 0) return;
    const state = {
      t: 0,
      show: (t: number) => {
        const f = clip.frames[emoteFrame(clip, t)]!;
        if (raw.texture?.pathId === f.pathId && raw.texture.bundle === f.bundle) return;
        raw.texture = { bundle: f.bundle, pathId: f.pathId };
        this.host.invalidate();
      },
    };
    state.show(0);
    this.emote = motion.add(tween(state, EMOTE_TIME, [clip.duration], clip.duration).setEase(Ease.Linear).setLoops(-1), "unscaled");
  }

  close(): void {
    this.asked = 0n;
    this.emote?.kill();
    this.emote = null;
    if (!this.details) return;
    const scene = this.host.scene;
    const i = scene ? scene.trees.lastIndexOf(this.details.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    this.details = null;
    this.host.invalidate();
  }

  /** REQUEST: the club's requests while the next one is not due, else the request (the details stay, REQUEST then
   *  greyed with its timer) */
  private request(itemId: number): void {
    const session = this.nav.session;
    const dialog = (this.dialog ??= new ConfirmDialog(session.assets, session.loc, this.host));
    void pressRequest(
      {
        owner: session,
        loc: session.loc,
        player: () => session.player(),
        now: serverNow,
        ask: (text, button, then) => void dialog.ask({ text, button }, then),
        alert: (text) => void dialog.alert(text),
        openClubs: () => this.nav.push((n) => clubListScreen(n)),
        openRequests: () => void import("./club-requests").then(({ clubRequestsScreen }) => this.nav.push((n) => clubRequestsScreen(n))),
        changed: async (p) => {
          await session.applyPlayer({ whole: p });
          this.requestSent(p);
        },
      },
      itemId,
    ).catch((e: unknown) => this.nav.log(e));
  }

  /** after a request the details stay: REQUEST shows the player's new due time */
  private requestSent(player: Player): void {
    const d = this.details;
    if (!d) return;
    d.data = { ...d.data, request: { ...d.data.request, wait: Math.max(0, Number(player.nextClubItemRequestTimestamp) - serverNow()) } };
    bindRequestButton(d.tree.root, d.data.request, this.nav.session.loc);
    this.host.invalidate();
  }

  /** the store at the VIP offer (the VIP perks' preview store item) */
  private async openVipOffer(): Promise<void> {
    const [gd, { storeScreen }] = await Promise.all([this.nav.session.gamedata("vipPerks"), import("./store")]);
    const item = vipStoreItem(gd);
    this.nav.push((n) => storeScreen(n, { item }));
  }

  /** a tap: true when the popup (or its dialog) was open (it takes every tap then) */
  tap(x: number, y: number): boolean {
    if (this.dialog?.tap(x, y)) return true;
    const scene = this.host.scene;
    if (!this.details || !scene) return false;
    const { tree, data } = this.details;
    const what = itemDetailsTap(tree, this.host.hitsIn(scene.trees.indexOf(tree), x, y), data);
    if (what === "close") this.close();
    else if (what === "find") this.nav.push((n) => itemFindScreen(n, data.itemId));
    else if (what === "go") followDeepLink(this.nav, data.go.link);
    else if (what === "joinClub") this.nav.push((n) => clubListScreen(n));
    else if (what === "request") this.request(data.itemId);
    else if (what === "vip") void this.openVipOffer();
    else if (what && typeof what === "object") this.nav.push((n) => unitDetailsScreen(n, [what.unit], 0));
    return true;
  }
}
