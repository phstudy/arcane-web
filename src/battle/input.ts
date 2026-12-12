// The player's input as battle messages, with the original's rules:
// - the hand (unit cards and spells) is usable only during one of the player's own units' turns, with auto battle
//   off and nothing playing out;
// - an enemy is picked beforehand: a reticle starts on the first valid enemy, a tap on an enemy moves it (allowed on
//   the player's turn, or any time with auto battle on), and it moves on when its unit dies; a valid enemy is alive,
//   targetable, taunting while any enemy taunts, and not stealthed unless every enemy is; a tap on an enemy that is
//   not valid says why (the taunting enemies are pinged, or the target is stealthed / in stasis);
// - a card checks first (not enough spell charge, unit ability still charging, caster silenced, busy) and says why
//   instead of sending anything;
// - an ally ability waits for a tap on a valid unit; an enemy, self or untargeted ability casts at once at the
//   reticle's enemy; a summon waits for a spawn point; tapping the waiting card again cancels;
// - a cast the socket cannot send (reconnecting) is not kept for later: its card is dropped and the tap says so.
import type { BattleLib_Bootstrap_Ability } from "../gen/serverproto_pb";
import { battleUnits } from "./effect-visuals";
import type { PlayerMessage } from "./socket";
import type { BattleState, BattleUnit, Card } from "./state";

/** BattleLib source types of a card */
export const SOURCE_UNIT = 1;
export const SOURCE_SPELL = 2;
const SILENCED = 1;

/** The bootstrap ability behind a card: the caster's (by its bootstrap unit), or the player's spell. */
export function abilityOf(state: BattleState, card: Pick<Card, "sourceType" | "sourceId" | "abilityId">): BattleLib_Bootstrap_Ability | undefined {
  const b = state.init.bootstrap;
  if (!b) return undefined;
  if (card.sourceType === SOURCE_SPELL) {
    const me = b.players.find((p) => p.playerId === state.playerId);
    return me?.spells.find((s) => s.ability?.id === card.abilityId)?.ability ?? me?.spells[card.sourceId]?.ability;
  }
  const caster = state.units.get(card.sourceId);
  if (!caster) return undefined;
  for (const p of b.players)
    for (const sq of p.squads)
      for (const u of sq.units) if (u.bootstrapUniqueId === caster.bootstrapId) return u.abilities.find((a) => a.id === card.abilityId);
  return undefined;
}

/** The units a card may be cast on (living, shown), by its ability's target flags; empty: it takes no target. */
export function targetsOf(state: BattleState, card: Card): number[] {
  const a = abilityOf(state, card);
  if (!a) return [];
  const casterId = card.sourceType === SOURCE_UNIT ? card.sourceId : null;
  const out: number[] = [];
  for (const u of state.units.values()) {
    if (!u.alive || !u.visible) continue;
    const mine = u.team === state.team;
    if ((a.targetEnemy && !mine) || (a.targetAlly && mine) || (a.targetSelf && u.id === casterId)) out.push(u.id);
  }
  return out.sort((x, y) => x - y);
}

export function castMessage(card: Pick<Card, "sourceType" | "sourceId" | "abilityId">, target: number, spawnIndex = 0): PlayerMessage {
  return { casts: [{ sourceType: card.sourceType, sourceId: card.sourceId, abilityId: card.abilityId, targetUnit: target, spawnIndex }] };
}

export const autoBattleMessage = (enabled: boolean): PlayerMessage => ({ autoBattle: { enabled } });

const sameCard = (a: Card, b: Card) => a.sourceType === b.sourceType && a.sourceId === b.sourceId && a.abilityId === b.abilityId;

/** "notSent": the cast could not go out (the socket is down, reconnecting); its card is dropped */
export type CardTap = "cast" | "notSent" | "aim" | "spawn" | "cancel" | "ignored" | "hidden" | "notEnoughMana" | "onCooldown" | "silenced" | "busy" | "noTarget";
export type UnitTap = "cast" | "notSent" | "target" | "ignored" | "opponentTurn";

/** the effect icon types the targeting rules read */
const EFFECT_STEALTH = 29;
const EFFECT_STASIS = 40;
const EFFECTS_TAUNT = [31, 70];

const hasEffect = (u: BattleUnit, type: number) => u.effects.some((e) => e.iconType === type);
/** hidden from targeting: stealthed or in stasis */
export const isStealthed = (u: BattleUnit): boolean => hasEffect(u, EFFECT_STEALTH) || hasEffect(u, EFFECT_STASIS);
export const isTaunting = (u: BattleUnit): boolean => !isStealthed(u) && EFFECTS_TAUNT.some((t) => hasEffect(u, t));

/** the bootstrap unit a battle unit came from (a summoned one's, a unit or spell adds: by its definition), if any */
function bootstrapUnitOf(state: BattleState, u: BattleUnit) {
  const b = state.init.bootstrap;
  if (!b) return undefined;
  const squads = new Set(b.players.flatMap((p) => p.squads.flatMap((sq) => sq.units)));
  if (u.bootstrapId !== 0) return [...squads].find((bu) => bu.bootstrapUniqueId === u.bootstrapId);
  return battleUnits(b).find((bu) => !squads.has(bu) && bu.definitionId === u.definitionId);
}

/** why a tapped enemy cannot be the target: the taunting enemies to attack instead, or it is stealthed / in stasis */
export type TargetProblem = { kind: "taunt"; taunters: number[] } | { kind: "stealthed" | "stasis"; unit: number };

/** the localization key of a target problem's flying text (shown as an alert on each unit it names) */
export const TARGET_PROBLEM_TEXT = { taunt: "BATTLE_TARGET_UNIT_TAUNTING_ALERT", stealthed: "BATTLE_TARGET_UNIT_STEALTHED_ALERT", stasis: "BATTLE_TARGET_UNIT_STASIS_ALERT" } as const;

