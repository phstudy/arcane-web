// Saved teams, opened from the squad select's SAVED TEAMS button (feature SAVED_SQUADS; while it is locked the button
// says why instead): one row per slot, the free slots first and then the VIP slots (counts from the gamedata
// constants). A row shows the squad saved in its slot (its units with the leader marked, its spells), or nothing; the
// VIP slots carry the VIP mark. SELECT puts the saved squad into the squad select (only the units and spells the
// battle lets in, up to its slots) and closes the popup; SAVE stores the squad select's squad in the slot (asking
// first when the slot already holds a squad). A VIP slot of a player without VIP opens the store on the VIP offer.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player, PlayerSquadSelection } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, setTexture } from "./bind";
import { bindWarUnit } from "./club-war-bindings";
import type { RosterCard, RosterLook } from "./roster-bindings";
import type { Squad } from "./squad-target";

export const SAVED_SQUADS_VIEW = "ui_view_savedsquadspopupview";
/** the game mode the saved teams are kept under on the server (one squad selection per slot) */
export const SAVED_GAME_MODE = 11;
export const SAVED_FEATURE = "SAVED_SQUADS";

const W = "Overlay Canvas/Window";
export const SAVED = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  scroll: `${W}/Squads Scroll Rect`,
  viewport: `${W}/Squads Scroll Rect/Viewport`,
  content: `${W}/Squads Scroll Rect/Viewport/Content`,
  header: `${W}/Header`,
  close: `${W}/Close Button`,
} as const;
/** below each row */
export const ROW = {
  info: "Info Container",
  units: [1, 2, 3, 4, 5].map((i) => `Info Container/Unit ${i}`),
  spells: [1, 2].map((i) => `Info Container/Spell ${i}`),
  load: "Button Area/Load Button",
  loadText: "Button Area/Load Button/Text",
  save: "Button Area/Save Button",
  saveText: "Button Area/Save Button/Text",
  vip: "VIP",
  vipButton: "VIP/Vip Button",
} as const;
const SPELL = { icon: "Spell Icon", level: "Level Label Number (1)", selected: "Selected", bonus: "Active Bonus Container", ineligible: "No Longer Eligible Container" } as const;
const UNIT = { leader: "Leader Icon", health: "Health Bar", cooldown: "CooldownNode" } as const;

/** the free and the VIP slot counts (gamedata constants) */
export function savedSlotCounts(gd: Gamedata): { free: number; vip: number } {
  const c = gd.single("constants");
  return { free: Number(c.savedSquadsFreeCount ?? 0), vip: Number(c.savedSquadsVipCount ?? 0) };
}

export interface SavedRow {
  slot: number;
  /** a slot past the free ones: it carries the VIP mark */
  vipSlot: boolean;
  /** the squad kept in the slot; null: none */
  squad: PlayerSquadSelection | null;
}

/** One row per slot, the free ones first. */
export function savedRows(gd: Gamedata, player: Pick<Player, "squadSelections">): SavedRow[] {
  const { free, vip } = savedSlotCounts(gd);
  return Array.from({ length: free + vip }, (_, slot) => ({
    slot,
    vipSlot: slot >= free,
    squad: player.squadSelections.find((s) => s.gameMode === SAVED_GAME_MODE && Number(s.slot) === slot) ?? null,
  }));
}

export type SavedButton = "load" | "save" | "vip";
export type SavedTap =
  | { kind: "store"; item: bigint }
  | { kind: "load"; slot: number }
  | { kind: "save"; slot: number }
  /** the slot holds a squad: ask before replacing it */
  | { kind: "confirm"; slot: number };

/** What a row's button does: any button of a VIP slot without VIP (and the VIP mark itself) leads to the store. */
export function savedTap(gd: Gamedata, button: SavedButton, row: SavedRow, vip: boolean): SavedTap {
  const kind = row.vipSlot && !vip ? "vip" : button;
  if (kind === "vip") return { kind: "store", item: vipStoreItem(gd) };
  if (kind === "load") return { kind: "load", slot: row.slot };
  const held = row.squad && (row.squad.unitIds.length > 0 || row.squad.spellIds.length > 0);
  return { kind: held ? "confirm" : "save", slot: row.slot };
}

/** the store item the VIP offer deep-links to (gamedata vipPerks) */
export function vipStoreItem(gd: Gamedata): bigint {
  const perks = gd.table("vipPerks")[0];
  return BigInt(Number(perks?.upgradePreviewDeepLinkStoreDefId ?? 0));
}

/**
 * The squad select's squad after SELECT: the saved units in order, each only if the battle lets it in (`units`:
 * the ones it lets in), up to `maxUnits`; the saved spells the same way, up to `maxSpells`. The saved leader stays
 * the leader when it came in; otherwise the first unit leads.
 */
