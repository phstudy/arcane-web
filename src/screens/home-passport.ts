// The home screen's passholder entries and the widget's carousel. The PASSHOLDER button in the left column (the
// season's name) opens the passholder season. The widget at the right turns through cards: the season's card (its
// showcase image, name and time left; the Gold / Platinum ticket the player holds; CHECK BACK SOON when no quest of
// the season is open to the player, UPGRADE FOR MORE when only the Gold quests are; LOCKED below the feature's level),
// the server's carousel cards (get_carousel_items: store packs with their buy button, and an operator's cards that
// lead somewhere), highest priority first. With several cards a dot per card shows which one is up, the card changes
// every few seconds (the gamedata's carousel time; an expired card is skipped and dropped), fading out and in, and a
// drag across the widget turns it by hand; coming back home moves on by one card. Without any card it shows the next
// season's card. A tap on a card leads where the card says (the season's card: the passholder season, or the
// feature's locked text); a store pack's buy button buys it as the store's do (on cooldown the store's refusal).
import type { CostCheck } from "./cost-check";
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { SeasonWindow } from "../content/served-seasons";
import { featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import type { Loc } from "../content/loc";
import {
  CarouselItemsRequestSchema,
  CarouselItemsResponseSchema,
  PlayerActivityType,
  type CarouselItemsResponse,
  type PassportSeasonLevelUp,
  type Player,
  type StoreItem,
  type StoreResponse,
} from "../gen/serverproto_pb";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read } from "../server-requests";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons, setTexture } from "./bind";
import { itemIcon } from "./passport-bindings";
import { hasGold, hasPlatinum, passportUnlocked, seasonOf, type Season } from "./passport-data";
import { currentSeason, seasonWindows } from "./passport-season";
import { bindBuyButtons } from "./store-bindings";
import { itemView, soldOut, type ItemView } from "./store-data";
import { storeState } from "./store-state";
import { RowBuyer } from "./item-find-flow";
import type { Purchase } from "./store-purchase";
import { listSort } from "../dotnet-sort";
import { serverNow } from "../net/server-clock";

const LEFT = "Overlay Canvas/Left column/Passport Canvas";
const WIDGET = "Overlay Canvas/Passport Season Widget";
const PREVIEWS = `${WIDGET}/Passport Activity Previews`;
const UNLOCKED = `${PREVIEWS}/Unlocked`;
const ACTIVE = `${UNLOCKED}/Passport Season Active`;
export const HOME_PASSPORT = {
  canvas: LEFT,
  button: `${LEFT}/Passport`,
  label: `${LEFT}/Passport/Label`,
  icon: `${LEFT}/Passport/Icon`,
  timer: `${LEFT}/Passport/Timer`,
  widget: WIDGET,
  /** the card (the widget's button, its fading canvas group and its drag area) */
  tile: PREVIEWS,
  unlocked: UNLOCKED,
  locked: `${PREVIEWS}/Locked`,
  active: ACTIVE,
  inactive: `${UNLOCKED}/Passport Season Inactive`,
  inactiveTimer: `${UNLOCKED}/Passport Season Inactive/Timer Label (1)`,
  checkBack: `${UNLOCKED}/Check Back Soon Label`,
  upgradeForMore: `${UNLOCKED}/Upgrade For More Label`,
  name: `${ACTIVE}/Passport Name Label`,
  timerFrame: `${ACTIVE}/Clock Banner`,
  widgetTimer: `${ACTIVE}/Clock Banner/Prefix Label/Timer Label`,
  iconBanner: `${ACTIVE}/Purple Banner`,
  showcase: `${PREVIEWS}/Raw Image Clip/Passport RawImage`,
  storeShowcase: `${PREVIEWS}/Raw Image Clip/StoreItem RawImage`,
  ticket: `${UNLOCKED}/pass port image`,
  xpArea: `${ACTIVE}/XP Area`,
  buyButtons: `${PREVIEWS}/StoreBuyButtonsV2`,
  carousel: `${WIDGET}/Carousel Nav`,
  unlockLevel: `${PREVIEWS}/Locked/Passport unlocks`,
} as const;
/** below each of the carousel's dots */
const PIP_FILL = "Fill";

