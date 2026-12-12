// The collection (COLLECTION on home): the tab view (inventory-tabs.ts) with the page of the chosen tab over it, under
// the currency header, drawn on one canvas.
// - CHARACTERS: the unit inventory view filled with every obtainable unit (collection-data.ts, collection-bindings.ts);
//   a card opens its unit.
// - SPELLS: the same view's spell list (spell-collection.ts); a card opens the spell in the upgrade view, whose cycle
//   steps through the spells as listed.
// - EMOTES: the emote view (emote-inventory.ts): select an emote, EQUIP it into a deck slot (equip_emote, once), FIND
//   one not owned.
// - TALISMANS: the talisman view (pin-collection.ts); a closed feature says its locked text instead of opening.
// A page's list scrolls as its scroll rect does (drag, wheel). The filter / sort button opens the filter / sort popup
// with the tab's options (units: filters and sorts; spells and talismans: filters only), where a tap checks an option
// and closing the popup (its outside or its close button) shows the list for the options checked; each tab keeps its
// own choice. The header's back button goes back, its home button goes home. Opening the emotes or talismans clears
// the new-item marks of what they show.
import { answerPointAt, type InventoryTarget } from "./guide-targets";
import { refuse } from "./refusal";
import type { Screen, Session } from "../app";
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import type { Player } from "../gen/serverproto_pb";
import { VerticalScroll } from "../ui/scroll";
import { setActive, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { AlertTextLayer } from "./alert-text";
import { locateIcons } from "./bind";
import {
  applyCollectionBindings,
  applyFilterSortBindings,
  collectionCards,
  collectionTexts,
  FILTER_SORT_VIEW,
  INVENTORY,
  INVENTORY_VIEW,
  optionAt,
  POPUP,
} from "./collection-bindings";
import { COLLECTION_TABLES, collectionFilters, collectionList, collectionUnits, inventoryTargetIndex, NONE, SORTS } from "./collection-data";
import { bindEmotes, equipEmote, EMOTE_VIEW, emoteAt, EMOTES, emoteSlots, emoteTexts, type EmoteSlot, type EmoteUi } from "./emote-inventory";
import { readFavorites } from "./favorites";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { bindInventoryTabs, InventoryTab, selectedTab, tabAt, TABS_VIEW } from "./inventory-tabs";
import { itemFindScreen } from "./item-find-screen";
import type { Nav, ScreenFactory } from "./nav";
import { sawNew } from "./new-items";
import { bindPins, filterPins, PIN_TABLES, PIN_VIEW, pinFilters, pinPages, PINS, pinTexts } from "./pin-collection";
import { PinDetailsPopup, type PinRef } from "./pin-details";
import { rosterLook } from "./roster-bindings";
import { applySpellBindings, SPELL_FILTERS, SPELL_LIST, SPELL_TABLES, spellCards, spellEntries, spellList, spellTexts } from "./spell-collection";
import { spellUpgradeScreen } from "./ability-upgrade";
import { UPGRADE_TABLES, ownedBy } from "./unit-upgrades";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** what the collection shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneRoster?: ReturnType<typeof collectionTexts> & {
      tab: InventoryTab | null;
      spells: ReturnType<typeof spellTexts> | null;
      emotes: ReturnType<typeof emoteTexts> | null;
      /** the talismans shown, each with its item id */
      pins: (Omit<ReturnType<typeof pinTexts>, "pins"> & { pins: (ReturnType<typeof pinTexts>["pins"][number] & { id: number })[] }) | null;
      /** the talisman details popup while open */
      pinDetails: ReturnType<PinDetailsPopup["texts"]>;
    };
  }
}

/** a filter / sort choice: indices into the popup's lists, NONE for ALL / DEFAULT */
export interface Choice {
  filter: number;
  sort: number;
}

/** where each page's list scrolls */
const SCROLLS: Record<InventoryTab, { viewport: string; content: string }> = {
  [InventoryTab.Characters]: { viewport: INVENTORY.viewport, content: INVENTORY.content },
  [InventoryTab.Spells]: SPELL_LIST,
  [InventoryTab.Emotes]: EMOTES,
  [InventoryTab.Pins]: PINS,
};

