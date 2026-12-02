// What the squad select shows, bound onto ui_view_squadselectview: five unit slots (the view's slot archetype, copied
// into the unit container side by side), the two spell slots, the requirements of the battle, the deck power and
// BATTLE with its energy cost. The original stands each picked unit in its slot as a 3D model in the squad lobby
// (env_squad_select); until that is drawn, each filled slot shows the unit's card instead (a copy of the view's own
// unit list item, the one its opponent row uses). Paths start below the view's root and were read from the v29
// prefab (the opt-in real render applies them).
import { answerPointAt, type SquadTarget } from "./guide-targets";
import type { Loc } from "../content/loc";
import { plainRichText, shownRuns } from "../ui/draw";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, showTexture, type Hidden } from "./bind";
import { abbreviated } from "../ui/number-format";
import { bindCard, ITEM, type RosterCard, type RosterLook } from "./roster-bindings";

export const SQUAD_VIEW = "ui_view_squadselectview";

const O = "Overlay Canvas";
/** where the squad select's parts are in a squad view (the standard one: SQUAD; a mode's own view has its own) */
export interface SquadPaths {
  units: string;
  spells: string;
  spellsLabel: string;
  /** none: the view lists no requirements */
  requirements: string | null;
  clear: string;
  battle: string;
  battleText: string;
  battleCost: string;
  battleCostImage: string;
  /** the button that takes BATTLE's place when the squad is only set (a defense), and its label; none: the view has none */
  setSquad?: string;
  setSquadText?: string;
  power: string;
  /** SAVED TEAMS (opens the saved teams popup) */
  saved: string;
  savedText: string;
  card: string;
}

export const SQUAD = {
  /** holds the unit slots: the slot archetype ("Unit Slot") is its only child in the prefab */
  units: `${O}/Unit Container`,
  /** the spell slots ("Spell Slot", "Spell Slot 2") with the SPELLS banner */
  spells: `${O}/Spell Container`,
  spellsLabel: `${O}/Spell Container/Spells Label`,
  requirements: `${O}/Required Units Container/Required Units Label`,
  /** removes every unit and spell from the squad */
  clear: `${O}/Clear Button`,
  battle: `${O}/Battle Button`,
  battleText: `${O}/Battle Button/Text`,
  battleCost: `${O}/Battle Button/Cost Text`,
  battleCostImage: `${O}/Battle Button/Cost Text/Cost Image`,
  setSquad: `${O}/Set Squad button`,
  setSquadText: `${O}/Set Squad button/Text`,
  power: `${O}/Squad Power Label`,
  saved: `${O}/Saved Squads Button`,
  savedText: `${O}/Saved Squads Button/Text`,
  /** the unit list item a filled slot shows (taken from the opponent row before that row is hidden) */
  card: `${O}/Opponent Container/Units And Spells/UnitListItemV2`,
} as const satisfies SquadPaths;
/** the view's fields naming its bolster effects (nodes kept switched off under the view), put on a squad raised to its best */
export const SQUAD_BOLSTER_FIELDS = ["_serializedFields.BolsterLighteningVfx", "_serializedFields.BolsterAuraVfx"] as const;
export const SQUAD_HIDDEN: readonly Hidden[] = [
  { path: `${O}/Opponent Container`, why: "the opponent row is for PvP; a campaign battle has none" },
  { path: `${O}/Unit Count`, why: "the unit count badge is not shown in the original's campaign and event squad selects (measured)" },
];

/** below each unit slot */
export const SLOT = {
  leader: "Side Container/Leader Container",
  leaderSelected: "Side Container/Leader Container/Select Leader Button/Leader Selected Container",
  abilityDisabled: "Side Container/Leader Container/Select Leader Button/AbilityDisabledIcon",
  info: "Side Container/Info Button",
  health: "Side Container/Health Bar",
  spinner: "Spinner",
  /** the stand-in card put into a filled slot */
  card: "Card",
} as const;

/** below each spell slot's SpellListItem */
export const SPELL_ITEM = {
  icon: "Spell Icon",
  level: "Level Label Number (1)",
  hidden: [
    { path: "Selected", why: "the check mark is the spell picker's" },
    { path: "Active Bonus Container", why: "spell bonuses show only in an event's squad select" },
    { path: "Ineligible Container", why: "eligibility marks are the picker's" },
    { path: "Required Container", why: "no campaign battle requires a spell" },
  ] satisfies Hidden[] as readonly Hidden[],
} as const;

export interface SpellCard {
  definitionId: bigint;
  level: number;
  /** gamedata icon */
  icon: string;
}

/** a squad slot's leader mark: none, the mark, or the mark with its disabled icon (the ability does not work in this mode) */
export type LeaderMark = "none" | "active" | "excluded";

