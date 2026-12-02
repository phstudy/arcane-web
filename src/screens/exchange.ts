// The exchange tab of the store: the exchanges (shipments) in their tab strip, the selected one's offers, its refresh and
// BUY ALL. The store shows this page in place of its item lists while its exchange tab is selected (or when opened on
// an exchange: home's EXCHANGE, a tower's, the tournament's, a raid's or the club war's); the store's tab column and
// header stay. A tab selects its exchange (a locked one says what opens it and stays unselected); an offer opens the
// buy popup (the item, how many it gives and the player owns, BUY for its price: buys it once, the card shows it sold),
// a store pack offer its details (buying from them buys the offer), a VIP-only offer leads to the VIP offer, a locked
// one says why. REFRESH asks first (with its price) and then rolls new offers; BUY ALL (VIP) asks with the totals, GO
// VIP leads to the VIP offer. When the exchanges rotate they are asked for again. The header's title names the exchange.
// Every price button runs the store's cost check before its action (REFRESH, its dialog's price, BUY ALL, the buy
// popup's BUY, a pack offer's buy): a price the player cannot pay shows its shortfall instead.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  BuyAllShipmentItemsRequestSchema,
  BuyAllShipmentItemsResponseSchema,
  BuyShipmentItemRequestSchema,
  BuyShipmentItemResponseSchema,
  ClubSupportRequestType,
  RefreshShipmentRequestSchema,
  RefreshShipmentResponseSchema,
  ShipmentsRequestSchema,
  ShipmentsResponseSchema,
  type InventoryItemConversion,
  type Player,
  type Shipment,
  type ShipmentItem,
} from "../gen/serverproto_pb";
import { tappedOutside, within } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import type { ImageRef, UiNode, UiTree } from "../ui/tree";
import { LIGHT_SCRIM, NO_SCRIM, read } from "../server-requests";
import { AlertTextLayer } from "./alert-text";
import { SupportWidget } from "./club-support";
import { locateIcons } from "./bind";
import { ConfirmDialog } from "./confirm-dialog";
import type { CostCheck } from "./cost-check";
import {
  applyBuyBindings,
  applyExchangeBindings,
  BUY,
  BUY_VIEW,
  buyAllTotals,
  buyPopupTexts,
  EXCHANGE,
  EXCHANGE_VIEW,
  exchangeTexts,
  setExchangeTimers,
  showBuyAllConfirm,
} from "./exchange-bindings";
import { EXCHANGE_TABLES, exchangeView, initialShipment, offerTap, ownedText, rotated, shardShopCurrency, sortShipments, tokensMaxed, type ExchangeView } from "./exchange-data";
import { claimOnce } from "./reward-claims";
import { vipStoreItem } from "./saved-squads";
import { StoreDetailsPopup } from "./store-details";
import { itemView } from "./store-data";
import { grouped } from "../ui/number-format";
import { ownedBy } from "./unit-upgrades";
import { sceneImages, type Scene, type ViewCanvas } from "./view-canvas";

/** what the page needs of the store screen it is shown in */
export interface ExchangeHost {
  readonly session: Session;
  /** the store's cost check (cost-check.ts) */
  readonly costs: Pick<CostCheck, "check" | "refused">;
  /** the store's canvas (the page's tree is the scene's first while shown) */
  readonly view: Pick<ViewCanvas<Scene>, "scene" | "invalidate" | "hitsIn" | "notice">;
  /** the header's title: the selected exchange's name */
  title(text: string): void;
  /** opens the store on an item (the VIP offer) */
  openStoreItem(item: bigint): void;
  /** the clubs screen (joining a club for club support) */
  openClubs(): void;
  /** what a purchase's items turned into (the item conversion popup) */
  openConversions(conversions: readonly InventoryItemConversion[]): void;
  now(): number;
  failed(e: unknown): void;
  /** what the page shows changed (the store's end-to-end hook follows) */
  changed(): void;
}

export class ExchangePage {
  tree: UiTree | null = null;
  private shipments: Shipment[] = [];
  private selected = 0;
  private gd: Gamedata | null = null;
  private player: Player | null = null;
  private icons = new Map<string, ImageRef>();
  private shown: ExchangeView | null = null;
  private scroll: VerticalScroll | null = null;
  private buy: { tree: UiTree; offer: ShipmentItem } | null = null;
  private buyAllOpen = false;
  private reloading = false;
  private disposed = false;
  private readonly confirm: ConfirmDialog;
  private readonly alerts: AlertTextLayer;
  private readonly details: StoreDetailsPopup;
  /** the footer's club support button: an answered request refreshes the selected exchange for free */
  private readonly support: SupportWidget;
  private supportLoaded = false;

