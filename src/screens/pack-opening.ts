// After a purchase (or a chest): the pack opening as the original plays it, on the view's 3D stage (view-stage-mount.ts):
// the sorcerer's hands and the cards in its world space, filmed by its camera. First the units the purchase upgraded
// (their list), then its Sorcery Surge progress (lines fading in one after another), then its items dealt as cards a
// group at a time along an arc, each revealed by a tap (its reveal sequence turns it over, the hands react), CONTINUE
// dealing the next group (the cards shuffled: pack-deal.ts), SKIP ALL or the last CONTINUE showing the summary (one item
// per granted item with its count, in the server's order, revealing one after another; an item with a next goal, such as
// a character's shards toward its next star, shows the player's count of it toward that goal), and CONTINUE there leaving: back to where the purchase was made (after the level-up
// popup when it levelled the player up). OPEN AGAIN with the bought item's buy button (its price asks for a second tap
// like in the store; its cooldown shows on it) buys the same item again and shows that pack. The order and the taps
// are the flow's (pack-flow.ts); the cards' parts are pack-cards.ts's.
import { costCheck } from "./cost-check";
import * as THREE from "three";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { HyperdriveProgressionInfo, Player, PlayerLevelUp, Unit } from "../gen/serverproto_pb";
import { levelUpScreen } from "./level-up";
import { passportLevelUpScreen } from "./passport-level-up";
import { imageKey, refNode, setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { centreOf } from "./hud-flyup";
import { FlyupPool, layoutMaps } from "./particle-flyup";
import { listItemOf, locateIcons, showTexture } from "./bind";
import type { Nav, ScreenFactory } from "./nav";
import { within } from "../ui/hit";
import { bindHyperdriveLines, bindPackPages, bindPackSummary, PACK, PACK_VIEW, packScrolls, WIDGET, type GrantedView } from "./store-bindings";
import type { VerticalScroll } from "../ui/scroll";
import { COOLDOWN_ALERT, itemView, pressOf, soldOut, type ItemView } from "./store-data";
import { buyItem, type Purchase } from "./store-purchase";
import { storeState } from "./store-state";
import { confirmWaitMs } from "./store-bindings";
import { fetchMissingImages } from "./view-parts";
import type { ViewSequences } from "./view-sequencer";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { hyperdriveLines } from "./store-details";
import { bindCard, rosterCards, rosterLook, type RosterCard } from "./roster-bindings";
import { PackFlow, type PackFlowPorts, type Playing } from "./pack-flow";
import { arcPivot, CARD_MAX_KEY, CARDS_ROOT, cardNumber, PackCard, type CardFace } from "./pack-cards";
import { shardTarget } from "./pack-shards";
import { packCards, type Conversion } from "./pack-deal";
import { itemConversionPopup } from "./item-conversion";
import { anyUnitCanUseGear } from "../badges/apply";
import { fraction } from "../ui/number-format";
import { PackHudItem, packFlyupCount, packHudNodes, packHudTimes } from "./pack-hud";
import { MountedStage } from "./view-stage-mount";
import { motionNow } from "../motion/clock";
import { rafTicker, type Ticker } from "./unit-details";
import { emotePrefabOf, loadEmoteClip, type EmoteClip } from "./battle-emotes";
import { refuse } from "./refusal";
import { LIGHT_SCRIM_AT_ONCE } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the pack opening shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcanePack?: { granted: string[]; again: boolean; cards: number; summary: boolean };
  }
}

export interface PackOpening {
  granted: { itemId: bigint; count: bigint }[];
  /** the purchase levelled the player up: CONTINUE shows the level-up popup first */
  levelUp?: { up: PlayerLevelUp; from: number };
  /** the store item bought (OPEN AGAIN buys it again while the store still sells it) */
  again: bigint;
  /** the units the purchase upgraded (their list shows first) */
  unitsUpgraded?: Unit[];
  /** the Sorcery Surge progress it granted */
  progression?: HyperdriveProgressionInfo;
  /** 0 the player taps each card, 1 the cards reveal by themselves, 2 straight to the summary */
  initialState?: number;
  /** what the grant converted (a granted item equal to a conversion's result is dealt as what was converted) */
  conversions?: Conversion[];
}

