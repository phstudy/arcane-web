// The energy refresh popup (ui_view_energyrefreshview) of one energy, over the screen that opened it: what the energy
// is, when the next of it generates, the purchase of a refill for gems (the price rising with each refill bought
// today, the energy it grants and VIP's extra), the free bonus energy and the bonus generation a video gives, and the
// club support request for the energies the club can send. The original opens it from a tap on an energy in the
// header and from a cost button whose energy the player lacks (a battle's entry cost).
//
// What shows follows the player's energy tracker of the day: refills bought, bonus energy claimed, bonus generation
// claimed and running. PURCHASE buys one refill (energy_refresh), shows the granted energy flying to the header and
// closes; BONUS claims the bonus energy (ad_rewarded_energy) and the video reward popup lists it; BONUS GENERATION
// starts it (generate_bonus_energy) and the video reward popup says it in words. No video plays: the reward comes as
// if one had been watched, as in the patched clients. The VIP line opens the VIP store; the close button, the scrim and
// the maxed button close it.
import { askShortfall } from "./shortfall-dialog";
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Loc } from "../content/loc";
import {
  AdRewardedEnergyRequestSchema,
  AdRewardedEnergyResponseSchema,
  ClubSupportRequestType,
  EnergyRefreshRequestSchema,
  EnergyRefreshResponseSchema,
  GenerateBonusEnergyRequestSchema,
  GenerateBonusEnergyResponseSchema,
  type Player,
} from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import type { LaidOut } from "../ui/layout";
import { tappedOutside, within } from "../ui/hit";
import { abbreviated } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, imageKey, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { AdRewardPopup } from "./ad-reward-popup";
import { locateIcons, setTexture } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { SupportWidget } from "./club-support";
import { shortOf } from "./gem-conversion";
import { isHudTree } from "./home-bindings";
import { centreOf, hudFlyTo } from "./hud-flyup";
import { grantedItems } from "./reward-claims";
import { rewardsOf } from "./reward-items";
import { vipStoreItem } from "./saved-squads";
import { isVip, ownedBy } from "./unit-upgrades";
import type { ConfirmDialog } from "./confirm-dialog";
import type { Nav } from "./nav";
import { refuse } from "./refusal";
import { exposeForTests, sceneImages, type Scene, type ViewCanvas } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the energy refresh popup of the screen shown (null: closed), on pages opened with ?e2e */
    __arcaneEnergyRefresh?: ReturnType<EnergyRefreshPopup["texts"]>;
  }
}

export const ENERGY_REFRESH_VIEW = "ui_view_energyrefreshview";

/** the tables the popup reads */
export const ENERGY_REFRESH_TABLES = ["energyConstants", "inventoryItem", "vipPerks", "lockableFeatures"];

const W = "Overlay Canvas/Window";
const BOTTOM = `${W}/BOTTOM CONTAINER`;
/** the view's parts (paths of its serialized fields in the v29 prefab) */
export const ENERGY_REFRESH = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  icon: `${W}/TOP CONTAINER/Energy Icon`,
  name: `${W}/TOP CONTAINER/Name`,
  /** the next generation: its box, its text and its timer */
  generate: `${W}/Energy Generate Parent`,
  generateText: `${W}/Energy Generate Parent/Energy Generate Prefix`,
  generateTimer: `${W}/Energy Generate Parent/Energy Generate Timer`,
  ads: `${W}/Ad CONTAINER`,
  bonus: `${W}/Ad CONTAINER/Bonus Button`,
  bonusGenerate: `${W}/Ad CONTAINER/Bonus Generate Button`,
  vip: `${W}/VIP CONTAINER`,
  vipButton: `${W}/VIP CONTAINER/VIPBonusRefreshButton`,
  vipText: `${W}/VIP CONTAINER/VIPBonusRefreshButton/VIPBonusRefreshText`,
  /** the purchase button and the club support button */
  actions: BOTTOM,
  support: `${BOTTOM}/ClubSupportRequestButtonV2`,
  purchase: `${BOTTOM}/Purchase Button`,
  purchasePrompt: `${BOTTOM}/Purchase Button/Purchase Prompt`,
  cost: `${BOTTOM}/Purchase Button/Cost Text`,
  costIcon: `${BOTTOM}/Purchase Button/Cost Text/Cost Image`,
  /** the day's refills all bought, or the energy at its cap: the reason and a button that closes */
  maxed: `${W}/Maxed Container`,
  maxedRefreshes: `${W}/Maxed Container/Maxed Refreshes Prompt`,
  maxedEnergy: `${W}/Maxed Container/Maxed Energy Prompt`,
  maxedButton: `${W}/Maxed Container/Maxed Button`,
} as const;