export interface SquadData {
  /** MAX_SQUAD entries, null for an empty slot */
  units: (RosterCard | null)[];
  leader: bigint;
  /** each slot's leader mark (squad-select.ts leaderMark) */
  leaderMarks: LeaderMark[];
  /** MAX_SPELLS entries, null for an empty slot */
  spells: (SpellCard | null)[];
  /** the requirements text, rich text as the game writes it (its counts and named units coloured as met or not; empty:
   *  the requirements panel hides) */
  requirements: string;
  /** units' and spells' power together */
  power: bigint;
  /** BATTLE's cost: the node's energy, if any */
  energy: { count: number; icon: string } | null;
  /** the squad is only set (a defense): SET shows in place of BATTLE */
  setting?: true;
}

/** Rich text as plain text (plainRichText) without its trailing line breaks: each requirement keeps its own line. */
export function plainText(s: string): string {
  return plainRichText(s).replace(/\n+$/, "");
}

/** a label's runs drawn in a colour of their own (a colour tag), with that colour as #RRGGBB */
function colouredRuns(label: UiNode): { text: string; color: string }[] {
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0").toUpperCase();
  return shownRuns(label.component("Text")!).flatMap((r) => (r.color && r.text.trim() ? [{ text: r.text, color: `#${hex(r.color[0])}${hex(r.color[1])}${hex(r.color[2])}` }] : []));
}

/** A spell slot's SpellListItem (named "SpellListItem", "SpellListItem (1)", … per slot). */
function spellItem(slot: UiNode): UiNode {
  const item = slot.children.find((c) => c.name.startsWith("SpellListItem"));
  if (!item) throw new Error(`${slot.name}: no SpellListItem`);
  return item;
}
/** the spell slots, in order */
export function spellSlots(view: UiTree, paths: SquadPaths = SQUAD): UiNode[] {
  return view.root.find(paths.spells).children.filter((c) => c.name.startsWith("Spell Slot"));
}

export function applySquadBindings(
  view: UiTree,
  data: SquadData,
  loc: Loc,
  look: RosterLook,
  icons: ReadonlyMap<string, ImageRef>,
  paths: SquadPaths = SQUAD,
  hidden: readonly Hidden[] = SQUAD_HIDDEN,
): void {
  const root = view.root;
  setText(root.find(paths.spellsLabel), loc.t("SQUAD_SELECT_SPELLS"));
  setText(root.find(paths.battleText), loc.t("SQUAD_SELECT_BATTLE"));
  if (paths.setSquad) {
    setActive(root.find(paths.battle), !data.setting);
    setActive(root.find(paths.setSquad), !!data.setting);
    if (paths.setSquadText) setText(root.find(paths.setSquadText), loc.t("SQUAD_SELECT_SET_SQUAD"));
  }
  setText(root.find(paths.savedText), loc.t("SAVED_SQUADS_BUTTON"));
  if (paths.requirements) {
    // the label's container is the panel: hidden without requirements
    setActive(root.find(paths.requirements.slice(0, paths.requirements.lastIndexOf("/"))), data.requirements !== "");
    setText(root.find(paths.requirements), data.requirements);
  }
  setText(root.find(paths.power), loc.t("SQUAD_SELECT_SQUAD_POWER", abbreviated(data.power)));
  setActive(root.find(paths.battleCost), data.energy !== null);
  if (data.energy) {
    setText(root.find(paths.battleCost), String(data.energy.count));
    showTexture(root.find(paths.battleCostImage), icons.get(data.energy.icon));
  }

  // the stand-in card, taken before its row is hidden
  const card = root.find(paths.card).clone();
  card.name = SLOT.card;
  // centred in its slot at full size (the opponent row shows it at 0.55)
  if (card.rect) card.rect = { anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: card.rect.sizeDelta };
  card.scale = { x: 1, y: 1 };
  hide(root, hidden);

  const container = root.find(paths.units);
  const archetype = container.children[0];
  if (!archetype) throw new Error(`${view.bundle}: ${paths.units} has no unit slot`);
  container.children = data.units.map((unit, i) => {
    const slot = archetype.clone();
    setActive(slot, true);
    // the slot's canvas group starts transparent: the original fades each slot in (a tween) when the view opens
    const group = slot.component("CanvasGroup");
    if (group) group.alpha = 1;
    // side by side across the container (the original places them on the lobby's 3D spots)
    if (slot.rect) {
      const x = (i + 0.5) / data.units.length;
      slot.rect.anchorMin = { x, y: slot.rect.anchorMin.y };
      slot.rect.anchorMax = { x, y: slot.rect.anchorMax.y };
      slot.rect.anchoredPosition = { x: 0, y: slot.rect.anchoredPosition.y };
    }
    for (const p of [SLOT.health, SLOT.spinner]) setActive(slot.find(p), false);
    // the stats button with a unit in the slot; the leader mark for a unit with an unlocked leader ability (its
    // disabled icon when the ability does not work in this mode), selected on the squad's leader
    setActive(slot.find(SLOT.info), unit !== null);
    const mark = unit === null ? "none" : (data.leaderMarks[i] ?? "none");
    setActive(slot.find(SLOT.leader), mark !== "none");
    setActive(slot.find(SLOT.abilityDisabled), mark === "excluded");
    setActive(slot.find(SLOT.leaderSelected), unit !== null && unit.definitionId === data.leader);
    if (unit?.health !== undefined) {
      // the unit's kept health (towers) on the slot's own bar
      setActive(slot.find(SLOT.health), true);
      const fill = slot.find(`${SLOT.health}/Fill`).component("Image");
      if (fill) {
        fill.fillAmount = unit.health;
        fill.color = look.healthColor(unit.health);
      }
    }
    if (unit) {
      const c = card.clone();
      setActive(c, true);
      bindCard(c, unit, look, icons);
      slot.children.unshift(c); // under the side container
    }
    return slot;
  });

  spellSlots(view, paths).forEach((slot, i) => {
    const spell = data.spells[i] ?? null;
    setActive(slot.find("Add Icon Parent"), spell === null);
    const item = spellItem(slot);
    setActive(item, spell !== null);
    // the slot's info button (the spell's details) shows with a spell in the slot
    for (const info of slot.children.filter((c) => c.name.startsWith("Info Button"))) setActive(info, spell !== null);
    if (!spell) return;
    showTexture(item.find(SPELL_ITEM.icon), icons.get(spell.icon));
    setText(item.find(SPELL_ITEM.level), String(spell.level));
    hide(item, SPELL_ITEM.hidden);
  });
  answerPointAt(view, "SquadSelectView", (t) => squadTarget(view, t, paths));
}

