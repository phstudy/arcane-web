// The stamp card on the store (ui_view_stampsview): a panel under the header, folded to its title bar, that the arrow
// unfolds to show the card: one slot per stamp the card holds (a stamped slot shows its stamp, a plain one the amount
// of the card's reward item it adds, a special one its gift), the reward item counted so far against the card's total
// with its bar, the full card's chest, and the card's timer when it ends on a timer. Its "i" opens the stamps' how-to
// popup (store-stamps-info.ts); the chest's and a special slot's buttons show that reward's details. It shows only
// while the feature does (the served settings), the server holds a card, and the header holds fewer than four items.
//
// After a purchase that put stamps on the card the store plays them when it shows again: the panel unfolds, the new
// stamps land one after the other, a special slot's reward, the reward item reached and a full card's chest each say
// "added" and are added to the player's items (the server already holds them; the purchase's own items did not
// include them), the bar and the count run to the new amount, a full card opens its chest in the pack opening, and the
// panel folds again. A card that ends on a timer is asked for again once the timer has run out.
import type { Session } from "../app";
import type { ServedStamps, StampCard } from "../content/served-stamps";
import { create } from "@bufbuild/protobuf";
import { StoreItemInfoRequestSchema, StoreItemInfoResponseSchema, type BasicStampProgressInfo, type InventoryDelta, type StoreItem, type StoreStampRewardInfo } from "../gen/serverproto_pb";
import { motion } from "../motion/clock";
import { STAMP_PROGRESS_S, STAMP_WAIT_SCALE, stampCardSequence, stampLanding, stampSlotIn } from "../motion/recipes";
import { height, fill } from "../motion/ui";
import { tween, type Sequence, type Tween } from "../motion/tween";
import { LIGHT_SCRIM, NO_SCRIM, read } from "../server-requests";
import { within } from "../ui/hit";
import { abbreviated, fraction } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons, showTexture } from "./bind";
import { grantedItems } from "./reward-claims";
import { cardOf, servedStampsOf, showStamps, stampRange, stampStatus, takeStampReward, tokensReached } from "./stamps-data";
import { serverNow } from "../net/server-clock";

export const STAMPS_VIEW = "ui_view_stampsview";

const F = "_serializedFields.";
const field = (tree: UiTree, name: string): UiNode => refNode(tree.root, tree.root, `${F}${name}`) ?? tree.root.find(`<no field ${name}>`);
/** a part of a slot widget by its serialized field */
const slotPart = (slot: UiNode, name: string): UiNode | undefined => refNode(slot, slot, name);

/** the header holds at most this many items while the panel shows */
const MAX_HUD_ITEMS = 3;

/** what the panel shows (tests, end-to-end hooks) */
export interface StampsTexts {
  open: boolean;
  slots: { stamp: number; special: boolean; count: string }[];
  progress: string;
  fill: number;
  timer: string | null;
  playing: boolean;
  /** the panel's height now, folded and unfolded (the view's own values) */
  height: number;
  heights: { min: number; max: number };
}

/** What the store gives the panel: its canvas (draws, tweens, alerts), the header's index, and what it opens. */
export interface StampsHost {
  invalidate(): void;
  play<T extends Tween>(t: T): T;
  /** the plain alert line ("… added") */
  say(text: string): void;
  /** the delta added to the player's items, flying from the screen's middle to the header */
  add(delta: InventoryDelta | undefined): Promise<void>;
  /** the full card's chest, opened in the pack opening */
  openChest(delta: InventoryDelta): void;
  /** the details of a reward (a store item) */
  details(item: StoreItem): void;
  /** the how-to popup */
  info(): void;
  log(e: unknown): void;
}

export class StampsPanel {
  readonly tree: UiTree;
  private card: StampCard;
  private progress: BasicStampProgressInfo;
  private reward: StoreStampRewardInfo | null;
  private readonly heights: { min: number; max: number };
  private readonly slide: number;
  private slots: UiNode[] = [];
  private sequence: Sequence | null = null;
  private slideTween: Tween | null = null;
  private barTween: Tween | null = null;
  private countFrom = 0;
  private countTo = 0;
  private countFor = 0;
  /** the panel's sequence is done (a timer that runs out asks for the card again only then) */
  private settled = false;
  private hiddenByHud = false;
  private disposed = false;
  private fetching = false;

  private constructor(
    tree: UiTree,
    private readonly session: Session,
    private readonly served: ServedStamps,
    card: StampCard,
    progress: BasicStampProgressInfo,
    reward: StoreStampRewardInfo | null,
    heights: { min: number; max: number },
    slide: number,
    private readonly icons: Map<string, ImageRef>,
    private readonly host: StampsHost,
  ) {
    this.tree = tree;
    this.card = card;
    this.progress = progress;
    this.reward = reward;
    this.heights = heights;
    this.slide = slide;
  }