/** The pack opening of a purchase of store item `again`. */
export function packOf(got: Purchase, again: bigint): PackOpening {
  const delta = got.response.inventoryDelta;
  const up = delta?.playerLevelUp;
  return {
    granted: got.granted,
    again,
    ...(delta?.itemConversions.length ? { conversions: delta.itemConversions.map((c) => ({ from: { itemId: c.from?.id ?? 0n, count: c.from?.count ?? 0n }, to: { itemId: c.to?.id ?? 0n, count: c.to?.count ?? 0n } })) } : {}),
    ...(up ? { levelUp: { up, from: got.levelBefore } } : {}),
    ...(delta?.units.length ? { unitsUpgraded: delta.units } : {}),
    ...(got.response.progressionInfo ? { progression: got.response.progressionInfo } : {}),
  };
}

interface PackScene extends Scene {
  view: UiTree;
  gd: Gamedata;
  player: Player;
  icons: Map<string, ImageRef>;
  again: ItemView | null;
  units: RosterCard[];
  lines: string[];
}

export interface PackOptions {
  load?: (session: Session, pack: PackOpening) => Promise<PackScene>;
  now?: () => number;
  ticker?: Ticker;
  /** no 3D stage (tests without WebGL): the flow runs on the 2D view alone */
  noStage?: boolean;
  /** the draws that shuffle the cards (uniform in [0, 1)) */
  random?: () => number;
}

const rowOf = (gd: Gamedata, id: bigint) => gd.byId("inventoryItem").get(Number(id));
/** how many of an item the player holds */
const heldOf = (player: Player, id: bigint) => player.itemInventory.filter((x) => x.id === id).reduce((n, x) => n + x.count, 0n);
const iconOf = (gd: Gamedata, id: bigint) => String(rowOf(gd, id)?.icon ?? "");

/** The bought item as the store now sells it (null: no longer sold, or used up). */
async function againItem(session: Session, gd: Gamedata, player: Player, id: bigint, now: number): Promise<ItemView | null> {
  const store = await storeState(session).get(LIGHT_SCRIM_AT_ONCE);
  const item = store.tabs.flatMap((t) => t.items).find((i) => i.id === id);
  if (!item || soldOut(item)) return null;
  const held = (x: bigint) => player.itemInventory.filter((i) => i.id === x).reduce((n, i) => n + i.count, 0n);
  return itemView(item, gd, session.loc, held, now);
}

/** the view's fields */
const FIELD = {
  itemsDelay: "_serializedFields.AllItemsSequencerDelay",
  maxCards: "_serializedFields.MaxCards",
  maxRotation: "_serializedFields.MaxCardRotation",
  helpingHand: "_serializedFields.HelpingHandDelayS",
  arc: "_serializedFields.CardArcOriginOffset",
  card: "_serializedFields.Card",
  hands: "_serializedFields.SorcererHands",
  handsIntro: "_serializedFields.HandsIntroSequencer",
  nextGroup: "_serializedFields.NextCardGroupSequencer",
  allItems: "_serializedFields.ShowAllItemsSequencer",
  exit: "_serializedFields.ExitSequencer",
} as const;

const numberField = (view: UiTree, field: string): number => view.root.components.find((c) => c.numberRefs?.[field] !== undefined)?.numberRefs?.[field] ?? 0;
const nodeField = (view: UiTree, field: string): UiNode | undefined => refNode(view.root, view.root, field);

/** The list's items reveal one after another: item i's reveal sequence starts i × the view's delay after showing. */
export function revealList(seqs: ViewSequences, view: UiTree, content: string): void {
  const delay = numberField(view, FIELD.itemsDelay);
  view.root.find(content).children.forEach((item, i) => {
    const holder = seqs.sequencers(REVEAL, item)[0];
    if (holder) seqs.play(holder, {}, undefined, { delay: delay * i, scope: item });
  });
}

/** The summary's items reveal one after another (revealList of the summary). */
export function revealSummary(seqs: ViewSequences, view: UiTree): void {
  revealList(seqs, view, PACK.content);
}

/** a summary item's reveal sequencer */
const REVEAL = "RevealSequencer";