/** what a card is: the season's (or locked, or the next season's preview), or one of the server's */
export type CardKind = "passholder" | "preview" | "store" | "locked";

export interface CarouselCard {
  kind: CardKind;
  name: string;
  /** when the card ends (epoch seconds; the season's end); null: never */
  end: number | null;
  /** its showcase image ("<bundle>/<asset>") */
  image: string;
  /** where a tap leads (a deep link location and sublocation); null: nowhere */
  link: { location: number; sub: string } | null;
  priority: number;
  /** a store pack's card: the pack */
  store?: StoreItem;
}

/** the passholder season's deep link location */
const PASSPORT_LINK = 23;
/** a store pack type the carousel shows only with video rewards (none in this client) */
const VIDEO_PACK = 7;

/** The season's card: open, or locked below the feature's level. */
export function seasonCard(season: Season, locked: boolean, loc: Pick<Loc, "t">): CarouselCard {
  return { kind: locked ? "locked" : "passholder", name: loc.t(season.nameKey), end: season.end, image: season.homeShowcaseImage, link: { location: PASSPORT_LINK, sub: "" }, priority: 0 };
}

/**
 * The server's cards: its store packs the store holds (a video reward pack left out), then its own cards; with the
 * season's card, sorted by priority, highest first, as the game sorts its lists (not stable: equal priorities in the
 * order that sort leaves them).
 */
export function carouselCards(season: CarouselCard | null, res: CarouselItemsResponse | null, store: StoreResponse | null, loc: Pick<Loc, "t">): CarouselCard[] {
  const cards: CarouselCard[] = season ? [season] : [];
  const items = new Map((store?.tabs ?? []).flatMap((t) => t.items.map((i) => [i.id, i] as const)));
  for (const s of res?.storeItems ?? []) {
    const item = items.get(s.storeItemId);
    if (!item || item.storePackType === VIDEO_PACK) continue;
    const end = item.expiry !== 0n ? Number(BigInt.asIntN(64, item.expiry)) : null;
    cards.push({ kind: "store", name: loc.t(item.nameKey), end, image: item.mainImage, link: null, priority: s.priority, store: item });
  }
  for (const c of res?.customItems ?? []) {
    cards.push({ kind: "store", name: loc.t(c.nameKey), end: Number(c.expiry), image: c.imagePath, link: { location: c.deepLinkLocation, sub: c.deepLinkSublocation }, priority: c.priority });
  }
  return listSort(cards, (a, b) => Math.sign(b.priority - a.priority));
}

/** A card has run out (its end passed). */
export const expired = (c: CarouselCard, now: number): boolean => c.end !== null && c.end < now;

/** The player has a quest of the season open: a free one, or a Gold one with `gold`. */
export function seasonQuestsOpen(player: Pick<Player, "activities">, gold: boolean): boolean {
  return player.activities.some((a) => a.type === PlayerActivityType.SEASONAL_FREE_PLAYER_ACTIVITY || (gold && a.type === PlayerActivityType.SEASONAL_PLAYER_ACTIVITY));
}

/** the pass the player holds of the shown season, and whether quests are open to it */
export interface PassHeld {
  gold: boolean;
  platinum: boolean;
  /** some quest of the season is open to the pass held */
  questsOpen: boolean;
  /** none is, but the Gold pass would open some */
  upgradeForMore: boolean;
}

export function passHeld(player: Player, season: Season): PassHeld {
  const gold = hasGold(player, season);
  const platinum = hasPlatinum(player, season);
  // the Platinum pass counts its quests as the Gold one's; a free pass with no free quest but Gold ones: UPGRADE FOR MORE
  const open = seasonQuestsOpen(player, gold || platinum);
  const upgradeForMore = !gold && !platinum && !open && seasonQuestsOpen(player, true);
  return { gold, platinum, questsOpen: open || upgradeForMore, upgradeForMore };
}

/** what showing a card needs */
export interface CardShow {
  now: number;
  icons: ReadonlyMap<string, ImageRef>;
  loc: Pick<Loc, "t">;
  /** the season's card: the pass held */
  pass?: PassHeld;
  /** a store pack's card: its buy button's look */
  buy?: { view: ItemView; confirming: boolean };
}