export interface RosterScene extends Scene {
  /** drawn in order: the tab view, the chosen tab's page, the header, the filter / sort popup (hidden while closed) */
  trees: [tabs: UiTree, page: UiTree, hud: UiTree, popup: UiTree];
  tab: InventoryTab;
  /** the characters' cards: their units (definition ids) in the list's order, and whether the player owns each */
  cards: { definitionId: bigint; owned: boolean }[];
  /** the card a guide step names on the characters' list as shown (-1: none) */
  targetIndex(t: InventoryTarget): number;
  /** the spells as the spells tab lists them */
  spells: bigint[];
  /** the emotes tab's places */
  emotes: EmoteSlot[];
  /** the talismans the talismans tab shows, in its order */
  pins: PinRef[];
  /** shows a tab's page bound for a choice (and, on the emotes tab, its selection) */
  show(tab: InventoryTab, choice: Choice, emoteUi?: EmoteUi): Promise<void>;
  /** binds the popup for the shown tab with a choice checked */
  showPopup(choice: Choice): void;
}

/** What the pages read from the player and the tables: made again at each show, as the player (the shared, changing one) is now. */
export function rosterState(gd: Gamedata, loc: Loc, player: Player) {
  const owned = ownedBy(player);
  const units = collectionUnits(gd, player);
  const favorites = readFavorites(player.id);
  return { owned, units, favorites, filters: collectionFilters(gd, loc, units, favorites) };
}

/** Loads the collection's views and shows the characters tab with no filter and the default order. */
export async function loadRoster(assets: Pick<Assets, "prefab" | "image" | "named">, loc: Loc, gd: Gamedata, player: Player): Promise<RosterScene> {
  const [tabs, list, emoteView, pinView, hud, popup] = await Promise.all([TABS_VIEW, INVENTORY_VIEW, EMOTE_VIEW, PIN_VIEW, HUD_VIEW, FILTER_SORT_VIEW].map((b) => assets.prefab(b)));
  let now = rosterState(gd, loc, player);
  const look = rosterLook(gd);
  const all = collectionCards(now.units, NONE, gd, loc, now.favorites, now.owned);
  const [icons, header] = await Promise.all([locateIcons(assets, all.flatMap((c) => (c.stone ? [c.portrait, c.stone] : [c.portrait]))), hudFor(assets, gd, player, "collection")]);
  const obtainable = gd.table("unit").filter((r) => r.obtainable).length;
  const pinsOpen = () => featureUnlocked(player, featureId("PINS"));
  const pages = () => pinPages(gd, now.owned);
  const scene: RosterScene = {
    trees: [tabs!, list!, hud!, popup!],
    images: new Map(),
    tab: InventoryTab.Characters,
    cards: [],
    targetIndex: () => -1,
    spells: [],
    emotes: [],
    pins: [],
    async show(tab, { filter, sort }, emoteUi = { selected: null, equipping: false }) {
      now = rosterState(gd, loc, player); // the player changes (the items held, the units): every page reads it as it is now
      const { owned, units, favorites, filters } = now;
      bindInventoryTabs(tabs!, tab, pinsOpen());
      scene.tab = tab;
      if (tab === InventoryTab.Characters || tab === InventoryTab.Spells) scene.trees[1] = list!;
      if (tab === InventoryTab.Characters) {
        const header = { owned: player.unitInventory.length, obtainable, filterKey: filters[filter]?.nameKey ?? null, sortKey: SORTS[sort]?.nameKey ?? null };
        const shown = collectionList(units, filters, filter, sort);
        const cards = collectionCards(shown, sort, gd, loc, favorites, owned);
        applyCollectionBindings(list!, cards, header, loc, look, icons);
        scene.cards = cards.map((c) => ({ definitionId: c.definitionId, owned: c.owned }));
        scene.targetIndex = (t) => inventoryTargetIndex(shown, t, gd, player);
      } else if (tab === InventoryTab.Spells) {
        const entries = spellEntries(gd, player, owned);
        const shown = spellList(entries, filter, loc);
        const cards = spellCards(shown, loc);
        const spellIcons = await locateIcons(assets, cards.map((c) => c.icon));
        applySpellBindings(list!, cards, { owned: player.spellInventory.length, obtainable: entries.length, filterKey: SPELL_FILTERS[filter]?.nameKey ?? null }, loc, spellIcons);
        scene.spells = shown.map((e) => BigInt(e.id));
      } else if (tab === InventoryTab.Emotes) {
        scene.trees[1] = emoteView!;
        scene.emotes = emoteSlots(gd, player, owned, loc);
        const emoteIcons = await locateIcons(assets, scene.emotes.filter((e) => e.id).map((e) => e.icon));
        bindEmotes(emoteView!, scene.emotes, emoteUi, emoteIcons);
      } else {
        scene.trees[1] = pinView!;
        const all = pages();
        const kept = filterPins(all, filter);
        const pinIcons = await locateIcons(assets, kept.flatMap((p) => p.pins.map((x) => x.icon)));
        bindPins(pinView!, kept, all[filter]?.titleKey ?? null, loc, pinIcons);
        scene.pins = kept.flatMap((p) => p.pins.map((x) => ({ id: x.id, obscured: x.obscured })));
      }
      scene.images = await sceneImages(assets, scene.trees);
    },
    showPopup(choice) {
      const options =
        scene.tab === InventoryTab.Characters
          ? { filters: now.filters.map((f) => f.nameKey), sorts: SORTS.map((s) => s.nameKey) }
          : { filters: scene.tab === InventoryTab.Spells ? SPELL_FILTERS.map((f) => f.nameKey) : pinFilters(pages()), sorts: [] };
      applyFilterSortBindings(popup!, { ...options, ...choice }, loc);
    },
  };
  await scene.show(InventoryTab.Characters, { filter: NONE, sort: NONE });
  scene.showPopup({ filter: NONE, sort: NONE });
  setActive(popup!.root, false);
  applyHudBindings(hud!, player, header);
  scene.images = await sceneImages(assets, scene.trees);
  return scene;
}