  /**
   * The panel for the store, or null when it does not show: the feature off, no card on the server. A purchase's stamp
   * reward waiting is taken and played; else the card is the server's now.
   */
  static async load(session: Session, host: StampsHost): Promise<StampsPanel | null> {
    const served = await servedStampsOf(session).catch(() => null);
    if (!served || !showStamps(served)) return null;
    const taken = takeStampReward(session) ?? null;
    const status = taken?.progress ?? (await stampStatus(session, NO_SCRIM).catch(() => null));
    const card = status ? cardOf(served, status) : undefined;
    if (!status || !card) return null;
    const [tree, h, s, gd] = await Promise.all([
      session.assets.prefab(STAMPS_VIEW),
      session.assets.viewValue(STAMPS_VIEW, "StampHeight"),
      session.assets.viewValue(STAMPS_VIEW, "StampSlideDuration"),
      session.gamedata("inventoryItem"),
    ]);
    const heights = h && typeof h === "object" ? { min: Number((h as { min?: number }).min ?? 0), max: Number((h as { max?: number }).max ?? 0) } : { min: 0, max: 0 };
    const items = gd.byId("inventoryItem");
    const iconNames = served.cards.map((c) => String(items.get(c.cumulativeItem)?.icon ?? "")).filter((n) => n.includes("/"));
    const icons = await locateIcons(session.assets, new Set(iconNames));
    const panel = new StampsPanel(tree, session, served, card, status, taken && taken.stampsAwardedCount > 0 ? taken : null, heights, typeof s === "number" ? s : 0, icons, host);
    panel.iconOfCard = (c) => icons.get(String(items.get(c.cumulativeItem)?.icon ?? ""));
    panel.start(false);
    return panel;
  }

  private iconOfCard: (c: StampCard) => ImageRef | undefined = () => undefined;

  /** the panel is unfolded (its arrow points up) */
  get open(): boolean {
    return (this.stampRoot().rect?.sizeDelta.y ?? 0) > this.heights.min + 0.5;
  }

  private stampRoot = (): UiNode => field(this.tree, "StampRoot");

  /** The header's item count: the panel shows only below four. */
  hudItems(count: number): void {
    this.hiddenByHud = count > MAX_HUD_ITEMS;
    setActive(this.tree.root, !this.hiddenByHud);
    this.host.invalidate();
  }

  get shown(): boolean {
    return !this.hiddenByHud && this.tree.root.active;
  }

  /** Binds the card and plays its sequence (`refresh`: a new card after the old one's timer ran out). */
  private start(refresh: boolean): void {
    const reward = this.reward;
    const { from, to, stamped } = stampRange(reward ?? { progress: this.progress, stampsAwardedCount: 0 });
    const isNew = from < stamped;
    const left = Math.max(0, this.card.slots.length - 1 - to);
    this.sequence?.kill();
    this.settled = false;
    const full = !!reward && stamped >= (this.progress.totalSlots || this.card.slots.length);
    const say = (key: string) => () => this.host.say(this.session.loc.t(key));
    const seq = stampCardSequence({
      init: () => {
        this.bindTimer();
        this.bindCumulativeImage();
        this.bindSlots(from, refresh);
        setActive(field(this.tree, "CummulativeTotalRewardCount"), false);
        this.setTally(from, from);
        if (refresh || isNew) this.slideTo(this.heights.max, this.slide);
      },
      slide: this.slide,
      from,
      to,
      stamped,
      left,
      stampAt: (i, duration, delay) => this.stampIt(i, duration, delay),
      slotAlert: reward?.slotReward ? say("STAMPS_SPECIAL_SLOT_REWARD") : null,
      addSlotReward: () => void this.host.add(reward?.slotReward),
      tally: () => this.setTally(stamped, from),
      cumulativeAlert: reward?.cummulativeReward ? say("STAMPS_CUMMULATIVE_REWARD") : null,
      addCumulative: () => void this.host.add(reward?.cummulativeReward),
      chestAlert: full ? say("STAMPS_FINAL_CHEST_REWARD") : null,
      openChest: () => {
        if (full && reward?.setReward) this.host.openChest(reward.setReward);
      },
      fold: () => this.slideTo(this.heights.min, this.slide),
    });
    seq.onCompleted(() => {
      this.settled = true;
      this.reward = null;
      this.host.invalidate();
    });
    this.sequence = this.host.play(motion.add(seq, "scaled"));
  }