  constructor(
    private readonly host: ExchangeHost,
    /** the exchange to open on (its definition id); else the first */
    private wanted?: bigint,
  ) {
    const v = host.view;
    const hitsIn = (i: number, x: number, y: number) => v.hitsIn(i, x, y);
    this.confirm = new ConfirmDialog(host.session.assets, host.session.loc, { get scene() { return v.scene; }, invalidate: () => v.invalidate(), hitsIn });
    this.alerts = new AlertTextLayer(host.session.assets, v);
    this.details = new StoreDetailsPopup(host.session, {
      get scene() { return v.scene; },
      invalidate: () => v.invalidate(),
      hitsIn,
      refuse: (text) => void this.alerts.show(text, "negative").catch((e: unknown) => console.warn("refusal alert:", e)),
      buy: (item) => {
        const offer = this.offers().find((o) => o.storeItem?.id === item.id);
        const cost = offer?.cost;
        if (offer) void (async () => (!cost || (await this.host.costs.check(cost.itemId, cost.count))) && (await this.purchase(offer)))().catch((e: unknown) => host.failed(e));
      },
      now: () => host.now(),
    });
    this.support = new SupportWidget(host.session, ClubSupportRequestType.CLUB_SUPPORT_REQUEST_SHIPMENT_REFRESH, () => this.tree?.root.find(EXCHANGE.support) ?? null, {
      invalidate: () => v.invalidate(),
      refuse: (text) => void this.alert(text).catch(() => {}),
      offerClubs: (text, button) => void this.confirm.ask({ text, button }, () => host.openClubs()).then(() => host.changed()),
      claim: async () => {
        const s = this.shipments[this.selected];
        if (s) await this.refresh(s, true);
      },
      log: (e) => host.failed(e),
    });
  }

  /** Loads the page (its view, the exchanges); `show` then puts it in the scene. */
  async load(): Promise<UiTree> {
    const s = this.host.session;
    const [gd, player, tree, res] = await Promise.all([
      s.gamedata(...EXCHANGE_TABLES),
      s.player(),
      this.tree ? Promise.resolve(this.tree) : s.assets.prefab(EXCHANGE_VIEW),
      read(s, "shipments", create(ShipmentsRequestSchema, {}), ShipmentsResponseSchema, NO_SCRIM),
    ]);
    this.gd = gd;
    this.player = player;
    this.tree = tree;
    this.shipments = sortShipments(res.shipments);
    if (this.wanted !== undefined) {
      this.selected = initialShipment(this.shipments, this.wanted);
      this.wanted = undefined;
    }
    this.selected = Math.min(this.selected, Math.max(0, this.shipments.length - 1));
    await this.bind();
    return tree;
  }

  /** the exchange shown (its definition id) */
  get shipmentId(): bigint | undefined {
    return this.shipments[this.selected]?.defId;
  }

  /** The player changed (a purchase, a push): the owned counts and VIP follow. */
  async playerChanged(): Promise<void> {
    if (!this.tree) return;
    this.player = await this.host.session.player();
    await this.bind();
  }

  private offers(): ShipmentItem[] {
    return this.shipments[this.selected]?.items ?? [];
  }