/** an energy's constants row (gamedata energyConstants: the row naming the item) */
export function energyConstantsOf(gd: Gamedata, itemId: number): Row | undefined {
  return [...gd.byId("energyConstants").values()].find((r) => Number(r.inventoryItem ?? 0) === itemId);
}

/** Whether an item is an energy (an energy constants row names it): a cost of it the player lacks opens this popup. */
export const isEnergyItem = (gd: Gamedata, itemId: number): boolean => energyConstantsOf(gd, itemId) !== undefined;

/** the level's row of an energy's level constants (the last one past its end) */
function levelRow(ec: Row, level: number): Row {
  const rows = (ec.levelConstants as Row[] | undefined) ?? [];
  return rows[Math.max(0, Math.min(level, rows.length - 1))] ?? {};
}

/** a reward type the gamedata names (an enum name, or its number): none is 0 / INVALID_REWARD_TYPE */
const rewardTypeSet = (v: unknown): boolean => v !== undefined && v !== null && v !== 0 && v !== "0" && v !== "" && v !== "INVALID_REWARD_TYPE";

/** the club support request type an energy's constants name (the gamedata's own enum, in the request types' order) */
export function energySupportRequest(ec: Row): ClubSupportRequestType {
  const t = ec.clubSupportEnergyType;
  if (t === "PVE_ENERGY" || t === 1) return ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY;
  if (t === "GRAND_ENERGY" || t === 2) return ClubSupportRequestType.CLUB_SUPPORT_REQUEST_GRAND_ENERGY;
  return ClubSupportRequestType.CLUB_SUPPORT_REQUEST_INVALID;
}

/** the player's tracker of an energy (a day's refills, videos and bonus generation) */
function trackerOf(player: Player, itemId: number) {
  return player.energyTrackers.find((t) => Number(t.itemId) === itemId);
}

const n = (v: unknown): number => Number(v ?? 0);

/**
 * The next moment the energy generates: the next multiple of its frequency counted from the day's midnight (UTC), by
 * the whole seconds elapsed in the day; a moment exactly on a multiple gives the following one.
 */
export function nextGenerateAt(frequency: number, now: number): number {
  if (!(frequency > 0)) return now;
  const inDay = ((Math.floor(now) % 86400) + 86400) % 86400;
  return now + frequency - (inDay % frequency);
}

/** bonus generation runs (the generations left of it: whole frequencies to its end, rounded up, above 0) */
export function bonusGenerateActive(player: Player, itemId: number, frequency: number, now: number): boolean {
  const end = n(trackerOf(player, itemId)?.bonusGenerateEndTimestamp);
  return end >= now && frequency > 0 && Math.ceil((end - now) / frequency) > 0;
}

/** What the popup shows. */
export interface EnergyRefreshModel {
  itemId: number;
  name: string;
  icon: string;
  costIcon: string;
  /** below the generated cap: the next generation shows */
  generating: boolean;
  /** the next generation's text and when it comes */
  generateText: string;
  nextGenerate: number;
  /** a button shown, and whether it takes the claim (else it is greyed and says why) */
  bonus: { shown: boolean; usable: boolean };
  bonusGenerate: { shown: boolean; usable: boolean };
  /** the purchase: a refill to buy, the energy at its cap, or the day's refills all bought (`any`: some were bought) */
  purchase: { kind: "buy"; prompt: string; cost: number; costItem: number } | { kind: "energyMaxed" } | { kind: "refreshesMaxed"; any: boolean };
  /** VIP's extra energy per refill and its line (null: none for this energy, or VIP locked) */
  vip: { text: string } | null;
  /** the club support request type of the energy (INVALID: no club support button) */
  support: ClubSupportRequestType;
}