/** Shows one card on the widget. */
export function showCard(view: UiTree, card: CarouselCard, d: CardShow): void {
  const root = view.root;
  const at = (p: string) => root.find(p);
  setActive(at(HOME_PASSPORT.widget), true);
  const locked = card.kind === "locked";
  setActive(at(HOME_PASSPORT.locked), locked);
  setActive(at(HOME_PASSPORT.unlocked), !locked);
  const buttons = at(HOME_PASSPORT.buyButtons);
  setActive(buttons, card.kind === "store" && !!d.buy);
  if (d.buy) bindBuyButtons(buttons, d.buy.view, { confirming: d.buy.confirming, now: d.now }, d.icons, d.loc);
  if (locked) return;
  setActive(at(HOME_PASSPORT.active), card.kind !== "preview");
  setActive(at(HOME_PASSPORT.inactive), card.kind === "preview");
  const running = card.end !== null && card.end > d.now;
  setActive(at(HOME_PASSPORT.timerFrame), running);
  if (running) setText(at(HOME_PASSPORT.widgetTimer), formatTimeLeft(card.end! - d.now, d.loc));
  if (card.kind === "preview" && card.end !== null) setText(at(HOME_PASSPORT.inactiveTimer), formatTimeLeft(Math.max(0, card.end - d.now), d.loc));
  const passCard = card.kind === "passholder" || card.kind === "preview";
  setActive(at(HOME_PASSPORT.ticket), passCard);
  setActive(at(HOME_PASSPORT.iconBanner), passCard);
  setActive(at(HOME_PASSPORT.upgradeForMore), false);
  setActive(at(HOME_PASSPORT.xpArea), false);
  setText(at(HOME_PASSPORT.name), card.name);
  const showcase = at(HOME_PASSPORT.showcase);
  const storeShowcase = at(HOME_PASSPORT.storeShowcase);
  if (card.kind === "store") {
    setActive(at(HOME_PASSPORT.checkBack), false);
    setActive(showcase, false);
    setActive(storeShowcase, setTexture(storeShowcase, d.icons.get(card.image)));
    return;
  }
  setActive(storeShowcase, false);
  setActive(showcase, setTexture(showcase, d.icons.get(card.image)));
  if (card.kind === "preview") {
    setActive(at(HOME_PASSPORT.checkBack), true);
    return;
  }
  // the season's card: the ticket of the pass held, CHECK BACK SOON without an open quest
  const pass = d.pass ?? { gold: false, platinum: false, questsOpen: true, upgradeForMore: false };
  const widget = at(HOME_PASSPORT.widget).components.find((c) => c.type === "HomePassportSeasonWidget");
  const sprite = widget?.spriteRefs?.[pass.platinum ? "_platinumPassportImage" : pass.gold ? "_goldPassportImage" : "_freePassportImage"];
  const ticket = at(HOME_PASSPORT.ticket).component("Image");
  if (ticket && sprite) ticket.sprite = sprite;
  setActive(at(HOME_PASSPORT.upgradeForMore), pass.upgradeForMore);
  setActive(at(HOME_PASSPORT.checkBack), !pass.questsOpen);
}

/** The carousel's dots: one per card, the shown one filled; shown with two cards or more. */
export function showDots(view: UiTree, count: number, index: number): void {
  const nav = view.root.find(HOME_PASSPORT.carousel);
  setActive(nav, count > 1);
  const proto = nav.children[0];
  if (!proto) return;
  while (nav.children.length < count) nav.children.push(proto.clone());
  nav.children.forEach((pip, i) => {
    setActive(pip, i < count);
    setActive(pip.find(PIP_FILL), i === index);
  });
}

/**
 * The carousel's turns: which card is up, when the next comes, the fade between two. The card shown and the time on
 * it are kept across home entries (one per session), as the game keeps them.
 */
export class CarouselTurns {
  index = 0;
  timer = 0;
  /** home showed its cards once already (coming back moves on by one) */
  loadedOnce = false;
  /** a change under way: the card coming, and the fade's time so far (out, then in) */
  fade: { to: number; t: number; shown: boolean } | null = null;

  constructor(
    /** seconds a card stays */
    readonly changeTime: number,
    /** seconds of each half of the fade */
    readonly fadeTime: number,
  ) {}