async function loadForSession(session: Session): Promise<RosterScene> {
  const [gd, player] = await Promise.all([session.gamedata(...COLLECTION_TABLES, ...UPGRADE_TABLES, ...SPELL_TABLES, ...PIN_TABLES, "lockableFeatures"), session.player()]);
  return loadRoster(session.assets, session.loc, gd, player);
}

export interface RosterOptions {
  load?: (session: Session) => Promise<RosterScene>;
  /**
   * the screen a card opens (the unit's details, owned or not): `cycle` is the cards' units in the order the list shows
   * them (the details' prev / next step through it), `index` the tapped card's; default: the navigation's unit details
   */
  unit?: (cycle: readonly bigint[], index: number) => ScreenFactory;
  /** where the collection opens: a tab, each tab's choice and the list's scroll (the collection coming back to where it was) */
  start?: { tab: InventoryTab; choices: readonly [InventoryTab, Choice][]; scroll: number };
}

export function rosterScreen(nav: Nav, options: RosterOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const view = new ViewCanvas<RosterScene>("roster", "collection");
  /** each tab's filter / sort choice */
  const choices = new Map<InventoryTab, Choice>(options.start?.choices ?? []);
  const choiceOf = (tab: InventoryTab): Choice => choices.get(tab) ?? { filter: NONE, sort: NONE };
  let emoteUi: EmoteUi = { selected: null, equipping: false };
  let scroll: VerticalScroll | undefined;
  /** the popup's checked options while it is open */
  let picked: Choice | null = null;
  let disposed = false;
  const alerts = new AlertTextLayer(session.assets, view);
  const pinPopup = new PinDetailsPopup(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
    alert: (text) => void alerts.show(text).catch((e: unknown) => nav.log(e)),
    log: (e) => nav.log(e),
  });
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const withPinIds = (shown: ReturnType<typeof pinTexts>, refs: readonly PinRef[]) => ({ ...shown, pins: shown.pins.map((x, i) => ({ ...x, id: refs[i]?.id ?? 0 })) });
  const publish = () => {
    const scene = view.scene;
    if (!scene) return;
    view.el.dataset.scroll = String(scroll?.offset ?? 0);
    view.el.dataset.popup = String(picked !== null);
    view.el.dataset.tab = String(scene.tab);
    if (exposeForTests()) {
      const [tabs, page] = scene.trees;
      const units = scene.tab === InventoryTab.Characters ? collectionTexts(page) : { header: "", filter: null, sort: null, empty: false, cards: [] };
      window.__arcaneRoster = {
        ...units,
        tab: selectedTab(tabs),
        spells: scene.tab === InventoryTab.Spells ? spellTexts(page) : null,
        emotes: scene.tab === InventoryTab.Emotes ? emoteTexts(page) : null,
        pins: scene.tab === InventoryTab.Pins ? withPinIds(pinTexts(page), scene.pins) : null,
        pinDetails: pinPopup.texts(),
      };
    }
  };
  const attachScroll = (scene: RosterScene) => {
    const paths = SCROLLS[scene.tab];
    const page = scene.trees[1].root;
    scroll = new VerticalScroll(page.find(paths.viewport), page.find(paths.content));
    view.draw(); // measures the range
  };
  /** what a page shows was looked at: its new-item marks go */
  const looked = (scene: RosterScene, player: Player) => {
    if (scene.tab === InventoryTab.Emotes) sawNew("emotes", player.id, scene.emotes.map((e) => e.id));
    if (scene.tab === InventoryTab.Pins) {
      sawNew("pins", player.id, scene.pins.map((p) => p.id));
      session.badges.sawFeature("PINS");
    }
    session.badges.refresh();
  };
  const show = async (tab: InventoryTab, keepScroll = false) => {
    const scene = view.scene;
    if (!scene) return;
    const offset = scroll?.offset ?? 0;
    await scene.show(tab, choiceOf(tab), emoteUi);
    if (disposed) return;
    attachScroll(scene);
    if (keepScroll) scroll?.to(offset);
    view.draw();
    publish();
    if (tab === InventoryTab.Emotes || tab === InventoryTab.Pins) looked(scene, await session.player());
  };
  const stopHud = followHeader(nav, view, () => {
    // the player changed (a request of this screen or another): the page shows the new state
    if (view.scene && !disposed) void show(view.scene.tab, true).catch(failed);
  });
  const scrollBy = (pixels: number) => {
    if (picked === null && scroll?.byPixels(pixels)) {
      publish();
      view.invalidate();
    }
  };
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(
    async () => {
      const scene = await load(session);
      const start = options.start;
      if (start && (start.tab !== InventoryTab.Characters || start.choices.length)) await scene.show(start.tab, choiceOf(start.tab));
      return scene;
    },
    "the collection",
    (e) => nav.log(e),
    (scene) => {
      attachScroll(scene);
      if (options.start) scroll?.to(options.start.scroll);
      // a guide step points at a character's card (the list scrolled to it)
      answerPointAt(scene.trees[1], "UnitInventoryView", (t) => {
        if (scene.tab !== InventoryTab.Characters) return undefined;
        const i = scene.targetIndex(t);
        const card = i >= 0 ? scene.trees[1].root.find(INVENTORY.content).children[i] : undefined;
        const offset = card ? scroll?.indexOffset(view.laid[1] ?? [], i) : null;
        if (offset != null && scroll!.to(offset)) view.invalidate();
        return card;
      });
      view.draw();
      publish();
    },
  );
  /** going back to the collection opens it where it is now */
  const remember = (scene: RosterScene) => nav.remember((n) => rosterScreen(n, { ...options, start: { tab: scene.tab, choices: [...choices], scroll: scroll?.offset ?? 0 } }));

  const saveEmote = async (slot: number, emote: number) => {
    const before = emoteUi;
    emoteUi = { selected: null, equipping: false }; // the screen redraws as the saved deck reaches the player: out of the equip mode
    if ((await equipEmote(session, slot, emote)) === "busy") {
      emoteUi = before; // nothing was sent (the deck is still being saved): the equip mode stays, to try again
    }
  };

  const tapEmotes = (scene: RosterScene, x: number, y: number) => {
    const page = scene.trees[1];
    const on = view.hitsIn(1, x, y);
    const sel = emoteUi.selected === null ? undefined : scene.emotes[emoteUi.selected];
    if (sel && !emoteUi.equipping) {
      if (on.includes(page.root.find(EMOTES.equip)) && page.root.find(EMOTES.equip).active) {
        emoteUi = { ...emoteUi, equipping: true };
        return void show(InventoryTab.Emotes, true).catch(failed);
      }
      if (on.includes(page.root.find(EMOTES.find)) && page.root.find(EMOTES.find).active) {
        remember(scene);
        return nav.push((n) => itemFindScreen(n, sel.id));
      }
    }
    const at = emoteAt(page, on);
    if (emoteUi.equipping && sel) {
      const target = at === null ? undefined : scene.emotes[at];
      if (target && target.deckSlot >= 0) return void saveEmote(target.deckSlot, sel.id).catch(failed);
      emoteUi = { selected: null, equipping: false }; // anything else leaves the equip mode
      return void show(InventoryTab.Emotes, true).catch(failed);
    }
    emoteUi = { selected: at !== null && scene.emotes[at]?.id ? at : null, equipping: false };
    void show(InventoryTab.Emotes, true).catch(failed);
  };

  view.onPointer({
    drag: (dy) => scrollBy(-dy), // the content follows the pointer
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tabs, page, hud, popup] = scene.trees;
      if (pinPopup.tap(x, y)) return;
      if (picked !== null) {
        const on = view.hitsIn(3, x, y);
        const option = optionAt(popup, on);
        if (option) {
          picked = { ...picked, [option.column]: option.index };
          scene.showPopup(picked);
        } else if (tappedOutside(on, popup.root.find(POPUP.scrim), popup.root.find(POPUP.window)) || on.includes(popup.root.find(POPUP.close))) {
          // closing shows the list for the options checked
          const was = choiceOf(scene.tab);
          const now = picked;
          picked = null;
          setActive(popup.root, false);
          if (now.filter !== was.filter || now.sort !== was.sort) {
            choices.set(scene.tab, now);
            return void show(scene.tab).catch(failed);
          }
        } else return;
        view.draw(); // now: the next tap hits what this one changed
        return publish();
      }
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const tab = tabAt(tabs, view.hitsIn(0, x, y));
      if (tab !== null) {
        if (tab === scene.tab) return;
        if (tab === InventoryTab.Pins) {
          void session
            .player()
            .then(async (p) => {
              if (featureUnlocked(p, featureId("PINS"))) return show(tab);
              const gd = await session.gamedata("lockableFeatures");
              refuse(nav.session.assets, view, session.loc.t(lockedMessageKey(gd, p, "PINS")), "default");
            })
            .catch(failed);
          return;
        }
        emoteUi = { selected: null, equipping: false };
        return void show(tab).catch(failed);
      }
      if (scene.tab === InventoryTab.Emotes) return tapEmotes(scene, x, y);
      const onPage = view.hitsIn(1, x, y);
      const filterButton = scene.tab === InventoryTab.Pins ? PINS.filterButton : INVENTORY.filterButton;
      if (onPage.includes(page.root.find(filterButton))) {
        picked = { ...choiceOf(scene.tab) };
        scene.showPopup(picked);
        setActive(popup.root, true);
        view.draw();
        return publish();
      }
      if (scene.tab === InventoryTab.Characters) {
        const i = page.root.find(INVENTORY.content).children.findIndex((item) => onPage.includes(item));
        if (scene.cards[i]) {
          remember(scene);
          nav.push((options.unit ?? nav.unit)(scene.cards.map((c) => c.definitionId), i));
        }
      } else if (scene.tab === InventoryTab.Pins) {
        const i = page.root.find(PINS.content).children.findIndex((item) => onPage.includes(item));
        const pin = scene.pins[i];
        if (pin) void pinPopup.show(pin).catch(failed);
      } else if (scene.tab === InventoryTab.Spells) {
        const i = page.root.find(SPELL_LIST.content).children.findIndex((item) => onPage.includes(item));
        if (scene.spells[i] !== undefined) {
          remember(scene);
          nav.push((n) => spellUpgradeScreen(n, scene.spells, i));
        }
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopHud();
      alerts.dispose();
      view.dispose();
      delete window.__arcaneRoster;
    },
  };
}