  /** binds the selected exchange (locating the images it newly needs), then draws */
  private async bind(): Promise<void> {
    const { tree, gd, player } = this;
    if (!tree || !gd || !player || !this.shipments.length) return;
    const v = exchangeView(this.shipments, this.selected, player, gd, this.host.session.loc, this.host.now());
    const want = [...v.tabs.map((t) => t.icon), ...v.offers.flatMap((o) => [o.icon, o.packImage, o.costIcon]), v.refresh.icon].filter((n) => n && !this.icons.has(n));
    if (want.length) for (const [k, ref] of await locateIcons(this.host.session.assets, new Set(want))) this.icons.set(k, ref);
    if (this.disposed) return;
    applyExchangeBindings(tree, v, this.host.now(), this.icons, this.host.session.loc);
    showBuyAllConfirm(tree, buyAllTotals(v), this.icons, this.buyAllOpen);
    if (this.supportLoaded) void this.support.bind();
    else {
      this.supportLoaded = true;
      void this.support.load().catch((e: unknown) => this.host.failed(e));
    }
    this.shown = v;
    this.host.title(v.title);
    const scene = this.host.view.scene;
    if (scene) for (const [k, img] of await sceneImages(this.host.session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, img);
    else img.close();
    if (!this.scroll) this.scroll = new VerticalScroll(tree.root.find(EXCHANGE.viewport), tree.root.find(EXCHANGE.content));
    this.host.view.invalidate();
    this.host.changed();
  }

  /** Once a second: the countdowns; a rotated exchange is asked for again. */
  tick(): void {
    const tree = this.tree;
    const s = this.shipments[this.selected];
    if (!tree || !this.shown || !s) return;
    const now = this.host.now();
    if (rotated(s, now) && !this.reloading) {
      this.reloading = true;
      void this.alert(this.host.session.loc.t("SHIPMENT_EXPIRED_TEXT")).catch(() => {});
      void this.load()
        .catch((e: unknown) => this.host.failed(e))
        .finally(() => (this.reloading = false));
      return;
    }
    setExchangeTimers(tree, this.shown, now, this.host.session.loc);
    this.host.view.invalidate();
  }

  scrollBy(pixels: number): boolean {
    if (this.details.scrollBy(pixels)) return true;
    return !!this.scroll?.byPixels(pixels);
  }

  measure(laid: Parameters<StoreDetailsPopup["measure"]>[0]): void {
    if (laid[0]) this.scroll?.measure(laid[0]);
    this.details.measure(laid);
  }

  /** A tap while the page shows: true when the page (or one of its popups) took it. */
  tap(x: number, y: number): boolean {
    const scene = this.host.view.scene;
    const tree = this.tree;
    if (!scene || !tree) return false;
    if (this.confirm.tap(x, y)) return true;
    if (this.details.tap(x, y)) return true;
    if (this.buy) {
      const b = this.buy;
      const on = this.host.view.hitsIn(scene.trees.indexOf(b.tree), x, y);
      const root = b.tree.root;
      if (within(root.find(BUY.buy), on)) void this.buyFromPopup(b).catch((e: unknown) => this.host.failed(e));
      else if (within(root.find(BUY.close), on) || tappedOutside(on, root.find(BUY.scrim), root.find(BUY.window))) this.closeBuy();
      return true;
    }
    const on = this.host.view.hitsIn(scene.trees.indexOf(tree), x, y);
    const root = tree.root;
    const at = (p: string) => within(root.find(p), on);
    if (this.buyAllOpen) {
      if (at(EXCHANGE.confirmBuy)) {
        this.buyAllOpen = false;
        void this.buyAll();
      } else if (at(EXCHANGE.confirmCancel) || tappedOutside(on, root.find(EXCHANGE.confirmScrim), root.find(EXCHANGE.confirmWindow))) {
        this.buyAllOpen = false;
        void this.bind().catch((e: unknown) => this.host.failed(e));
      }
      return true;
    }
    const tab = root.find(EXCHANGE.tabs).children.findIndex((t) => t.active && within(t, on));
    if (tab >= 0) {
      this.select(tab);
      return true;
    }
    if (at(EXCHANGE.refresh)) {
      void this.askRefresh().catch((e: unknown) => this.host.failed(e));
      return true;
    }
    if (root.find(EXCHANGE.footer).active && this.support.tap(on)) return true;
    if (root.find(EXCHANGE.buyAll).active && at(EXCHANGE.buyAll)) {
      if (!this.shown?.buyAll.vip) this.toVip();
      else if (buyAllTotals(this.shown).length) void this.openBuyAll().catch((e: unknown) => this.host.failed(e));
      return true;
    }
    const card = root.find(EXCHANGE.content).children.findIndex((c: UiNode) => within(c, on));
    const offer = this.offers()[card];
    if (offer) {
      this.tapOffer(offer);
      return true;
    }
    return false;
  }

  /** the alert text over the screen (a locked exchange, a refused purchase) */
  private alert(text: string): Promise<void> {
    return this.alerts.show(text).then(() => this.host.changed());
  }

  private select(i: number): void {
    const s = this.shipments[i];
    if (!s || i === this.selected) return;
    if (s.isLocked) {
      void this.alert(this.host.session.loc.t(s.lockedKey)).catch(() => {});
      return;
    }
    this.selected = i;
    this.scroll = null;
    void this.bind().catch((e: unknown) => this.host.failed(e));
  }

  private toVip(): void {
    if (this.gd) this.host.openStoreItem(vipStoreItem(this.gd));
  }

  private tapOffer(offer: ShipmentItem): void {
    const what = offerTap(offer, this.host.session.loc);
    if (what.kind === "locked") void this.alert(what.text).catch(() => {});
    else if (what.kind === "vip") this.toVip();
    else if (what.kind === "buy") void this.openBuy(offer).catch((e: unknown) => this.host.failed(e));
    else if (what.kind === "pack" && this.gd && this.player) {
      const held = ownedBy(this.player);
      const v = itemView(offer.storeItem!, this.gd, this.host.session.loc, (id) => BigInt(held(Number(id))), this.host.now());
      // the pack sells for the offer's price
      const cost = offer.cost;
      const priceIcon = String(this.gd.byId("inventoryItem").get(Number(cost?.itemId ?? 0))?.icon ?? "");
      void this.details
        .show({ ...v, button: { kind: "cost", itemId: cost?.itemId ?? 0n, count: cost?.count ?? 0n }, price: grouped(cost?.count ?? 0n), priceIcon, suppressConfirm: true })
        .catch((e: unknown) => this.host.failed(e));
    }
  }

  private async openBuy(offer: ShipmentItem): Promise<void> {
    const { gd, player } = this;
    const s = this.host.session;
    if (!gd || !player || !offer.item || !offer.cost) return;
    const itemId = Number(offer.item.itemId);
    const costId = Number(offer.cost.itemId);
    const row = gd.byId("inventoryItem").get(itemId);
    const icon = String(row?.icon ?? "");
    const costIcon = String(gd.byId("inventoryItem").get(costId)?.icon ?? "");
    const tree = await s.assets.prefab(BUY_VIEW);
    const icons = await locateIcons(s.assets, [icon, costIcon].filter((n) => !this.icons.has(n)));
    for (const [k, v] of icons) this.icons.set(k, v);
    applyBuyBindings(
      tree,
      {
        name: s.loc.t(String(row?.nameKey ?? "")),
        icon,
        description: s.loc.t(String(row?.descriptionKey ?? "")),
        count: grouped(offer.item.count),
        owned: ownedText(itemId, player, gd, s.loc).text,
        cost: grouped(offer.cost.count),
        costIcon,
        held: grouped(ownedBy(player)(costId)),
      },
      this.icons,
    );
    const images = await sceneImages(s.assets, [tree]);
    const scene = this.host.view.scene;
    if (!scene || this.disposed) {
      for (const img of images.values()) img.close();
      return;
    }
    this.closeBuy();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    else v.close();
    scene.trees.push(tree);
    this.buy = { tree, offer };
    this.host.view.invalidate();
    this.host.changed();
  }

  private closeBuy(): void {
    const scene = this.host.view.scene;
    if (!this.buy) return;
    if (scene) scene.trees = scene.trees.filter((t) => t !== this.buy!.tree);
    this.buy = null;
    this.host.view.invalidate();
    this.host.changed();
  }

  /** the buy popup's BUY: its price checked (the popup stays on a shortfall), then the popup closes and buys */
  private async buyFromPopup(b: { tree: UiTree; offer: ShipmentItem }): Promise<void> {
    const cost = b.offer.cost;
    if (cost && !(await this.host.costs.check(cost.itemId, cost.count))) return;
    if (this.buy === b) this.closeBuy();
    await this.purchase(b.offer);
  }

  /** buys an offer once (its price already checked); the card then shows it sold */
  private async purchase(offer: ShipmentItem): Promise<void> {
    const { gd, player } = this;
    if (!gd || !player) return;
    const cost = offer.cost;
    // the token shop sells no tokens beyond what every star of their unit needs
    if (offer.item && Number(offer.cost?.itemId ?? 0) === shardShopCurrency(gd) && tokensMaxed(Number(offer.item.itemId), player, gd))
      return void this.alert(this.host.session.loc.t("ITEM_OWNED_MAX")).catch(() => {});
    try {
      let converted: readonly InventoryItemConversion[] = [];
      const got = await claimOnce(this.host.session, `shipment ${offer.id}`, LIGHT_SCRIM, async (send) => {
        const res = await send.call("buy_shipment_item", create(BuyShipmentItemRequestSchema, { shipmentItemId: offer.id }), BuyShipmentItemResponseSchema);
        converted = res.inventoryDelta?.itemConversions ?? [];
        return res;
      });
      if (got === "busy" || this.disposed) return;
      offer.purchased = true;
      await this.playerChanged();
      // items the purchase turned into others (a unit's tokens past its last star): the popup says what they became
      if (converted.length) this.host.openConversions(converted);
    } catch (e) {
      if (cost && (await this.host.costs.refused(cost.itemId, cost.count))) return;
      this.host.failed(e);
    }
  }

  /** REFRESH: its price checked, then the dialog asks (its price button checks again, then refreshes) */
  private async askRefresh(): Promise<void> {
    const s = this.shipments[this.selected];
    const v = this.shown;
    if (!s || !v || !this.player) return;
    const cost = s.refreshCost;
    if (cost && !(await this.host.costs.check(cost.itemId, cost.count))) return;
    if (!this.player || this.disposed) return;
    const loc = this.host.session.loc;
    const icon = this.icons.get(v.refresh.icon);
    await this.confirm.ask(
      { text: loc.t("SHIPMENT_REFRESH_CONFIRM_TEXT"), button: loc.t("SHIPMENT_REFRESH_BUTTON"), cost: { count: v.refresh.count, icon, owned: grouped(ownedBy(this.player)(v.refresh.itemId)) } },
      () => void this.refresh(s),
    );
    this.host.changed();
  }

  /** a refresh, paid with its price or (`free`) by the club's answered support request */
  private async refresh(s: Shipment, free = false): Promise<void> {
    const cost = free ? undefined : s.refreshCost;
    if (cost && !(await this.host.costs.check(cost.itemId, cost.count))) return;
    try {
      const res = await claimOnce(this.host.session, `shipment refresh ${s.defId}`, LIGHT_SCRIM, async (send) => {
        const r = await send.call("refresh_shipment", create(RefreshShipmentRequestSchema, { location: s.location, shipmentDefId: s.defId, useFreeClubSupport: free }), RefreshShipmentResponseSchema);
        if (r.refreshedShipment) {
          const i = this.shipments.findIndex((x) => x.defId === s.defId);
          if (i >= 0) this.shipments[i] = r.refreshedShipment;
        }
        return r;
      });
      if (res === "busy" || this.disposed) return;
      this.scroll = null;
      await this.playerChanged();
    } catch (e) {
      if (free) throw e; // the club support button says it
      if (cost && (await this.host.costs.refused(cost.itemId, cost.count))) return;
      this.host.failed(e);
    }
  }

  /** BUY ALL (VIP): the price its button shows (the first cost's total) checked, then the totals ask */
  private async openBuyAll(): Promise<void> {
    const first = this.shown ? buyAllTotals(this.shown)[0] : undefined;
    if (first && !(await this.host.costs.check(first.costId, first.total))) return;
    if (this.disposed) return;
    this.buyAllOpen = true;
    await this.bind();
  }

  private async buyAll(): Promise<void> {
    const s = this.shipments[this.selected];
    const v = this.shown;
    if (!s || !v || !this.player) return;
    const owned = ownedBy(this.player);
    if (buyAllTotals(v).some((t) => BigInt(owned(t.costId)) < t.total)) {
      await this.bind();
      return void this.alert(this.host.session.loc.t("SHIPMENT_BUY_ALL_INSUFFICIENT_FUNDS_TEXT")).catch(() => {});
    }
    try {
      let converted: readonly InventoryItemConversion[] = [];
      const got = await claimOnce(this.host.session, `shipment buy all ${s.defId}`, LIGHT_SCRIM, async (send) => {
        const res = await send.call("buy_all_shipment_items", create(BuyAllShipmentItemsRequestSchema, { shipmentDefId: s.defId }), BuyAllShipmentItemsResponseSchema);
        converted = res.inventoryDelta?.itemConversions ?? [];
        return res;
      });
      if (got === "busy" || this.disposed) return;
      for (const o of s.items) if (!o.isLocked) o.purchased = true;
      await this.playerChanged();
      if (converted.length) this.host.openConversions(converted);
    } catch (e) {
      this.host.failed(e);
    }
  }

  /** what the page shows (tests, the end-to-end hook) */
  texts(): { exchange: ReturnType<typeof exchangeTexts>; buy: ReturnType<typeof buyPopupTexts> | null; dialog: ReturnType<ConfirmDialog["texts"]>; alert: string | null } | null {
    if (!this.tree || !this.shown) return null;
    return { exchange: exchangeTexts(this.tree), buy: this.buy ? buyPopupTexts(this.buy.tree) : null, dialog: this.confirm.texts(), alert: this.alerts.text };
  }

  /** the page leaves the scene (another tab): its popups close */
  hide(): void {
    this.closeBuy();
    this.confirm.close();
    this.details.close();
    this.buyAllOpen = false;
  }

  dispose(): void {
    this.disposed = true;
    this.support.stop();
    this.alerts.dispose();
  }
}