export function loadedSquad(saved: PlayerSquadSelection | null, units: ReadonlySet<bigint>, spells: ReadonlySet<bigint>, maxUnits: number, maxSpells: number): Squad {
  if (!saved) return { units: [], spells: [], leader: 0n };
  const picked = saved.unitIds.slice(0, maxUnits).filter((id) => units.has(id));
  const pickedSpells = saved.spellIds.slice(0, maxSpells).filter((id) => spells.has(id));
  return { units: picked, spells: pickedSpells, leader: picked.includes(saved.leaderUnitId) ? saved.leaderUnitId : (picked[0] ?? 0n) };
}

export interface SavedData {
  rows: SavedRow[];
  /** every owned unit's card (a saved squad may hold units this battle does not let in) */
  cards: ReadonlyMap<bigint, RosterCard>;
  spells: ReadonlyMap<bigint, { icon: string; level: number }>;
  /** spells the mode no longer lets in (used earlier in the mode): marked NO LONGER ELIGIBLE */
  excludedSpells?: ReadonlySet<bigint>;
}

/** Binds the popup: the header, then one copy of the row per slot. */
export function applySavedSquadsBindings(view: UiTree, data: SavedData, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(SAVED.header), loc.t("SAVED_SQUADS_POPUP_HEADER"));
  const template = listItemIn(view, SAVED.scroll);
  root.find(SAVED.content).children = data.rows.map((row) => {
    const item = template.clone();
    bindRow(item, row, data, loc, look, icons);
    return item;
  });
}

function bindRow(item: UiNode, row: SavedRow, data: SavedData, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(item.find(ROW.vip), row.vipSlot);
  setText(item.find(ROW.loadText), loc.t("SAVED_SQUADS_POPUP_LOAD_BUTTON"));
  setText(item.find(ROW.saveText), loc.t("SAVED_SQUADS_POPUP_SAVE_BUTTON"));
  const sq = row.squad;
  setActive(item.find(ROW.info), !!sq);
  if (!sq) return;
  ROW.units.forEach((p, i) => {
    const node = item.find(p);
    const id = sq.unitIds[i];
    const card = id !== undefined ? data.cards.get(id) : undefined;
    setActive(node, !!card);
    if (!card) return;
    bindWarUnit(node, card, look, icons);
    setActive(node.find(UNIT.leader), sq.leaderUnitId === id);
    setActive(node.find(UNIT.health), card.health !== undefined);
    setActive(node.find(UNIT.cooldown), false);
  });
  ROW.spells.forEach((p, i) => {
    const node = item.find(p);
    const id = sq.spellIds[i];
    const spell = id !== undefined ? data.spells.get(id) : undefined;
    setActive(node, !!spell);
    if (!spell || id === undefined) return;
    const icon = node.find(SPELL.icon);
    setActive(icon, setTexture(icon, icons.get(spell.icon)));
    setText(node.find(SPELL.level), String(spell.level));
    setActive(node.find(SPELL.selected), false);
    setActive(node.find(SPELL.bonus), false);
    setActive(node.find(SPELL.ineligible), !!data.excludedSpells?.has(id));
  });
}

/** The row and button a tap hit (the popup's hit list), or null. */
export function savedButtonAt(view: UiTree, on: readonly UiNode[]): { index: number; button: SavedButton } | null {
  const rows = view.root.find(SAVED.content).children;
  for (let index = 0; index < rows.length; index++) {
    const r = rows[index]!;
    if (on.includes(r.find(ROW.load))) return { index, button: "load" };
    if (on.includes(r.find(ROW.save))) return { index, button: "save" };
    if (on.includes(r.find(ROW.vipButton)) && r.find(ROW.vip).active) return { index, button: "vip" };
  }
  return null;
}

/** what the popup shows, for tests */
export function savedTexts(view: UiTree): { header: string; rows: { vip: boolean; units: number; spells: number; leader: number; load: string; save: string }[] } {
  const root = view.root;
  return {
    header: textOf(root.find(SAVED.header)),
    rows: root.find(SAVED.content).children.map((r) => {
      const info = r.find(ROW.info).active;
      const units = ROW.units.map((p) => r.find(p));
      return {
        vip: r.find(ROW.vip).active,
        units: info ? units.filter((u) => u.active).length : 0,
        spells: info ? ROW.spells.filter((p) => r.find(p).active).length : 0,
        leader: info ? units.findIndex((u) => u.active && u.find(UNIT.leader).active) : -1,
        load: textOf(r.find(ROW.loadText)),
        save: textOf(r.find(ROW.saveText)),
      };
    }),
  };
}
