// The collection's EMOTES tab (ui_view_emoteinventoryview): the player's emote deck (five slots, the first row, under
// "CURRENT DECK"), then every other emote shown in the inventory or owned, owned ones first, then by name; five to a
// row. An emote not owned shows in the not-owned colour. Tapping an emote selects it: the selected widget shows it
// with EQUIP (owned, not in the deck) or FIND (not owned). EQUIP enters the equip mode: the help text asks for a deck
// slot; tapping a deck slot puts the emote there and sends the whole deck (equip_emote) once; tapping anything else
// leaves the equip mode. Opening the tab clears the new-emote marks of the emotes it shows.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { create } from "@bufbuild/protobuf";
import { EquipEmoteRequestSchema, EquipEmoteResponseSchema, type Player } from "../gen/serverproto_pb";
import type { PlayerChange } from "../player-change";
import { LIGHT_SCRIM_AT_ONCE, sendOnce, type RequestOwner } from "../server-requests";
import { setBadgeContext } from "../badges/apply";
import { setActive, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { templateOf } from "./collection-bindings";
import type { Owned } from "./unit-upgrades";

export const EMOTE_VIEW = "ui_view_emoteinventoryview";
/** how many emotes the deck holds and a row shows */
export const DECK_SIZE = 5;

const VIEWPORT = "Overlay Canvas/Emote Scroll View Canvas/Scroll View/Viewport";
export const EMOTES = {
  viewport: VIEWPORT,
  content: `${VIEWPORT}/Content`,
  /** a tap here (outside the emotes) leaves the equip mode */
  cancel: `${VIEWPORT}/Drag Handler`,
  selected: `${VIEWPORT}/Selected Emote`,
  selectedIcon: `${VIEWPORT}/Selected Emote/Icon`,
  equip: `${VIEWPORT}/Selected Emote/StandardButton`,
  find: `${VIEWPORT}/Selected Emote/FindButton`,
  help: `${VIEWPORT}/Equip Help Text`,
} as const;
export const ROW_TEMPLATE = "Emote Row";
export const ROW = { deck: "Deck Background", list: "Emote List" } as const;
export const ITEM = { emote: "Emote", badge: "Badge" } as const;

/** the emote item's owned / not-owned colours: its own colour fields */
function emoteColors(item: UiNode): { owned: Rgba | undefined; notOwned: Rgba | undefined } {
  const c = item.components.find((x) => x.colorRefs?._ownedColor)?.colorRefs ?? {};
  return { owned: c._ownedColor, notOwned: c._notOwnedColor };
}

/** One place of the list: a deck slot (`deckSlot` ≥ 0) or an emote of the inventory. */
export interface EmoteSlot {
  /** the emote item (0: an empty deck slot) */
  id: number;
  icon: string;
  owned: boolean;
  deckSlot: number;
}

const isEmote = (r: Row) => r.type === "EMOTE" && r.subData_type === "EmoteSubData";
const shownInInventory = (r: Row) => Boolean((r.subData as Row | undefined)?.showInInventory);

/** The tab's places: the deck's five slots, then the other emotes shown (in the inventory or owned) in order. */
export function emoteSlots(gd: Gamedata, player: Player, owned: Owned, loc: Loc): EmoteSlot[] {
  const items = gd.byId("inventoryItem");
  const deck = Array.from({ length: DECK_SIZE }, (_, i) => Number(player.emoteDeck[i] ?? 0n));
  const inDeck = new Set(deck.filter((d) => d !== 0));
  const slot = (id: number, deckSlot: number): EmoteSlot => ({ id, icon: String(items.get(id)?.icon ?? ""), owned: id !== 0 && owned(id) > 0, deckSlot });
  const name = (r: Row) => loc.t(String(r.nameKey ?? ""));
  const rest = gd
    .table("inventoryItem")
    .filter((r) => isEmote(r) && !inDeck.has(Number(r.id)) && (shownInInventory(r) || owned(Number(r.id)) > 0))
    .sort((a, b) => {
      const ao = owned(Number(a.id)) > 0;
      const bo = owned(Number(b.id)) > 0;
      return ao !== bo ? (ao ? -1 : 1) : name(a).localeCompare(name(b));
    });
  return [...deck.map((id, i) => slot(id, i)), ...rest.map((r) => slot(Number(r.id), -1))];
}

/** The tab's state besides the list: the selected emote (its place) and whether the equip mode is on. */
export interface EmoteUi {
  selected: number | null;
  equipping: boolean;
}

/** Fills the view: the rows (the deck's row with its header), the selected widget, the help text. */
export function bindEmotes(view: UiTree, slots: readonly EmoteSlot[], ui: EmoteUi, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const template = templateOf(view, EMOTES.content, ROW_TEMPLATE);
  const rows: UiNode[] = [];
  for (let start = 0; start < slots.length; start += DECK_SIZE) {
    const row = template.clone();
    setActive(row, true);
    setActive(row.find(ROW.deck), start === 0);
    const list = row.find(ROW.list);
    const itemTemplate = list.children[0]!;
    list.children = slots.slice(start, start + DECK_SIZE).map((s) => {
      const item = itemTemplate.clone();
      // an empty deck slot shows only while a slot is being chosen
      setActive(item, s.id !== 0 || ui.equipping);
      const emote = item.find(ITEM.emote);
      setTexture(emote, s.id ? icons.get(s.icon) : undefined);
      const img = emote.component("RawImage");
      const colors = emoteColors(item);
      const color = s.owned ? colors.owned : colors.notOwned;
      if (img && color) img.color = color;
      setBadgeContext(item.find(ITEM.badge), { id: BigInt(s.id) });
      return item;
    });
    rows.push(row);
  }
  root.find(EMOTES.content).children = rows;
  const sel = ui.selected === null ? undefined : slots[ui.selected];
  setActive(root.find(EMOTES.selected), sel !== undefined && sel.id !== 0);
  setActive(root.find(EMOTES.help), ui.equipping);
  if (sel && sel.id) {
    setTexture(root.find(EMOTES.selectedIcon), icons.get(sel.icon));
    setActive(root.find(EMOTES.equip), sel.owned && sel.deckSlot < 0 && !ui.equipping);
    setActive(root.find(EMOTES.find), !sel.owned);
  }
}

/** The place under a tap (the emote nodes hit), or null. */
export function emoteAt(view: UiTree, on: readonly UiNode[]): number | null {
  const rows = view.root.find(EMOTES.content).children;
  for (let r = 0; r < rows.length; r++) {
    const items = rows[r]!.find(ROW.list).children;
    const i = items.findIndex((it) => it.active && on.includes(it));
    if (i >= 0) return r * DECK_SIZE + i;
  }
  return null;
}

/** The deck after putting `emote` in `slot` (an emote already there elsewhere moves out of its old slot). */
export function deckWith(deck: readonly bigint[], slot: number, emote: number): bigint[] {
  const out = Array.from({ length: DECK_SIZE }, (_, i) => deck[i] ?? 0n).map((d) => (d === BigInt(emote) ? 0n : d));
  out[slot] = BigInt(emote);
  return out;
}

/**
 * Puts `emote` in the deck's `slot` and saves the deck (equip_emote), once at a time: the deck is built from the player
 * as it is when the request goes out and the saved deck reaches the player before the request counts as done. "busy"
 * when a deck save is out (nothing was sent).
 */
export async function equipEmote(
  session: RequestOwner & { player(): Promise<Player>; applyPlayer(change: PlayerChange): Promise<void> },
  slot: number,
  emote: number,
): Promise<"saved" | "busy"> {
  const got = await sendOnce(session, "equip emote", LIGHT_SCRIM_AT_ONCE, async (send) => {
    const deck = deckWith((await session.player()).emoteDeck, slot, emote);
    const res = await send.call("equip_emote", create(EquipEmoteRequestSchema, { emoteDeck: deck }), EquipEmoteResponseSchema);
    await session.applyPlayer({ emoteDeck: res.emoteDeck });
  });
  return got === "busy" ? "busy" : "saved";
}

/** What the tab shows (tests, the end-to-end hook). */
export function emoteTexts(view: UiTree): { deckHeader: string; deck: number; emotes: number; selected: boolean; equip: boolean; find: boolean; help: boolean } {
  const root = view.root;
  const rows = root.find(EMOTES.content).children;
  const shown = (r: UiNode | undefined) => (r ? r.find(ROW.list).children.filter((i) => i.active).length : 0);
  return {
    deckHeader: rows[0] ? textOf(rows[0].find(`${ROW.deck}/Header Text`)) : "",
    deck: shown(rows[0]),
    emotes: rows.slice(1).reduce((n, r) => n + shown(r), 0),
    selected: root.find(EMOTES.selected).active,
    equip: root.find(EMOTES.selected).active && root.find(EMOTES.equip).active,
    find: root.find(EMOTES.selected).active && root.find(EMOTES.find).active,
    help: root.find(EMOTES.help).active,
  };
}
