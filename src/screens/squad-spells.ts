// The squad select's spell rules: which spells a battle lets in (the rest are listed as ineligible), how many spell
// slots can be filled, when a spell picked is no longer eligible for the squad, and how a pick changes the squad's
// spells (a spell already in another slot swaps places with the one it replaces).
import type { Gamedata, Row } from "../content/gamedata";
import type { Spell } from "../gen/serverproto_pb";
import { MAX_SPELLS } from "./campaign-data";
import { requiredSpellFilters } from "./required-filters";

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);

function restrictionRow(gd: Gamedata, restriction: number): Row | undefined {
  return restriction ? gd.byId("battleRestriction").get(restriction) : undefined;
}

/** a spell against a filter: its level, and a category the filter names (none named: any) */
function passes(gd: Gamedata, spell: Spell, f: Row): boolean {
  if (spell.level < BigInt(Number(f.level ?? 0))) return false;
  const cats = nums(f.categories);
  return !cats.length || nums(gd.byId("spell").get(Number(spell.definitionId))?.categories).some((c) => cats.includes(c));
}

/** the restriction's own spell filter: a spell it names passes; with "only the required spells", nothing else does */
function passesOwnFilter(gd: Gamedata, r: Row, spell: Spell): boolean {
  if (nums((r.squadRequirement as Row | undefined)?.spells).includes(Number(spell.definitionId))) return true;
  if (r.onlyRequiredSpellsAllowed) return false;
  return passes(gd, spell, (r.spellFilter as Row | undefined) ?? {});
}

/** the restriction's "so many spells like this" requirements */
const requiredFilters = (r: Row) => requiredSpellFilters(r.squadRequirement as Row | undefined);

/** Whether the battle lets `spell` into a squad at all: its own filter, or one of the kinds it asks a number of. */
export function spellAllowed(gd: Gamedata, restriction: number, spell: Spell): boolean {
  const r = restrictionRow(gd, restriction);
  if (!r) return true;
  return passesOwnFilter(gd, r, spell) || requiredFilters(r).some((f) => passes(gd, spell, f.filter));
}

/**
 * Whether `spell`, allowed by the battle, can no longer join this squad (`squad`: its spells, `replaced` the one the
 * pick would take the place of): a member already (never); else, for each kind the restriction asks a number of, the
 * other members already make that number, the spell is of that kind and of no other kind asked, and the restriction's
 * own filter would not let it in; else, with a member in the squad, the restriction's own filter does not let it in.
 */
export function spellNoLongerEligible(gd: Gamedata, restriction: number, spell: Spell, replaced: Spell | undefined, squad: readonly Spell[]): boolean {
  const r = restrictionRow(gd, restriction);
  if (!r) return false;
  const others = squad.filter((s) => s !== replaced);
  if (others.some((s) => s.definitionId === spell.definitionId)) return false;
  const filters = requiredFilters(r);
  for (const [i, f] of filters.entries()) {
    const count = others.filter((s) => passes(gd, s, f.filter)).length;
    if (count < f.min || !passes(gd, spell, f.filter)) continue;
    if (filters.some((o, j) => j !== i && passes(gd, spell, o.filter))) continue;
    if (!passesOwnFilter(gd, r, spell)) return true;
  }
  return squad.length > 0 && !passesOwnFilter(gd, r, spell);
}

/**
 * How many spell slots the squad select lets the player fill: with fewer spells owned than slots, the spells owned
 * (none owned: no slot); else the spells that can join, at least 1 and at most the slots.
 */
export function spellSlotLimit(owned: number, assignable: number): number {
  return owned < MAX_SPELLS ? owned : Math.min(MAX_SPELLS, Math.max(1, assignable));
}

/** The alert a tap on a spell slot past the limit says: the restriction names its own spells only, or no spell is left. */
export function noSpellKey(gd: Gamedata, restriction: number): string {
  return restrictionRow(gd, restriction)?.onlyRequiredSpellsAllowed ? "SQUAD_SELECT_NO_AVAILABLE_SPELL_BATTLE_RESTRICTION" : "SQUAD_SELECT_NO_AVAILABLE_SPELL";
}

/** what a tap on a spell in the spell list does */
export type SpellPick =
  /** the slot's own spell: nothing changes, the list closes */
  | { kind: "same" }
  /** the list stays open and the alert says `key` (the default look) */
  | { kind: "refuse"; key: "SQUAD_SELECT_SPELL_INELIGIBLE" | "SQUAD_SELECT_SPELL_NO_LONGER_ELIGIBLE" }
  /** the squad takes these spells, the list closes */
  | { kind: "pick"; spells: bigint[] };

export interface SpellPickInput {
  gd: Gamedata;
  restriction: number;
  /** the player's spells by definition id */
  owned: ReadonlyMap<bigint, Spell>;
  /** the battle lets these in only as ineligible (listed after the others, refused when tapped) */
  ineligible: ReadonlySet<bigint>;
  /** the squad's spells, in slot order */
  squad: readonly bigint[];
  /** the slot the list was opened for */
  slot: number;
}

/**
 * A tap on `picked` in the spell list opened for `slot`: the slot's own spell changes nothing; an ineligible spell, or
 * one the squad has made no longer eligible, is refused; else the spell goes into the slot, and when it was in the
 * other slot, the slot's former spell (if any) takes its place there.
 */
export function pickSpell(input: SpellPickInput, picked: bigint): SpellPick {
  const { gd, restriction, owned, squad, slot } = input;
  const current = squad[slot];
  if (current === picked) return { kind: "same" };
  if (input.ineligible.has(picked)) return { kind: "refuse", key: "SQUAD_SELECT_SPELL_INELIGIBLE" };
  const spell = owned.get(picked);
  if (!spell) return { kind: "same" };
  const members = squad.flatMap((id) => owned.get(id) ?? []);
  if (spellNoLongerEligible(gd, restriction, spell, current === undefined ? undefined : owned.get(current), members)) return { kind: "refuse", key: "SQUAD_SELECT_SPELL_NO_LONGER_ELIGIBLE" };
  const slots: (bigint | undefined)[] = Array.from({ length: MAX_SPELLS }, (_, i) => squad[i]);
  const was = slots.indexOf(picked);
  if (was >= 0) slots[was] = current;
  slots[Math.min(slot, MAX_SPELLS - 1)] = picked;
  return { kind: "pick", spells: slots.filter((id): id is bigint => id !== undefined) };
}