  /** the slots: a copy of the slot widget per slot of the card, under the slots row */
  private bindSlots(newFrom: number, refresh: boolean): void {
    const proto = field(this.tree, "Slot");
    const row = field(this.tree, "SlotsRoot");
    const icon = this.iconOfCard(this.card);
    this.slots = this.card.slots.map((s, i) => {
      const slot = proto.clone();
      setActive(slot, true);
      const type = this.progress.stampedSlots[i] ?? 0;
      const progressed = i < newFrom;
      const types = stampTypes(slot);
      const special = slotPart(slot, "_specialSlot");
      const count = slotPart(slot, "_rewardCount");
      const image = slotPart(slot, "_rewardImage");
      if (image) setActive(image, false);
      if (count) setActive(count, false);
      if (type === 0 || progressed) {
        const isSpecial = !progressed && s.reward !== 0n;
        if (special) setActive(special, isSpecial);
        for (const [k, t] of types.entries()) setActive(t, k === type && !isSpecial);
        if (image && icon) showTexture(image, icon);
        if (!progressed && s.tokens !== 0 && count) {
          setText(count, abbreviated(s.tokens, "thousands"));
          setActive(count, true);
        }
        // a new card's slots scale in one after the other; otherwise they stand at once
        slot.scale.x = slot.scale.y = refresh ? 0 : 1;
        if (refresh) this.host.play(motion.add(stampSlotIn(slot, i), "scaled"));
      } else {
        // a slot stamped now: its stamp waits, large and clear, to land
        if (special) setActive(special, false);
        for (const [k, t] of types.entries()) {
          setActive(t, true);
          if (k !== 0) setAlpha(t, 0);
        }
        const stamp = types[type];
        if (stamp) {
          setAlpha(stamp, 0);
          stamp.scale.x = stamp.scale.y = STAMP_WAIT_SCALE;
        }
      }
      return slot;
    });
    row.children = [...row.children.filter((c) => c === proto), ...this.slots];
    this.host.invalidate();
  }

  /** a stamp lands on slot `i`: it shows and shrinks to its size */
  private stampIt(i: number, duration: number, delay: number): void {
    const slot = this.slots[i];
    const type = this.progress.stampedSlots[i] ?? 0;
    const stamp = slot ? stampTypes(slot)[type] : undefined;
    if (!stamp) return;
    this.host.play(motion.add(stampLanding(stamp, duration, delay), "scaled"));
  }

  /** the bar and the count at the slots stamped (`stamped`), running from `before` stamped when they differ */
  private setTally(stamped: number, before: number): void {
    const { reached, total } = tokensReached(this.card, stamped);
    const was = tokensReached(this.card, before).reached;
    const bar = field(this.tree, "ProgressBar");
    const to = total > 0 ? reached / total : 0;
    this.barTween?.kill();
    const isNew = before < stamped;
    if (isNew) this.barTween = this.host.play(motion.add(tween(bar, fill, [Math.min(1, Math.max(0, to))], STAMP_PROGRESS_S), "scaled"));
    else {
      const img = bar.component("Image");
      if (img) img.fillAmount = Math.min(1, Math.max(0, to));
    }
    this.countFrom = was;
    this.countTo = reached;
    this.countFor = was !== reached ? STAMP_PROGRESS_S : 0;
    this.showCount(this.countFor > 0 ? was : reached, total);
    if (this.countFor > 0) {
      const counter = motion.sequence("scaled").appendInterval(this.countFor);
      counter.onUpdate = () => this.showCount(Math.round(this.countFrom + (this.countTo - this.countFrom) * Math.min(1, counter.position / this.countFor)), total);
      counter.onCompleted(() => this.showCount(this.countTo, total));
      this.host.play(counter);
    }
  }

  private showCount(n: number, total: number): void {
    setText(field(this.tree, "CummulativeRewardTally"), fraction(n, total, "thousands"));
    this.host.invalidate();
  }

  private bindCumulativeImage(): void {
    showTexture(field(this.tree, "CummulativeRewardImage"), this.iconOfCard(this.card));
  }

  /** the timer: shown for a card that ends on its timer, counting to the card's end */
  private bindTimer(): void {
    setActive(field(this.tree, "TimerRoot"), this.card.timed);
    this.tick(serverNow());
  }

  /** Each second: the timer counts down; a timed card whose time ran out (and whose sequence is done) is asked for again. */
  tick(now: number): void {
    if (!this.card.timed) return;
    const left = Math.max(0, Number(this.progress.endTime) - now);
    setText(field(this.tree, "TimerLabel"), formatTimeLeft(left, this.session.loc));
    this.host.invalidate();
    if (left <= 0 && this.settled && !this.fetching) void this.refetch();
  }