  /** The cards are known: the card to start with (one on from the last when `moveOn`). */
  start(count: number, moveOn: boolean): number {
    if (moveOn && this.loadedOnce) this.index++;
    if (this.index >= count) this.index = count ? this.index % count : 0;
    this.loadedOnce = true;
    return this.index;
  }

  /** a turn by hand: `step` +1 the next card, -1 the one before (none while a change is under way) */
  turn(count: number, step: 1 | -1): number | null {
    if (this.fade || count < 2) return null;
    this.index = (this.index + step + count) % count;
    this.timer = 0;
    return this.index;
  }

  /**
   * `dt` seconds passed on `cards` (an expired card is dropped from the list as its turn comes): the index of the card
   * to change to, or null.
   */
  tick(dt: number, cards: CarouselCard[], now: number): number | null {
    if (cards.length < 2 || this.fade) return null;
    if (this.index >= cards.length) {
      this.index = 0;
      return 0;
    }
    if (expired(cards[this.index]!, now)) this.timer = this.changeTime;
    this.timer += dt;
    if (this.timer <= this.changeTime) return null;
    this.timer %= this.changeTime;
    this.index = (this.index + 1) % cards.length;
    while (cards.length > 0 && expired(cards[this.index]!, now)) {
      cards.splice(this.index, 1);
      this.index = cards.length ? this.index % cards.length : 0;
    }
    return cards.length ? this.index : null;
  }
}

const turnsOf = new WeakMap<object, CarouselTurns>();
/** the session's carousel turns (made with the gamedata's carousel time) */
export function carouselTurns(session: object, changeTime: number, fadeTime: number): CarouselTurns {
  let t = turnsOf.get(session);
  if (!t) turnsOf.set(session, (t = new CarouselTurns(changeTime, fadeTime)));
  return t;
}

/** The next season to come at `now` (the earliest to begin), or null. */
export function nextSeason(rows: readonly Row[], windows: readonly SeasonWindow[], now: number): Season | null {
  const byId = new Map(windows.map((w) => [w.id, w]));
  let next: Season | null = null;
  for (const row of rows) {
    const s = seasonOf(row, byId.get(BigInt(Number(row.id ?? 0))));
    if (s.begin > now && (!next || s.begin < next.begin)) next = s;
  }
  return next;
}

export interface HomePassport {
  season: Season;
  /** the feature is still locked (player level) */
  locked: boolean;
  /** the season's item icon (the left button) */
  icon: string;
  now: number;
}

/** What the home screen's passholder entries show, and the tiers paid while the player was elsewhere (their popup). */
export interface HomePassportState extends HomePassport {
  icons: Map<string, ImageRef>;
  /** the pending passholder level up, for home's popup (none while the feature is locked); its popup takes it */
  levelUp: PassportSeasonLevelUp | undefined;
}

/**
 * The passholder entries for the season running at `now` (null: none), with the session's pending passholder level up
 * while the feature is unlocked: home shows its popup on arrival (home-popups.ts), which takes it.
 */
export async function homePassport(session: Pick<Session, "conn" | "assets" | "gamedata" | "player" | "pendingPassportLevelUp">, now: number): Promise<HomePassportState | null> {
  const [{ season, gd }, player] = await Promise.all([currentSeason(session, now), session.player()]);
  if (!season) return null;
  const locked = !passportUnlocked(player);
  const icon = itemIcon(gd, season.passportItem);
  const icons = await locateIcons(session.assets, [icon, season.homeShowcaseImage]);
  return { season, locked, icon, now, icons, levelUp: locked ? undefined : session.pendingPassportLevelUp };
}

/** Shows the PASSHOLDER button and the season's card. */
export function applyHomePassport(view: UiTree, d: HomePassport, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, pass?: PassHeld): void {
  const root = view.root;
  const name = loc.t(d.season.nameKey);
  setActive(root.find(HOME_PASSPORT.canvas), !d.locked);
  setText(root.find(HOME_PASSPORT.label), name);
  setTexture(root.find(HOME_PASSPORT.icon), icons.get(d.icon));
  setActive(root.find(HOME_PASSPORT.timer), false);
  showCard(view, seasonCard(d.season, d.locked, loc), { now: d.now, icons, loc, ...(pass ? { pass } : {}) });
}