/** The popup's state for the player's energy `itemId` now; null when the item is no energy. */
export function energyRefreshModel(gd: Gamedata, loc: Pick<Loc, "t">, player: Player, itemId: number, now: number): EnergyRefreshModel | null {
  const ec = energyConstantsOf(gd, itemId);
  if (!ec) return null;
  const item = gd.byId("inventoryItem").get(itemId) ?? {};
  const count = player.itemInventory.filter((i) => Number(i.id) === itemId).reduce((a, i) => a + Number(i.count), 0);
  const level = levelRow(ec, Number(player.level));
  const tracker = trackerOf(player, itemId);
  const bought = n(tracker?.dailyRefreshesPurchased);
  const videos = n(tracker?.dailyAdRewardCount);
  const open = (f: string) => featureUnlocked(player, featureId(f));
  const frequency = n(ec.generatedFrequencySeconds);
  const generated = n(ec.generatedAmount);
  const bonusAmount = n(ec.bonusGeneratedAmount);
  const bonusRunning = bonusGenerateActive(player, itemId, frequency, now);
  const adCap = n(ec.adRewardedCap);
  const bonusShown = open("AD_REWARDED_ENERGY") && adCap >= 1 && rewardTypeSet(ec.bonusRevsdkItem);
  const generateShown = !bonusRunning && open("BONUS_GENERATE_ENERGY") && rewardTypeSet(ec.bonusGenerationRevsdkItem) && bonusAmount > generated && n(ec.timesToApplyGeneratedBonus) !== 0;
  const costs = ((ec.refreshCostAmount as unknown[] | undefined) ?? []).map(Number);
  const grant = n(level.refreshGrantAmount);
  const globalCap = n(ec.globalCap);
  const costItem = n(ec.refreshCostItemId);
  let purchase: EnergyRefreshModel["purchase"];
  if (bought < costs.length) {
    purchase =
      count >= globalCap || count + grant >= globalCap
        ? { kind: "energyMaxed" }
        : { kind: "buy", prompt: loc.t("ENERGY_PURCHASE_PROMPT", grant), cost: costs[bought] ?? 0, costItem };
  } else purchase = { kind: "refreshesMaxed", any: bought > 0 };
  const perk = ((gd.table("vipPerks")[0]?.energyPerks as Row[] | undefined) ?? []).find((p) => n(p.energyItem) === itemId);
  const vipBonus = n(perk?.perRefreshBonus);
  const vipShown = vipBonus !== 0 && open("VIP");
  return {
    itemId,
    name: loc.t(String(item.nameKey ?? "")),
    icon: String(item.icon ?? ""),
    costIcon: String(gd.byId("inventoryItem").get(costItem)?.icon ?? ""),
    generating: count < n(level.generatedCap),
    generateText: bonusRunning ? loc.t("ENERGY_PURCHASE_NEXT_GENERATE_TIME_BONUS", generated, bonusAmount - generated) : loc.t("ENERGY_PURCHASE_NEXT_GENERATE_TIME", generated),
    nextGenerate: nextGenerateAt(frequency, now),
    bonus: { shown: bonusShown, usable: videos < adCap },
    bonusGenerate: { shown: generateShown, usable: n(tracker?.dailyBonusGenerateClaims) < n(ec.maxDailyBonusGenerateCap) },
    purchase,
    vip: vipShown ? { text: loc.t(isVip(player, now) ? "ENERGY_PURCHASED_VIP_PROMPT" : "ENERGY_PURCHASE_VIP_PROMPT", vipBonus) } : null,
    support: energySupportRequest(ec),
  };
}

export const energyRefreshIcons = (m: EnergyRefreshModel): string[] => [m.icon, m.costIcon].filter(Boolean);