async function loadForSession(session: Session, pack: PackOpening): Promise<PackScene> {
  const [gd, player, view] = await Promise.all([session.gamedata("inventoryItem", "unit", "constants"), session.player(), session.assets.prefab(PACK_VIEW)]);
  const again = await againItem(session, gd, player, pack.again, serverNow()).catch(() => null);
  const units = rosterCards(pack.unitsUpgraded ?? [], gd, "given");
  const icons = await locateIcons(session.assets, [...[...pack.granted, ...(pack.conversions ?? []).map((c) => c.from)].map((g) => iconOf(gd, g.itemId)), ...(again ? [again.priceIcon] : []), ...units.flatMap((u) => [u.portrait, ...(u.stone ? [u.stone] : [])])]);
  const lines = hyperdriveLines(pack.progression, session.loc, "REWARD_HYPERDRIVE") ?? [];
  return { trees: [view], view, images: await sceneImages(session.assets, [view]), gd, player, icons, again, units, lines };
}

export function packOpeningScreen(nav: Nav, pack: PackOpening, options: PackOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<PackScene>("pack-opening", "pack opening", true);
  let confirming = false;
  let timer = 0;
  let disposed = false;
  /** a purchase is out: taps wait for it (the original's scrim) */
  let buying = false;
  let flow: PackFlow | null = null;
  let mount: MountedStage | null = null;
  const cards: PackCard[] = [];

  /** the cards, in deal order */
  const dealt = packCards(pack.granted, pack.conversions ?? [], options.random ?? Math.random);
  /** the summary's items: each granted item, its count toward the next goal it has (none for a first-time loot item),
   *  and whether it is gear a unit of the player's can use */
  const granted = (scene: PackScene): GrantedView[] => {
    return pack.granted.map((g) => {
      const goal = shardTarget(scene.gd, scene.player, Number(g.itemId), String(rowOf(scene.gd, g.itemId)?.type ?? ""))?.goal ?? 0;
      return { icon: iconOf(scene.gd, g.itemId), count: g.count, goal: goal > 0 ? fraction(heldOf(scene.player, g.itemId), goal) : null, gear: anyUnitCanUseGear(g.itemId) };
    });
  };

  /** the summary and OPEN AGAIN as bound now */
  const bindSummary = async (scene: PackScene) => {
    bindPackSummary(scene.view, granted(scene), scene.again ? { item: scene.again, state: { confirming, now: now() } } : null, scene.icons, session.loc);
    await fetchMissingImages(session.assets, scene, [scene.view]);
  };

  const expose = (scene: PackScene) => {
    if (exposeForTests()) window.__arcanePack = { granted: granted(scene).map((g) => `${g.icon} ${g.count}`), again: scene.again !== null, cards: cards.filter((c) => c.shown).length, summary: flow?.ui.summary ?? false };
  };

  const faceOf = (scene: PackScene, item: number): CardFace => {
    const g = dealt[item]!;
    const row = rowOf(scene.gd, g.itemId);
    const name = session.loc.t(String(row?.nameKey ?? row?.name ?? ""));
    const emote = emotePrefabOf(row);
    return { kind: SHARD_TYPES.has(String(row?.type ?? "")) ? "shards" : "item", name, icon: scene.icons.get(iconOf(scene.gd, g.itemId)), count: g.count, ...(emote ? { emote } : {}) };
  };

  /** each emote's clip and frames, loaded once */
  const emoteClips = new Map<string, Promise<EmoteClip | null>>();
  const emoteClip = (scene: PackScene, prefab: string): Promise<EmoteClip | null> => {
    let clip = emoteClips.get(prefab);
    if (!clip) {
      clip = (async () => {
        const c = await loadEmoteClip(session.assets, prefab);
        await Promise.all(c.frames.map(async (f) => {
          if (!scene.images.has(imageKey(f))) scene.images.set(imageKey(f), await session.assets.image(f.bundle, f.pathId));
        }));
        return c;
      })().catch((e: unknown) => {
        console.warn(`pack card emote ${prefab}:`, e);
        return null;
      });
      emoteClips.set(prefab, clip);
    }
    return clip;
  };

  /** the unit, spell or skin a granted item's shards are for (null: not shards) */
  const targetOf = (scene: PackScene, item: number) => {
    const id = dealt[item]!.itemId;
    return shardTarget(scene.gd, scene.player, Number(id), String(rowOf(scene.gd, id)?.type ?? ""));
  };

  /** the shards of each item the player owned before the pack (the count now less what the pack grants), counted on
   *  as each card reveals */
  const ownedBefore = new Map<bigint, bigint>();

  /** each card's latest deal (a newer deal drops an older emote load) */
  const emoteDeals = new Map<PackCard, number>();

  /** each card's load of its model (a newer deal drops an older load) */
  const modelLoads = new Map<PackCard, number>();

  /** The model a shard card shows stands under its 3D root, placed by the model's own pack card offset. */
  const loadModel = async (card: PackCard, model: string | null) => {
    const m = mount;
    const load = (modelLoads.get(card) ?? 0) + 1;
    modelLoads.set(card, load);
    if (card.model && m) m.removeCopy(card.model);
    card.model = null;
    const path = card.modelPath;
    if (!m || !card.tree || !model || path === null) return;
    try {
      const slash = model.indexOf("/");
      const values = await session.assets.unitStage(model.slice(0, slash), model.slice(slash + 1));
      const tree = await m.addModelCopy(model, path, card.tree, values.packOffset ?? { position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] });
      if (!tree) return;
      if (modelLoads.get(card) !== load || disposed) return m.removeCopy(tree);
      card.model = tree;
    } catch (e) {
      console.warn(`pack card model ${model}:`, e);
    }
  };

  const ports = (scene: PackScene): PackFlowPorts => {
    const v = scene.view;
    const seqs = () => view.sequencesOf(v);
    const offset = new THREE.Vector3(numberField(v, `${FIELD.arc}.x`), numberField(v, `${FIELD.arc}.y`), numberField(v, `${FIELD.arc}.z`));
    // the arc's centre: the view's world camera (the one filming the stage) plus the offset
    let arc: THREE.Vector3 | null = null;
    const pivot = (): THREE.Vector3 => {
      if (arc) return arc;
      const tree = mount?.view;
      const at = mount?.stage.viewCamera ?? -1;
      const root = tree ? tree.find(CARDS_ROOT) : -1;
      if (!tree || at < 0 || root < 0) return offset;
      return (arc = arcPivot(tree, at, root, offset));
    };
    const play = (holder: UiNode | undefined, runtime: Record<string, unknown> = {}, duration?: number, opts = {}): Playing | null => (holder ? seqs().play(holder, runtime, duration, opts) : null);
    return {
      showCard(slot, item, rotation) {
        const card = cards[slot];
        if (!card) return;
        const face = faceOf(scene, item);
        card.bindFace(face);
        card.setFront(false);
        card.setHelpingHand(false);
        card.hideRarity();
        card.deal(pivot(), rotation);
        // a shard card: the frame effect of its count, the model its shards are for
        if (face.kind === "shards") card.showRarity(Number(face.count));
        void loadModel(card, face.kind === "shards" ? (targetOf(scene, item)?.model ?? null) : null);
        void fetchMissingImages(session.assets, scene, [card.canvasTree]);
        // an emote item: its emote plays on the card (once its frames are here), a newer deal of the card wins
        if (face.emote) {
          const dealt = (emoteDeals.get(card) ?? 0) + 1;
          emoteDeals.set(card, dealt);
          void emoteClip(scene, face.emote).then((c) => {
            if (!disposed && emoteDeals.get(card) === dealt) card.playEmote(c);
          });
        } else emoteDeals.set(card, (emoteDeals.get(card) ?? 0) + 1);
      },
      hideCard(slot) {
        const card = cards[slot];
        if (!card) return;
        card.hide();
        void loadModel(card, null);
      },
      playCard(slot, which, hold) {
        const card = cards[slot];
        if (!card) return null;
        const runtime = { card: card.root, cardPos: card.place.clone(), cardRotation: card.turn.clone(), sorcererHands: nodeField(v, FIELD.hands) };
        const holder = which === "intro" ? card.parts.intro : card.parts.reveal;
        const duration = which === "reveal" ? cardNumber(card.root, "_revealDurationS") || undefined : undefined;
        return play(holder, runtime, duration, { scope: card.root, hold });
      },
      playView(which) {
        const field = { handsIntro: FIELD.handsIntro, nextGroup: FIELD.nextGroup, allItems: FIELD.allItems, exit: FIELD.exit }[which];
        return play(nodeField(v, field));
      },
      revealed(slot) {
        const card = cards[slot];
        if (!card) return;
        card.setFront(true);
        const item = flow?.itemOf(slot);
        if (item === null || item === undefined) return;
        const g = dealt[item]!;
        // the player's count before this card, counted on for the next card of the same item
        const before = ownedBefore.get(g.itemId) ?? heldOf(scene.player, g.itemId);
        ownedBefore.set(g.itemId, before + g.count);
        const target = FLIES_TO_HUD.has(String(rowOf(scene.gd, g.itemId)?.type ?? "")) ? null : targetOf(scene, item);
        if (target) card.setOwned({ before: Number(before), granted: Number(g.count), goal: target.goal, max: target.max }, session.loc.t(CARD_MAX_KEY));
        flyFrom(scene, card, item, Number(before));
        card.tally();
      },
      showSummary(skipReveal) {
        void bindSummary(scene).then(() => {
          if (disposed) return;
          if (!skipReveal) revealSummary(seqs(), v);
          expose(scene);
          view.draw();
          // items the grant turned into others: the summary opens the popup saying what they became
          if (pack.conversions?.length) nav.push(itemConversionPopup(pack.conversions));
        });
      },
      showUnitsUpgraded() {
        const proto = listItemOf(v, PACK.unitsList);
        const look = rosterLook(scene.gd);
        v.root.find(PACK.unitsContent).children = scene.units.map((u) => {
          const item = proto.clone();
          setActive(item, true);
          bindCard(item, u, look, scene.icons);
          return item;
        });
        void fetchMissingImages(session.assets, scene, [v]).then(() => {
          if (disposed) return;
          revealList(seqs(), v, PACK.unitsContent);
          view.draw();
        });
      },
      finish() {
        const lv = pack.levelUp;
        // a level up shows its popup in this screen's place; closing it goes back to where the purchase was made
        // passholder tiers a store purchase paid show their popup in this screen's place, after the player level up's
        // (the original titles every passholder popup after a store purchase as granted rewards)
        const tiers: ScreenFactory | undefined = session.pendingPassportLevelUp ? (n) => passportLevelUpScreen(n, { backfill: true }) : undefined;
        if (lv) return nav.replace((n) => levelUpScreen(n, lv.up, lv.from, undefined, tiers));
        return tiers ? nav.replace(tiers) : nav.back();
      },
    };
  };

  /** the view's fly-ups (its particle fly-up and copies of it) */
  let flyups: FlyupPool | null = null;
  /** the view's own counters, and where their icons stand on screen in view (y) */
  let hud: PackHudItem[] = [];
  let hudY = 0;

  /**
   * A revealed card's item flies (as the original's card dispatches it): a currency, an energy, a training material or
   * a battle ticket to the view's own counter for it (else a free one; it slides in and counts from `before`, the
   * count owned before the card), aimed where the counter's icon stands in view; a unit's shards to the card's shard
   * bar.
   */
  const flyFrom = (scene: PackScene, card: PackCard, item: number, before: number) => {
    const g = dealt[item]!;
    const v = scene.view;
    const index = scene.trees.indexOf(card.canvasTree);
    const cardLaid = new Map((view.laid[index] ?? []).map((l) => [l.node, l] as const));
    const icon = card.parts.itemIcon && cardLaid.get(card.parts.itemIcon);
    const pool = flyups;
    if (!icon || !pool) return;
    const source = centreOf(icon);
    const type = String(rowOf(scene.gd, g.itemId)?.type ?? "");
    let target: { x: number; y: number } | null = null;
    if (FLIES_TO_HUD.has(type)) {
      const counter = hud.find((h) => h.itemId === g.itemId) ?? hud.find((h) => !h.playing);
      if (!counter) return;
      showTexture(counter.node.find("Icon"), scene.icons.get(iconOf(scene.gd, g.itemId)));
      counter.fly(g.itemId, before, before + Number(g.count));
      view.draw();
      const at = new Map((view.laid[scene.trees.indexOf(v)] ?? []).map((l) => [l.node, l] as const)).get(counter.node.find("Icon"));
      if (at) target = { x: centreOf(at).x, y: hudY };
    } else if (card.parts.flyTo) {
      const at = cardLaid.get(card.parts.flyTo);
      if (at) target = centreOf(at);
    }
    const f = pool.free();
    if (!target || !f) return;
    const maps = layoutMaps(v.root, view.laid[scene.trees.indexOf(v)] ?? []);
    // its particles show the item's icon (the card's icon or its shard icon)
    f.flyTo(target, source, Math.min(Number(g.count), 0x7fffffff), maps.laid, maps.parents, scene.icons.get(iconOf(scene.gd, g.itemId)));
  };

  /** the stage with the view's world space and the card widgets the deal uses */
  const setupStage = async (scene: PackScene, slots: number) => {
    const cardKey = scene.view.root.components.find((c) => c.prefabRefs?.[FIELD.card])?.prefabRefs?.[FIELD.card];
    const proto = cardKey ? scene.view.prefabs[cardKey] : undefined;
    if (!proto || !cardKey) throw new Error(`${PACK_VIEW}: no card widget`);
    for (let i = 0; i < slots; i++) cards.push(new PackCard(proto.clone(), scene.view));
    if (options.noStage) return;
    let m: MountedStage;
    try {
      m = new MountedStage(session.assets, { bundle: PACK_VIEW, prefab: "PackOpeningView", tree: scene.view, scene: PACK_SCENE });
      mount = m;
      view.underlay(m.canvas);
      view.attachStage(scene.view, m.binding);
      await m.ready;
    } catch (e) {
      // no 3D (no WebGL, or the view's world did not convert): the pack still opens on its 2D view
      console.warn("pack opening stage:", e);
      mount?.dispose();
      mount = null;
      view.attachStage(scene.view, null);
      return;
    }
    // a card the view's code made: a copy of the widget prefab under the cards' root
    const ref = `@${cardKey.slice(cardKey.indexOf(":") + 1)}`;
    await Promise.all(
      cards.map(async (c) => {
        c.tree = await m.addCopy(ref, c.root, CARDS_ROOT);
        if (c.tree) c.tree.active = false;
      }),
    );
  };

  /** the summary's and the upgraded units' lists, measured after each draw */
  let scrolls: VerticalScroll[] = [];

  const start = async (scene: PackScene) => {
    const v = scene.view;
    scrolls = packScrolls(v);
    view.afterDraw = (laid) => {
      const own = laid[scene.trees.indexOf(v)];
      if (own) for (const s of scrolls) s.measure(own);
    };
    const config = {
      maxCards: Math.max(1, numberField(v, FIELD.maxCards)),
      maxCardRotation: numberField(v, FIELD.maxRotation),
      helpingHandDelay: numberField(v, FIELD.helpingHand),
      introDelay: 0,
      initialState: pack.initialState ?? 0,
      items: pack.granted.length,
      unitsUpgraded: scene.units.length,
      hyperdriveLines: scene.lines.length,
    };
    // (a card dealt for a conversion added none of its item)
    for (const g of dealt) ownedBefore.set(g.itemId, (ownedBefore.get(g.itemId) ?? heldOf(scene.player, g.itemId)) - (g.converted ? 0n : g.count));
    const slots = Math.min(config.items, config.maxCards);
    await setupStage(scene, slots);
    if (disposed) return;
    config.introDelay = cards[0] ? cardNumber(cards[0].root, "_introDelayS") : 0;
    bindHyperdriveLines(v, scene.lines);
    flyups = new FlyupPool(v.root.find(FLYUP_HOLDER), v.root.find(FLYUP_PARENT), FLYUP_SYSTEM, packFlyupCount(v));
    setActive(v.root.find(PACK.again), false);
    // the counters: where their icons stand in view (the fly-ups aim there), then out of view until one is flown to
    view.draw();
    const counters = packHudNodes(v);
    const rest = counters[0] && new Map((view.laid[scene.trees.indexOf(v)] ?? []).map((l) => [l.node, l] as const)).get(counters[0].find("Icon"));
    if (rest) hudY = centreOf(rest).y;
    const times = packHudTimes(v);
    hud = counters.map((n) => new PackHudItem(n, times));
    const f = new PackFlow(config, ports(scene));
    flow = f;
    f.start();
    bindPackPages(v, f.ui);
    await fetchMissingImages(session.assets, scene, [v]);
    expose(scene);
    view.draw();
  };

  /** one frame: the flow follows the sequences, the cards follow the stage, the stage draws */
  let last: number | null = null;
  const stopTicker = (options.ticker ?? rafTicker)(() => {
    const scene = view.scene;
    const f = flow;
    if (!scene || !f || disposed) return;
    const t = motionNow();
    const dt = last === null ? 0 : Math.max(0, t - last);
    last = t;
    f.update(dt);
    for (const c of cards) c.advance(dt);
    bindPackPages(scene.view, f.ui);
    cards.forEach((c, i) => c.setHelpingHand(f.ui.helpingHand[i] ?? false));
    const stage = mount?.stage;
    if (stage) {
      stage.resize(view.canvas.width, view.canvas.height);
      stage.update(t);
      for (const c of cards) c.updateScreen(stage);
    }
    scene.trees = [...cards.flatMap((c) => (c.canvasTree.toScreen ? [c.canvasTree] : [])), scene.view];
    view.draw();
  });

  const rebindAgain = async (scene: PackScene) => {
    await bindSummary(scene);
    if (!disposed) view.draw();
  };

  const buyAgain = async (scene: PackScene) => {
    const v = scene.again;
    if (!v) return;
    const cost = v.button.kind === "cost" ? v.button : null;
    const costs = costCheck(nav, view);
    if (cost && !(await costs.check(cost.itemId, cost.count))) return;
    buying = true;
    try {
      const got = await buyItem(session, v.id, cost?.itemId ?? 0n);
      if (got === "busy" || disposed) return;
      nav.replace((n) => packOpeningScreen(n, packOf(got, v.id), options));
    } catch (e) {
      if (disposed) return;
      // a refusal for want of the price shows its shortfall, as the cost check does
      if (cost && (await costs.refused(cost.itemId, cost.count).catch(() => false))) return;
      view.notice(`Could not do that: ${e instanceof Error ? e.message : String(e)}`);
      nav.log(e);
    } finally {
      buying = false;
    }
  };

  view.run(
    () => load(session, pack),
    "the pack",
    (e) => nav.log(e),
    (scene) =>
      void start(scene).catch((e: unknown) => {
        if (disposed) return;
        view.notice(e instanceof Error ? e.message : String(e));
        nav.log(e);
      }),
  );
  /** a drag or the wheel moves the list shown (the summary, else the upgraded units) */
  const scrollBy = (pixels: number) => {
    const f = flow;
    const list = f?.ui.summary ? scrolls[0] : scrolls[1];
    if (list?.byPixels(pixels)) view.draw();
  };
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      const f = flow;
      if (!scene || !f || buying) return;
      const on = view.hits(x, y);
      const root = scene.view.root;
      if (within(root.find(PACK.continue), on)) {
        // the next group: the flying items stop (as the original's CONTINUE stops its fly-ups)
        if (!f.ui.summary) {
          for (const h of hud) h.complete();
          flyups?.stopAll();
        }
        return f.tapContinue();
      }
      if (within(root.find(PACK.fastForward), on)) return f.tapFastForward();
      const slot = cards.findIndex((c) => c.shown && c.canvasTree.toScreen && c.parts.button && within(c.parts.button, on));
      if (slot >= 0) return f.tapCard(slot);
      const v = scene.again;
      if (!f.ui.summary || !root.find(PACK.again).active) return;
      const b = root.find(PACK.againButtons).children.find((c) => c.active && (c.name === WIDGET.cost || c.name === WIDGET.free || c.name === WIDGET.ad) && within(c, on));
      if (!v || !b) return;
      const press = pressOf(v, false, confirming);
      if (press === "ignore") return;
      if (press === "cooldown") return refuse(session.assets, view, session.loc.t(COOLDOWN_ALERT));
      if (press === "confirm") {
        confirming = true;
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          confirming = false;
          if (view.scene) void rebindAgain(view.scene);
        }, confirmWaitMs(b));
        return void rebindAgain(scene);
      }
      confirming = false;
      clearTimeout(timer);
      void buyAgain(scene);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      stopTicker();
      for (const h of hud) h.dispose();
      mount?.dispose();
      view.dispose();
      delete window.__arcanePack;
    },
  };
}

/** the view's fly-up: its holder (the system and its force field); the view keeps packFlyupCount of them */
const FLYUP_PARENT = "Overlay Canvas/Particle Flyup";
const FLYUP_HOLDER = `${FLYUP_PARENT}/HudFlyupParticle`;
const FLYUP_SYSTEM = "UiParticleFlyup";
/** the item types whose cards fly to the view's counters */
const FLIES_TO_HUD = new Set(["CURRENCY", "ENERGY", "UNIT_TRAINING_MATERIAL", "BATTLE_TICKET"]);
/** the item types a card shows as shards (with the model they are for) */
const SHARD_TYPES = new Set(["UNIT_PROMOTION_MATERIAL", "SPELL_MATERIAL", "UNIT_SKIN"]);

/** the scene the pack opening view loads under it */
const PACK_SCENE = "env_pack_opening_view";