/** What the widget shows (tests, the end-to-end hook). */
export function homePassportTexts(view: UiTree): { name: string; timer: string } | null {
  const root = view.root;
  if (!root.find(HOME_PASSPORT.widget).active) return null;
  return { name: textOf(root.find(HOME_PASSPORT.name)), timer: textOf(root.find(HOME_PASSPORT.widgetTimer)) };
}

/** The carousel's cards from the server (none when it fails: the season's card alone). */
export async function fetchCarousel(session: Pick<Session, "conn" | "gamedata" | "player">, season: CarouselCard | null, loc: Pick<Loc, "t">): Promise<CarouselCard[]> {
  const res = await read(session, "get_carousel_items", create(CarouselItemsRequestSchema, {}), CarouselItemsResponseSchema, NO_SCRIM).catch(() => null);
  const store = res?.storeItems.length ? await storeState(session).get(LIGHT_SCRIM_AT_ONCE).catch(() => null) : null;
  return carouselCards(season, res, store, loc);
}

/** the season's card when none runs: the next season's (null: none planned) */
export async function previewCard(session: Pick<Session, "conn" | "assets" | "gamedata">, now: number, loc: Pick<Loc, "t">): Promise<CarouselCard | null> {
  const [gd, windows] = await Promise.all([session.gamedata("passportSeason", "constants", "inventoryItem"), seasonWindows(session).catch(() => [])]);
  const s = nextSeason(gd.table("passportSeason"), windows, now);
  return s ? { ...seasonCard(s, false, loc), kind: "preview" } : null;
}

/** The look of a store pack card's buy button for the player now. */
export function cardBuy(card: CarouselCard, gd: Gamedata, player: Player, loc: Pick<Loc, "t">, now: number): ItemView | null {
  if (!card.store) return null;
  const held = (id: bigint) => player.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
  return itemView(card.store, gd, loc, held, now);
}

/** a store pack card's pack is sold out */
export const cardSoldOut = (card: CarouselCard): boolean => !!card.store && soldOut(card.store);

/** the feature the season's card waits for */
export const PASSPORT_FEATURE_NAME = "PASSPORT_SEASON";
export const passportOpen = (player: Player): boolean => featureUnlocked(player, featureId(PASSPORT_FEATURE_NAME));

/** the widget's card under a tap: the card itself, its buy buttons, or nothing */
export function cardTap(view: UiTree, on: readonly UiNode[]): "buy" | "card" | null {
  const root = view.root;
  const buttons = root.find(HOME_PASSPORT.buyButtons);
  if (buttons.active && buttons.children.some((b) => b.active && on.includes(b))) return "buy";
  return root.find(HOME_PASSPORT.widget).active && on.includes(root.find(HOME_PASSPORT.tile)) ? "card" : null;
}

/** what the carousel needs of the home screen */
export interface CarouselHost {
  /** home's view (null: not shown) */
  view(): UiTree | null;
  /** the images newly drawn are fetched, then home draws */
  redraw(): Promise<void>;
  /** the passholder season (the season's card) */
  openPassport(): void;
  /** a card's deep link: false when it leads nowhere in this client */
  follow(location: number, param: string): boolean;
  /** the alert with the negative sound */
  refuse(text: string): void;
  /** the next change of screen fetches the player again (a season card tapped after its season ended) */
  reloadPlayer(): void;
  notice(text: string): void;
  /** a pack bought from a card: its pack opening */
  opened(got: Purchase, item: bigint): void;
  /** a pack that shows its details first: the store on it */
  openStore(item: bigint): void;
  /** home's cost check (cost-check.ts) */
  costs: Pick<CostCheck, "check" | "refused">;
  log(e: unknown): void;
}

/** the drag across the card that turns it by hand (canvas pixels) */
export const DRAG_TURN = 250;

/** The widget's carousel on the home screen: loads the cards, turns them, takes the taps and drags on the card. */
export class HomeCarousel {
  cards: CarouselCard[] = [];
  /** the card on the widget */
  shown: CarouselCard | null = null;
  private loaded = false;
  private turns: CarouselTurns | null = null;
  private icons = new Map<string, ImageRef>();
  private pass: PassHeld | undefined;
  private dragX = 0;
  private dragging = false;
  readonly buyer: RowBuyer;