/**
 * Whether `id` may be the target: an enemy, alive and shown, not untargetable; while some enemy taunts, one that taunts;
 * unless every enemy is stealthed, one that is not. Invalid: the problem a tap on it shows (null: nothing to say).
 */
export function targetCheck(state: BattleState, id: number | null): { ok: true } | { ok: false; problem: TargetProblem | null } {
  const u = id === null ? undefined : state.units.get(id);
  if (!u || u.team === state.team || !u.alive || !u.visible || bootstrapUnitOf(state, u)?.notTargetable) return { ok: false, problem: null };
  const enemies = [...state.units.values()].filter((e) => e.team !== state.team && e.alive);
  const taunters = enemies.filter(isTaunting);
  if (taunters.length && !isTaunting(u)) return { ok: false, problem: { kind: "taunt", taunters: taunters.map((t) => t.id) } };
  if (enemies.every(isStealthed) || !isStealthed(u)) return { ok: true };
  return { ok: false, problem: { kind: hasEffect(u, EFFECT_STASIS) ? "stasis" : "stealthed", unit: u.id } };
}

/** whether it is one of the player's units' turn (by its team) */
function playersTurn(state: BattleState): boolean {
  const u = state.activeUnit === null ? undefined : state.units.get(state.activeUnit);
  return !!u && u.team === state.team && !state.ended;
}

export class Targeting {
  private card: Card | null = null;
  private mode: "idle" | "aim" | "spawn" = "idle";
  private targets: number[] = [];
  private reticle: number | null = null;
  /** what the last tap on a unit could not target, and why (null: nothing) */
  problem: TargetProblem | null = null;

  constructor(private readonly send: (m: PlayerMessage) => boolean) {}

  /** the units the aimed card can be cast on (empty: nothing aimed) */
  get aiming(): readonly number[] {
    return this.targets;
  }

  get selected(): Card | null {
    return this.card;
  }

  get pickingSpawn(): boolean {
    return this.mode === "spawn";
  }

  /** the enemy immediate casts go to (the reticle) */
  get target(): number | null {
    return this.reticle;
  }

  /** the hand shows and takes taps */
  static handUsable(state: BattleState, auto: boolean): boolean {
    return playersTurn(state) && !auto && !state.busy;
  }

  /** an enemy may be picked as the target */
  static selectionAllowed(state: BattleState, auto: boolean): boolean {
    return (playersTurn(state) && !state.busy) || auto;
  }

  private validEnemy(state: BattleState, id: number | null): boolean {
    return targetCheck(state, id).ok;
  }

  /** Keeps the reticle on a valid enemy: the current one, else the first valid one. */
  refresh(state: BattleState): void {
    if (this.validEnemy(state, this.reticle)) return;
    this.reticle = null;
    for (const u of state.units.values())
      if (this.validEnemy(state, u.id)) {
        this.reticle = u.id;
        return;
      }
  }

  /** why a card cannot be cast now, or null */
  static check(state: BattleState, card: Card): "notEnoughMana" | "onCooldown" | "silenced" | "busy" | null {
    if (card.sourceType === SOURCE_SPELL) {
      if (card.charge < card.cost) return "notEnoughMana";
    } else {
      if (card.charge < card.cost) return "onCooldown";
      if (card.impairment === SILENCED) return "silenced";
    }
    return state.busy ? "busy" : null;
  }

  tapCard(state: BattleState, card: Card, auto: boolean): CardTap {
    if (this.card && sameCard(this.card, card)) {
      this.reset();
      return "cancel";
    }
    if (this.mode !== "idle") return "ignored"; // another card waits: only its own card cancels it
    if (!Targeting.handUsable(state, auto)) return "hidden";
    const why = Targeting.check(state, card);
    if (why) return why;
    const a = abilityOf(state, card);
    if (a?.targetAlly) {
      this.card = card;
      this.mode = "aim";
      this.targets = targetsOf(state, card);
      return "aim";
    }
    if (a?.addUnit && !a.targetEnemy && !a.targetSelf) {
      this.card = card;
      this.mode = "spawn";
      return "spawn";
    }
    this.refresh(state);
    if (this.reticle === null) return "noTarget";
    return this.cast(castMessage(card, this.reticle));
  }

  tapUnit(state: BattleState, unit: number, auto: boolean): UnitTap {
    this.problem = null;
    if (this.mode === "spawn") return "ignored";
    if (!Targeting.selectionAllowed(state, auto)) return "opponentTurn";
    if (this.mode === "aim" && this.card) {
      if (!this.targets.includes(unit) || !Targeting.handUsable(state, auto)) return "ignored";
      return this.cast(castMessage(this.card, unit));
    }
    const check = targetCheck(state, unit);
    this.problem = check.ok ? null : check.problem;
    if (check.ok) this.reticle = unit;
    else this.refresh(state);
    return "target";
  }

  tapSpawn(state: BattleState, index: number): "cast" | "notSent" | "ignored" {
    if (this.mode !== "spawn" || !this.card || !Targeting.handUsable(state, false)) return "ignored";
    return this.cast(castMessage(this.card, 0, index));
  }

  /** sends a cast; the waiting card is done either way (one the socket could not send is not kept for later) */
  private cast(m: PlayerMessage): "cast" | "notSent" {
    const sent = this.send(m);
    this.reset();
    return sent ? "cast" : "notSent";
  }

  /** drops the waiting card (the reticle stays) */
  reset(): void {
    this.card = null;
    this.mode = "idle";
    this.targets = [];
  }
}