/** Binds the popup to its state. */
export function bindEnergyRefresh(tree: UiTree, m: EnergyRefreshModel, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>, now: number): void {
  const at = (p: string) => tree.root.find(p);
  setText(at(ENERGY_REFRESH.name), m.name);
  setTexture(at(ENERGY_REFRESH.icon), icons.get(m.icon));
  setTexture(at(ENERGY_REFRESH.costIcon), icons.get(m.costIcon));
  setActive(at(ENERGY_REFRESH.generate), m.generating);
  setText(at(ENERGY_REFRESH.generateText), m.generateText);
  bindGenerateTimer(tree, m, loc, now);
  setActive(at(ENERGY_REFRESH.bonus), m.bonus.shown);
  setInteractable(at(ENERGY_REFRESH.bonus), m.bonus.usable);
  setActive(at(ENERGY_REFRESH.bonusGenerate), m.bonusGenerate.shown);
  setInteractable(at(ENERGY_REFRESH.bonusGenerate), m.bonusGenerate.usable);
  setActive(at(ENERGY_REFRESH.ads), m.bonus.shown || m.bonusGenerate.shown);
  const p = m.purchase;
  setActive(at(ENERGY_REFRESH.actions), p.kind === "buy");
  setActive(at(ENERGY_REFRESH.purchasePrompt), p.kind === "buy");
  setActive(at(ENERGY_REFRESH.maxed), p.kind !== "buy");
  setActive(at(ENERGY_REFRESH.maxedEnergy), p.kind === "energyMaxed");
  setActive(at(ENERGY_REFRESH.maxedRefreshes), p.kind === "refreshesMaxed" && p.any);
  if (p.kind === "buy") {
    setText(at(ENERGY_REFRESH.purchasePrompt), p.prompt);
    setText(at(ENERGY_REFRESH.cost), abbreviated(BigInt(p.cost)));
  }
  setActive(at(ENERGY_REFRESH.support), m.support !== ClubSupportRequestType.CLUB_SUPPORT_REQUEST_INVALID);
  setActive(at(ENERGY_REFRESH.vip), !!m.vip);
  setActive(at(ENERGY_REFRESH.vipButton), !!m.vip);
  if (m.vip) setText(at(ENERGY_REFRESH.vipText), m.vip.text);
}

/** the time to the next generation (its label, as the original's timer label counts it down) */
export function bindGenerateTimer(tree: UiTree, m: Pick<EnergyRefreshModel, "nextGenerate">, loc: Pick<Loc, "t">, now: number): void {
  setText(tree.root.find(ENERGY_REFRESH.generateTimer), formatTimeLeft(Math.max(0, m.nextGenerate - now), loc));
}

/** What the popup shows, read back (tests and the end-to-end hook). */
export function energyRefreshTexts(tree: UiTree) {
  const at = (p: string) => tree.root.find(p);
  const shown = (p: string) => at(p).active;
  return {
    name: textOf(at(ENERGY_REFRESH.name)),
    generate: shown(ENERGY_REFRESH.generate) ? `${textOf(at(ENERGY_REFRESH.generateText))} ${textOf(at(ENERGY_REFRESH.generateTimer))}` : null,
    bonus: shown(ENERGY_REFRESH.bonus) ? (isInteractable(at(ENERGY_REFRESH.bonus)) ? "on" : "off") : null,
    bonusGenerate: shown(ENERGY_REFRESH.bonusGenerate) ? (isInteractable(at(ENERGY_REFRESH.bonusGenerate)) ? "on" : "off") : null,
    purchase: shown(ENERGY_REFRESH.actions) ? `${textOf(at(ENERGY_REFRESH.purchasePrompt))} ${textOf(at(ENERGY_REFRESH.cost))}` : null,
    maxed: shown(ENERGY_REFRESH.maxed) ? (shown(ENERGY_REFRESH.maxedEnergy) ? "energy" : "refreshes") : null,
    support: shown(ENERGY_REFRESH.actions) && shown(ENERGY_REFRESH.support),
    vip: shown(ENERGY_REFRESH.vip) ? textOf(at(ENERGY_REFRESH.vipText)) : null,
  };
}

/** What a tap on the popup does. */
export type EnergyRefreshTap = "close" | "purchase" | "bonus" | "bonusGenerate" | "vip" | "support" | null;

export function energyRefreshTap(tree: UiTree, on: readonly UiNode[]): EnergyRefreshTap {
  const at = (p: string) => tree.root.find(p);
  const hit = (p: string) => at(p).active && within(at(p), on as UiNode[]);
  if (hit(ENERGY_REFRESH.close) || (at(ENERGY_REFRESH.maxed).active && hit(ENERGY_REFRESH.maxedButton))) return "close";
  if (at(ENERGY_REFRESH.actions).active && hit(ENERGY_REFRESH.purchase)) return "purchase";
  if (at(ENERGY_REFRESH.ads).active && hit(ENERGY_REFRESH.bonus)) return "bonus";
  if (at(ENERGY_REFRESH.ads).active && hit(ENERGY_REFRESH.bonusGenerate)) return "bonusGenerate";
  if (at(ENERGY_REFRESH.vip).active && hit(ENERGY_REFRESH.vipButton)) return "vip";
  if (at(ENERGY_REFRESH.actions).active && hit(ENERGY_REFRESH.support)) return "support";
  if (tappedOutside(on, at(ENERGY_REFRESH.scrim), at(ENERGY_REFRESH.window))) return "close";
  return null;
}