  constructor(
    private readonly session: Session,
    private readonly host: CarouselHost,
    private readonly now: () => number = serverNow,
  ) {
    this.buyer = new RowBuyer(
      session,
      () => void this.rebind(),
      () => void this.reload().catch((e: unknown) => host.log(e)),
      () => this.host.view()?.root.find(HOME_PASSPORT.buyButtons),
    );
  }

  /** The season's card (null: no season runs), then the server's cards; the first card turns up. */
  async load(home: HomePassportState | null): Promise<void> {
    const session = this.session;
    const [gd, player] = await Promise.all([session.gamedata("constants", "inventoryItem"), session.player()]);
    const k = gd.single("constants");
    const view = this.host.view();
    const widget = view?.root.find(HOME_PASSPORT.widget).components.find((c) => c.type === "HomePassportSeasonWidget");
    this.turns = carouselTurns(session, Number(k.carouselChangeTime ?? 10) || 10, widget?.numberRefs?._carouselChangeAnimationDuration ?? 0.5);
    this.pass = home ? passHeld(player, home.season) : undefined;
    for (const [key, ref] of home?.icons ?? []) this.icons.set(key, ref);
    const season = home ? seasonCard(home.season, home.locked, session.loc) : null;
    // the season's card shows at once, the server's cards join it
    if (season) await this.show(season);
    let cards = await fetchCarousel(session, season, session.loc);
    if (!cards.length) {
      const preview = await previewCard(session, this.now(), session.loc);
      cards = preview ? [preview] : [];
    }
    await this.locate(cards);
    this.cards = cards;
    this.loaded = true;
    if (!view) return;
    const index = cards.length ? this.turns.start(cards.length, k.carouselChangeItemOnEntry === true) : 0;
    showDots(view, cards.length, index);
    if (!cards.length) setActive(view.root.find(HOME_PASSPORT.widget), false);
    else await this.change(index, false);
  }

  /** asks for the cards again (a pack was bought) */
  private async reload(): Promise<void> {
    const season = this.cards.find((c) => c.kind === "passholder" || c.kind === "locked") ?? null;
    const cards = await fetchCarousel(this.session, season, this.session.loc);
    await this.locate(cards);
    this.cards = cards.length ? cards : this.cards;
    const view = this.host.view();
    if (view) showDots(view, this.cards.length, this.turns?.index ?? 0);
    await this.rebind();
  }

  private async locate(cards: readonly CarouselCard[]): Promise<void> {
    const [gd, player] = await Promise.all([this.session.gamedata("inventoryItem", "constants"), this.session.player()]);
    const wanted = cards.flatMap((c) => [c.image, cardBuy(c, gd, player, this.session.loc, this.now())?.priceIcon ?? ""]).filter((i) => i && !this.icons.has(i));
    for (const [k, v] of await locateIcons(this.session.assets, wanted)) this.icons.set(k, v);
  }

  /** shows `card` (its buy button from the player now) */
  private async show(card: CarouselCard): Promise<void> {
    const view = this.host.view();
    if (!view) return;
    this.shown = card;
    const [gd, player] = await Promise.all([this.session.gamedata("inventoryItem", "constants"), this.session.player()]);
    const t = this.now();
    const buy = cardBuy(card, gd, player, this.session.loc, t);
    showCard(view, card, {
      now: t,
      icons: this.icons,
      loc: this.session.loc,
      ...(this.pass ? { pass: this.pass } : {}),
      ...(buy ? { buy: { view: buy, confirming: this.buyer.confirming === `store ${buy.id}` } } : {}),
    });
    await this.host.redraw();
  }

  /** binds the shown card again (its timer, its buy button's look) */
  async rebind(): Promise<void> {
    if (this.shown) await this.show(this.shown);
  }

  /** the card's fading group */
  private set alpha(a: number) {
    const tile = this.host.view()?.root.find(HOME_PASSPORT.tile);
    const group = tile?.components.find((c) => c.kind === "CanvasGroup") as { alpha: number } | undefined;
    if (group) group.alpha = a;
  }