/**
 * The slot a guide step names on the squad select, as the bound view shows it: the first enabled unit slot without a
 * unit; the first spell slot without a spell whose unit slot is enabled; the first unit slot with a unit that leads;
 * the health bar of the LAST unit slot with a unit whose bar shows (a tower's kept health).
 */
export function squadTarget(view: UiTree, t: SquadTarget, paths: SquadPaths = SQUAD): UiNode | undefined {
  const slots = view.root.find(paths.units).children;
  const filled = (slot: UiNode) => slot.children.some((c) => c.name === SLOT.card);
  switch (t.kind) {
    case "emptyUnitSlot":
      return slots.find((s) => s.active && !filled(s));
    case "leaderUnit":
      return slots.find((s) => filled(s) && s.find(SLOT.leader).active);
    case "healthBar": {
      const slot = [...slots].reverse().find((s) => s.active && filled(s) && s.find(SLOT.health).active);
      return slot?.find(SLOT.health);
    }
    case "emptySpellSlot": {
      const slot = spellSlots(view, paths).find((s, i) => !spellItem(s).active && slots[i]?.active === true);
      return slot && (refNode(slot, slot, "_button") ?? slot); // the slot's button
    }
  }
}

/** What the squad select shows: read back for tests and the end-to-end hook. */
export function squadTexts(view: UiTree, paths: SquadPaths = SQUAD): {
  units: (string | null)[];
  leader: number;
  spells: (string | null)[];
  requirements: string;
  /** the requirements' coloured parts as drawn: each part's text and its colour (#RRGGBB) */
  requirementColors: { text: string; color: string }[];
  power: string;
  battle: string;
  cost: string;
} {
  const root = view.root;
  const slots = root.find(paths.units).children;
  return {
    units: slots.map((s) => {
      const c = s.children.find((n) => n.name === SLOT.card);
      return c ? textOf(c.find(ITEM.level)) : null;
    }),
    leader: slots.findIndex((s) => s.find(SLOT.leader).active && s.find(SLOT.leaderSelected).active),
    spells: spellSlots(view, paths).map((s) => {
      const item = spellItem(s);
      return item.active ? textOf(item.find(SPELL_ITEM.level)) : null;
    }),
    requirements: paths.requirements ? plainText(textOf(root.find(paths.requirements))) : "",
    requirementColors: paths.requirements ? colouredRuns(root.find(paths.requirements)) : [],
    power: textOf(root.find(paths.power)),
    // the label of the button that stands where BATTLE is: SET for a squad that is only set (a defense)
    battle: paths.setSquad && paths.setSquadText && root.find(paths.setSquad).active ? textOf(root.find(paths.setSquadText)) : textOf(root.find(paths.battleText)),
    cost: textOf(root.find(paths.battleCost)),
  };
}
