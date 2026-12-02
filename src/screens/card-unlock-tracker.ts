// The card unlock tracker popup (ui_view_cardunlocktrackerview) home opens on entry when cards became unlockable
// (card-unlocks.ts): the first unit waiting (else the first spell) as its card, the card's name in the unlock line and
// the title naming a unit or a spell. GO opens that unit's details or that spell's upgrade screen in its place; nothing
// else closes it (its close button is off and its prefab lists no close handler). Showing it takes the waiting cards (they are not shown again).
import type { Screen } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { tappedCloseHandler, within } from "../ui/hit";
import { locateIcons, setTexture } from "./bind";
import { CARD_UNLOCK_TABLES, waitingCardUnlocks } from "./card-unlocks";
import { popupView, type Nav } from "./nav";
import { ITEM, portraitOf, setRarity } from "./roster-bindings";
import { SPELL_CARD } from "./spell-collection";
import { unitDetailsScreen } from "./unit-details";
import { spellUpgradeScreen } from "./ability-upgrade";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** what the card unlock tracker shows, on pages opened with ?e2e */
    __arcaneCardUnlock?: { kind: "unit" | "spell"; id: number; name: string; title: string };
  }
}

export const CARD_UNLOCK_VIEW = "ui_view_cardunlocktrackerview";

const W = "Overlay Canvas/Window";
export const TRACKER = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  name: `${W}/Card Name`,
  title: `${W}/Banner/Title`,
  unit: `${W}/UnitListItem`,
  spell: `${W}/SpellListItem`,
  go: `${W}/Go Button`,
} as const;

/** the card the popup shows */
export type TrackedCard = { kind: "unit"; id: number } | { kind: "spell"; id: number };

/** Fills the popup for `card` (the unit card as a card not owned yet: level 1, its unlock rarity). */
export function bindTracker(view: UiTree, gd: Gamedata, card: TrackedCard, t: (key: string, ...a: string[]) => string, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const unit = card.kind === "unit";
  setActive(root.find(TRACKER.unit), unit);
  setActive(root.find(TRACKER.spell), !unit);
  const def: Row | undefined = gd.byId(unit ? "unit" : "spell").get(card.id);
  if (unit && def) {
    // this view's unit card has no gear colour, stone or health parts: a unit not owned shows its portrait, level 1 and
    // its unlock rarity, as a unit list item shows a unit definition
    const item = root.find(TRACKER.unit);
    setActive(item.find(ITEM.portrait), setTexture(item.find(ITEM.portrait), icons.get(portraitOf(def, 0n))));
    setText(item.find(ITEM.level), "1");
    setRarity(item.find(ITEM.stars), Math.max(1, Number(def.unlockRarity ?? 1)));
    setActive(item.find("Health Bar"), false);
    setActive(item.find("Dead Icon"), false);
  }
  if (!unit && def) {
    const item = root.find(TRACKER.spell);
    setActive(item.find(SPELL_CARD.icon), setTexture(item.find(SPELL_CARD.icon), icons.get(String(def.inventoryIcon ?? ""))));
    setText(item.find(SPELL_CARD.level), "1");
  }
  setText(root.find(TRACKER.name), t("CARD_UNLOCK_TRACKER_UNLOCK_TEXT", t(String(def?.nameKey ?? ""))));
  setText(root.find(TRACKER.title), t(unit ? "CARD_UNLOCK_TRACKER_TITLE" : "CARD_UNLOCK_TRACKER_TITLE_SPELL"));
}

interface TrackerScene extends Scene {
  trees: [UiTree];
  card: TrackedCard;
}

/** The tracker over home, taking the cards waiting now; nothing waiting: it closes at once. */
export const cardUnlockTracker = () => popupView((n: Nav) => cardUnlockTrackerScreen(n));

export function cardUnlockTrackerScreen(nav: Nav): Screen {
  const session = nav.session;
  const view = new ViewCanvas<TrackerScene>("card-unlock-tracker", "card unlock", true);
  view.run(
    async () => {
      const [gd, player, tree] = await Promise.all([session.gamedata(...CARD_UNLOCK_TABLES), session.player(), session.assets.prefab(CARD_UNLOCK_VIEW)]);
      const waiting = waitingCardUnlocks(session.cardUnlocks, player);
      // shown: the cards are taken
      session.cardUnlocks.units = [];
      session.cardUnlocks.spells = [];
      const card: TrackedCard | null = waiting.units[0] !== undefined ? { kind: "unit", id: waiting.units[0] } : waiting.spells[0] !== undefined ? { kind: "spell", id: waiting.spells[0] } : null;
      if (!card) throw new Error("no card to show");
      const def = gd.byId(card.kind).get(card.id);
      const icon = card.kind === "unit" ? (def ? portraitOf(def, 0n) : "") : String(def?.inventoryIcon ?? "");
      const icons = await locateIcons(session.assets, [icon].filter((n) => n.includes("/")));
      bindTracker(tree, gd, card, (k, ...a) => session.loc.t(k, ...a), icons);
      if (exposeForTests()) window.__arcaneCardUnlock = { kind: card.kind, id: card.id, name: textOf(tree.root.find(TRACKER.name)), title: textOf(tree.root.find(TRACKER.title)) };
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), card };
    },
    "the card unlock",
    (e) => {
      nav.log(e);
      nav.back();
    },
    () => view.draw(),
  );
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const hits = view.hits(x, y);
      if (within(root.find(TRACKER.go), hits)) {
        const c = scene.card;
        return nav.replace(c.kind === "unit" ? (n) => unitDetailsScreen(n, [BigInt(c.id)], 0) : (n) => spellUpgradeScreen(n, [BigInt(c.id)], 0));
      }
      if (tappedCloseHandler(scene.trees[0], hits)) nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneCardUnlock;
    },
  };
}