  /** changes to card `index`: at once, or fading out and in */
  private async change(index: number, fade: boolean): Promise<void> {
    const card = this.cards[index];
    const turns = this.turns;
    if (!card || !turns) return;
    const view = this.host.view();
    if (view) showDots(view, this.cards.length, index);
    if (card === this.shown) return;
    if (!fade || turns.fadeTime <= 0) return this.show(card);
    turns.fade = { to: index, t: 0, shown: false };
  }

  /** `dt` seconds passed: the turn, the fade, the timers */
  tick(dt: number): void {
    const turns = this.turns;
    if (!this.loaded || !turns) return;
    const f = turns.fade;
    if (f) {
      f.t += dt;
      const d = turns.fadeTime;
      if (!f.shown && f.t >= d) {
        f.shown = true;
        void this.show(this.cards[f.to] ?? this.shown!).catch((e: unknown) => this.host.log(e));
      }
      this.alpha = f.t < d ? 1 - f.t / d : Math.min(1, (f.t - d) / d);
      if (f.t >= 2 * d) {
        turns.fade = null;
        this.alpha = 1;
      }
      void this.host.redraw();
      return;
    }
    const next = turns.tick(dt, this.cards, this.now());
    if (next !== null) void this.change(next, true).catch((e: unknown) => this.host.log(e));
  }

  /** a press began on the card (a drag may follow) */
  press(onCard: boolean): void {
    this.dragging = onCard;
    this.dragX = 0;
  }

  drag(dx: number): void {
    if (this.dragging) this.dragX += dx;
  }

  /** the press ended: a drag across the card turns it (left: the next card, right: the one before) */
  release(): void {
    const dx = this.dragX;
    this.dragging = false;
    this.dragX = 0;
    if (!this.turns || Math.abs(dx) <= DRAG_TURN) return;
    const to = this.turns.turn(this.cards.length, dx < 0 ? 1 : -1);
    if (to !== null) void this.change(to, true).catch((e: unknown) => this.host.log(e));
  }

  /** a tap on home: true when it was on the widget's card or its buy button */
  tap(on: readonly UiNode[]): boolean {
    const view = this.host.view();
    const card = this.shown;
    if (!view || !card) return false;
    const hit = cardTap(view, on);
    if (!hit || this.turns?.fade) return !!hit;
    if (hit === "buy") {
      void this.buy(card).catch((e: unknown) => this.host.log(e));
      return true;
    }
    if (card.kind === "locked") {
      void Promise.all([this.session.player(), this.session.gamedata("lockableFeatures")])
        .then(([p, gd]) => this.host.refuse(this.session.loc.t(lockedMessageKey(gd, p, PASSPORT_FEATURE_NAME))))
        .catch((e: unknown) => this.host.log(e));
      return true;
    }
    // the season's card after its season ended: the next change of screen fetches the player again, the tap goes nowhere
    if (card.kind === "passholder" && card.end !== null && card.end <= this.now()) {
      this.host.reloadPlayer();
      return true;
    }
    if (!card.link) return true;
    if (card.link.location === PASSPORT_LINK) this.host.openPassport();
    else if (!this.host.follow(card.link.location, card.link.sub)) this.host.log(new Error("That place is not in this client yet."));
    return true;
  }

  /** a store pack card's buy button, as the store's */
  private async buy(card: CarouselCard): Promise<void> {
    const [gd, player] = await Promise.all([this.session.gamedata("inventoryItem", "constants"), this.session.player()]);
    const v = cardBuy(card, gd, player, this.session.loc, this.now());
    if (!v) return;
    await this.buyer.pressItem(v, cardSoldOut(card), {
      refuse: (key) => this.host.refuse(this.session.loc.t(key)),
      openStore: (item) => this.host.openStore(item),
      opened: (got, item) => this.host.opened(got, item),
      costs: this.host.costs,
    });
  }

  /** what the carousel shows (the end-to-end hook) */
  texts(): { cards: { kind: CardKind; name: string }[]; shown: number; buy: string | null } {
    const view = this.host.view();
    const buttons = view?.root.find(HOME_PASSPORT.buyButtons);
    const cost = buttons?.active ? buttons.children.find((b) => b.active) : undefined;
    return { cards: this.cards.map((c) => ({ kind: c.kind, name: c.name })), shown: this.shown ? this.cards.indexOf(this.shown) : -1, buy: cost ? cost.name : null };
  }

  dispose(): void {
    this.buyer.dispose();
  }
}