/** The bonus generation's words in the video reward popup: the extra per generation and the minutes left of it (the minutes part of the time left, as the original takes it). */
export function bonusGenerateText(loc: Pick<Loc, "t">, ec: Row, end: number, now: number): string {
  const minutes = Math.floor(Math.max(0, end - now) / 60) % 60;
  return loc.t("ENERGY_GENERATE_AD_REWARD_CLAIM", n(ec.bonusGeneratedAmount) - n(ec.generatedAmount), minutes);
}

/** what the popup needs of the screen under it */
export interface EnergyRefreshHost {
  readonly scene: Scene | null | undefined;
  readonly laid: readonly (readonly LaidOut[])[];
  invalidate(): void;
  draw(): void;
  hitsIn(index: number, x: number, y: number): UiNode[];
  /** the alert with the default look (a greyed button's refusal) */
  refuse(text: string): void;
  /**
   * the dialog of a cost the player cannot pay: its text, with GO TO STORE following the item's "get more" link
   * (`getMore`; null: an OK alert)
   */
  short(text: string, getMore: { location: number; param: string } | null): void;
  /** the dialog offering to join a club, then the clubs screen on its button */
  offerClubs(text: string, button: string): void;
  /** the store at a store item (the VIP offer) */
  openStore(item: bigint): void;
  /** a reward of the video reward popup tapped: its item's details */
  details?(reward: { itemId: bigint; vip: boolean }): void;
  log(e: unknown): void;
  /** the popup's state changed (the end-to-end hook) */
  changed?(): void;
}

/** One energy's refresh popup over a screen (one at a time); its video reward popup goes over it. */
export class EnergyRefreshPopup {
  private tree: UiTree | null = null;
  private model: EnergyRefreshModel | null = null;
  private support: SupportWidget | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private opening = 0;
  /** called once when a refill was bought (the opener's "energy refreshed") */
  private refreshed: (() => void) | null = null;
  readonly reward: AdRewardPopup;

  constructor(
    private readonly session: Session,
    private readonly host: EnergyRefreshHost,
    private readonly now: () => number = serverNow,
  ) {
    this.reward = new AdRewardPopup(session, {
      get scene() {
        return host.scene;
      },
      invalidate: () => {
        host.invalidate();
        host.changed?.();
      },
      hitsIn: (i, x, y) => host.hitsIn(i, x, y),
      ...(host.details ? { details: (r: { itemId: bigint; vip: boolean }) => host.details!(r) } : {}),
    });
  }

  get open(): boolean {
    return this.tree !== null;
  }

  /** what the popup and its video reward popup show (null: closed) */
  texts(): (ReturnType<typeof energyRefreshTexts> & { reward: ReturnType<AdRewardPopup["texts"]> }) | null {
    return this.tree ? { ...energyRefreshTexts(this.tree), reward: this.reward.texts() } : null;
  }

  /** Opens the popup of energy `itemId` (`refreshed`: what a bought refill does for the opener, e.g. nothing more). */
  async show(itemId: number, refreshed?: () => void): Promise<void> {
    const opening = ++this.opening;
    const session = this.session;
    const [gd, player, tree] = await Promise.all([session.gamedata(...ENERGY_REFRESH_TABLES), session.player(), session.assets.prefab(ENERGY_REFRESH_VIEW)]);
    const m = energyRefreshModel(gd, session.loc, player, itemId, this.now());
    if (!m) return;
    const icons = await locateIcons(session.assets, energyRefreshIcons(m));
    bindEnergyRefresh(tree, m, session.loc, icons, this.now());
    const images = await sceneImages(session.assets, [tree]);
    for (const ref of icons.values()) if (!images.has(imageKey(ref))) images.set(imageKey(ref), await session.assets.image(ref.bundle, ref.pathId));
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
    this.model = m;
    this.refreshed = refreshed ?? null;
    if (m.support !== ClubSupportRequestType.CLUB_SUPPORT_REQUEST_INVALID) {
      const support = new SupportWidget(session, m.support, () => (this.tree === tree ? tree.root.find(ENERGY_REFRESH.support) : null), {
        invalidate: () => this.changed(),
        refuse: (t) => this.host.refuse(t),
        offerClubs: (t, b) => this.host.offerClubs(t, b),
        log: (e) => this.host.log(e),
      });
      this.support = support;
      void support.load().catch((e: unknown) => this.host.log(e));
    }
    this.timer = setInterval(() => this.tick(), 1000);
    this.changed();
  }