  /** a new card from the server after the timer ran out: shown with its slots coming in, "STAMP CARD REFRESHED!" said */
  private async refetch(): Promise<void> {
    this.fetching = true;
    try {
      const status = await stampStatus(this.session, NO_SCRIM);
      const card = status ? cardOf(this.served, status) : undefined;
      if (this.disposed) return;
      if (!status || !card) {
        setActive(this.tree.root, false);
        this.host.invalidate();
        return;
      }
      this.progress = status;
      this.card = card;
      this.reward = null;
      setActive(this.tree.root, !this.hiddenByHud);
      this.start(true);
      this.host.say(this.session.loc.t("STAMPS_SLOT_RESTOCK_MESSAGE"));
    } catch (e) {
      this.host.log(e);
    } finally {
      this.fetching = false;
    }
  }

  /** the panel folds or unfolds to `to` over `seconds`, its arrow pointing the way it can go next */
  private slideTo(to: number, seconds: number): void {
    const button = field(this.tree, "StampSlideButtonImage");
    button.scale.y = to > this.heights.min ? -1 : 1;
    this.slideTween?.kill();
    const root = this.stampRoot();
    if (seconds <= 0) {
      if (root.rect) root.rect.sizeDelta.y = to;
      this.host.invalidate();
      return;
    }
    this.slideTween = this.host.play(motion.add(tween(root, height, [to], seconds), "scaled"));
  }

  /** A tap on the panel (`on`: the nodes hit in its tree): true when one of its buttons took it. */
  tap(on: readonly UiNode[]): boolean {
    if (!this.shown) return false;
    const hit = (n: UiNode) => n.active && within(n, on as UiNode[]);
    if (hit(field(this.tree, "StampSlideButton"))) {
      // folded unfolds, unfolded folds (from where it stands)
      const h = this.stampRoot().rect?.sizeDelta.y ?? this.heights.min;
      this.slideTo(this.heights.min + (this.heights.max - h), this.slide);
      return true;
    }
    if (hit(field(this.tree, "StampsInfoButton"))) {
      this.host.info();
      return true;
    }
    if (hit(field(this.tree, "MainRewardInfoButton"))) {
      if (this.card.chest) void this.showReward(this.card.chest);
      return true;
    }
    for (const [i, slot] of this.slots.entries()) {
      const button = slotPart(slot, "_slotButton");
      if (button && hit(button)) {
        const reward = this.card.slots[i]?.reward ?? 0n;
        if (reward) void this.showReward(reward);
        return true;
      }
    }
    return false;
  }

  /** a reward's details: the server's store item for it */
  private async showReward(id: bigint): Promise<void> {
    try {
      const res = await read(this.session, "store_item_info", create(StoreItemInfoRequestSchema, { storeItemId: id }), StoreItemInfoResponseSchema, LIGHT_SCRIM);
      if (res.item && !this.disposed) this.host.details(res.item);
    } catch (e) {
      this.host.log(e);
    }
  }

  texts(): StampsTexts {
    return {
      open: this.open,
      slots: this.slots.map((s, i) => ({
        stamp: this.progress.stampedSlots[i] ?? 0,
        special: !!slotPart(s, "_specialSlot")?.active,
        count: (() => {
          const c = slotPart(s, "_rewardCount");
          return c?.active ? textOf(c) : "";
        })(),
      })),
      progress: textOf(field(this.tree, "CummulativeRewardTally")),
      fill: field(this.tree, "ProgressBar").component("Image")?.fillAmount ?? 0,
      timer: this.card.timed ? textOf(field(this.tree, "TimerLabel")) : null,
      playing: !this.settled,
      height: this.stampRoot().rect?.sizeDelta.y ?? 0,
      heights: this.heights,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.sequence?.kill();
    this.slideTween?.kill();
    this.barTween?.kill();
  }
}

/** a slot widget's stamp looks by stamp type (0: the empty slot, then silver, gold, bronze) */
function stampTypes(slot: UiNode): UiNode[] {
  const out: UiNode[] = [];
  for (let i = 0; ; i++) {
    const n = slotPart(slot, `_stampTypes.${i}`);
    if (!n) return out;
    out.push(n);
  }
}

function setAlpha(n: UiNode, a: number): void {
  const g = n.components.find((c) => c.kind === "RawImage" || c.kind === "Image");
  if (g && "color" in g) g.color = [g.color[0], g.color[1], g.color[2], a];
}

/** The granted items of a delta, for the pack opening of a full card's chest. */
export const chestPack = (delta: InventoryDelta) => ({ granted: grantedItems(delta), again: 0n });