  close(): void {
    const scene = this.host.scene;
    this.reward.close();
    this.support?.stop();
    this.support = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    const was = this.tree !== null;
    this.tree = null;
    this.model = null;
    if (was) this.changed();
  }

  private changed(): void {
    this.host.invalidate();
    this.host.changed?.();
  }

  /** each second: the timer to the next generation (a new one once it passed) */
  private tick(): void {
    const tree = this.tree;
    const m = this.model;
    if (!tree || !m) return;
    const t = this.now();
    if (t >= m.nextGenerate) void this.rebind().catch((e: unknown) => this.host.log(e));
    else {
      bindGenerateTimer(tree, m, this.session.loc, t);
      this.host.invalidate();
    }
  }

  /** binds the popup again on the player as the session holds it now */
  private async rebind(): Promise<void> {
    const tree = this.tree;
    const m = this.model;
    if (!tree || !m) return;
    const [gd, player] = await Promise.all([this.session.gamedata(...ENERGY_REFRESH_TABLES), this.session.player()]);
    const next = energyRefreshModel(gd, this.session.loc, player, m.itemId, this.now());
    if (!next || this.tree !== tree) return;
    const icons = await locateIcons(this.session.assets, energyRefreshIcons(next));
    bindEnergyRefresh(tree, next, this.session.loc, icons, this.now());
    this.model = next;
    void this.support?.bind();
    this.changed();
  }

  /** a tap while open: true when the popup took it (the screen below takes no tap meanwhile) */
  tap(x: number, y: number): boolean {
    if (this.reward.tap(x, y)) return true;
    const tree = this.tree;
    const scene = this.host.scene;
    const m = this.model;
    if (!tree || !scene || !m) return false;
    const on = this.host.hitsIn(scene.trees.lastIndexOf(tree), x, y);
    const did = energyRefreshTap(tree, on);
    const fail = (e: unknown) => this.host.log(e);
    switch (did) {
      case "close":
        this.close();
        break;
      case "purchase":
        void this.purchase(tree, m).catch(fail);
        break;
      case "bonus":
        if (!isInteractable(tree.root.find(ENERGY_REFRESH.bonus))) this.host.refuse(this.session.loc.t("ENERGY_AD_REWARD_MAXED"));
        else void this.bonus(m).catch(fail);
        break;
      case "bonusGenerate":
        if (!isInteractable(tree.root.find(ENERGY_REFRESH.bonusGenerate))) this.host.refuse(this.session.loc.t("ENERGY_GENERATE_AD_REWARD_MAXED"));
        else void this.bonusGenerate(m).catch(fail);
        break;
      case "vip":
        void this.session
          .gamedata("vipPerks")
          .then((gd) => this.host.openStore(vipStoreItem(gd)))
          .catch(fail);
        break;
      case "support":
        this.support?.tap(on);
        break;
    }
    return true;
  }

  /** PURCHASE: a refill for gems (a gem shortfall says so in its dialog), its energy flying to the header, then closed */
  private async purchase(tree: UiTree, m: EnergyRefreshModel): Promise<void> {
    if (m.purchase.kind !== "buy") return;
    const session = this.session;
    const [gd, player] = await Promise.all([session.gamedata(...ENERGY_REFRESH_TABLES), session.player()]);
    const short = shortOf(gd, ownedBy(player), m.purchase.costItem, m.purchase.cost);
    if (short) {
      if (short.kind === "alert") this.host.short(session.loc.t(short.key), short.getMore);
      return;
    }
    // where the refill flies from: the purchase button as last drawn
    const scene = this.host.scene;
    const from = scene ? this.host.laid[scene.trees.lastIndexOf(tree)]?.find((l) => l.node === tree.root.find(ENERGY_REFRESH.purchase)) : undefined;
    const got = await sendOnce(session, `energy refresh ${m.itemId}`, LIGHT_SCRIM, async (send) => {
      const res = await send.call("energy_refresh", create(EnergyRefreshRequestSchema, { energyItemId: BigInt(m.itemId) }), EnergyRefreshResponseSchema);
      await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), energyTracker: { itemId: BigInt(m.itemId), dailyRefreshesPurchased: res.dailyPurchases } });
      return res;
    });
    if (got === "busy") return;
    const refreshed = this.refreshed;
    this.refreshed = null;
    refreshed?.();
    if (scene && from) {
      const hud = scene.trees.findIndex(isHudTree);
      if (hud >= 0) for (const g of grantedItems(got.inventoryDelta)) hudFlyTo(this.host, scene.trees[hud]!, hud, Number(g.itemId), Number(g.count), centreOf(from));
    }
    if (this.tree === tree) this.close();
  }

  /** BONUS: the free bonus energy, listed in the video reward popup; the popup stays with the claim counted */
  private async bonus(m: EnergyRefreshModel): Promise<void> {
    const session = this.session;
    const got = await sendOnce(session, `energy bonus ${m.itemId}`, LIGHT_SCRIM, async (send) => {
      const res = await send.call("ad_rewarded_energy", create(AdRewardedEnergyRequestSchema, { energyItemId: BigInt(m.itemId) }), AdRewardedEnergyResponseSchema);
      if (res.validated)
        await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), energyTracker: { itemId: BigInt(m.itemId), dailyAdRewardCount: res.dailyAdRewardCount } });
      return res;
    });
    if (got === "busy" || !got.validated) return;
    const gd = await session.gamedata(...ENERGY_REFRESH_TABLES);
    await this.rebind();
    await this.reward.show({ kind: "items", rewards: rewardsOf(got.inventoryDelta?.items ?? [], gd) });
  }

  /** BONUS GENERATION: started, said in words in the video reward popup; the popup stays, its text on the bonus */
  private async bonusGenerate(m: EnergyRefreshModel): Promise<void> {
    const session = this.session;
    const got = await sendOnce(session, `energy bonus generation ${m.itemId}`, LIGHT_SCRIM, async (send) => {
      const res = await send.call("generate_bonus_energy", create(GenerateBonusEnergyRequestSchema, { energyItemId: BigInt(m.itemId) }), GenerateBonusEnergyResponseSchema);
      if (res.validated) await session.applyPlayer({ energyTracker: { itemId: BigInt(m.itemId), bonusGenerateEndTimestamp: res.bonusGenerateEndTimestamp, bonusGenerateClaimed: true } });
      return res;
    });
    if (got === "busy" || !got.validated) return;
    const gd = await session.gamedata(...ENERGY_REFRESH_TABLES);
    await this.rebind();
    const ec = energyConstantsOf(gd, m.itemId);
    if (ec) await this.reward.show({ kind: "text", text: bonusGenerateText(session.loc, ec, Number(got.bonusGenerateEndTimestamp), this.now()) });
  }
}

/**
 * A screen's energy refresh popup, its dialogs on the screen's ConfirmDialog (which must take taps before the popup),
 * the VIP store and the clubs screen opened on top; its state published for the end-to-end tests.
 */
export function screenEnergyRefresh<S extends Scene>(nav: Nav, view: ViewCanvas<S>, dialog: ConfirmDialog, details?: (reward: { itemId: bigint; vip: boolean }) => void): EnergyRefreshPopup {
  const fail = (e: unknown) => nav.log(e);
  const popup: EnergyRefreshPopup = new EnergyRefreshPopup(nav.session, {
    get scene() {
      return view.scene;
    },
    get laid() {
      return view.laid;
    },
    invalidate: () => view.invalidate(),
    draw: () => view.draw(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
    refuse: (t) => refuse(nav.session.assets, view, t, "default"),
    short: (t, getMore) => void askShortfall(dialog, nav, nav.session.loc, t, getMore, () => popup.close()).catch(fail),
    offerClubs: (t, b) => void dialog.ask({ text: t, button: b }, () => void import("./club-hub").then(({ clubScreen }) => nav.push((n) => clubScreen(n))).catch(fail)).catch(fail),
    openStore: (item) => void import("./store").then(({ storeScreen }) => nav.push((n) => storeScreen(n, { item }))).catch(fail),
    log: fail,
    ...(details ? { details } : {}),
    changed: () => {
      if (exposeForTests()) window.__arcaneEnergyRefresh = popup.texts();
    },
  });
  return popup;
}
