// The battle as the client sees it, folded from the battle server's update stream (BattleLib_UpdateResult). Pure:
// `reduce` returns a new state and never changes the one it was given.
//
// Kept: units (spawns, health, positions, effects, visibility, deaths), turn order and the active unit, the player's
// hand and spells with their readiness, encounters, the end. One-off happenings (casts, damage, heals, deaths,
// visuals, spawns, turns) are queued as events for the scene, which drains them with `takeEvents`.
// Also kept: whether the player may forfeit now (and why not); emotes are events.
// Battle choices offered are events; the auras shown (each as the battle announced it), the choices accepted and still
// running, each unit's crowd-control immunity and the other players' hands (a boss widget's cards) are kept.
// Not kept (the stream carries them, nothing reads them yet): mana / mana meta (real-time rulesets), hp decay, activity updates, battle messages, HUD elements, ability cameras,
// fleeing units, time limits, debug logs and the end's damage / death reports.

import type { BattleLib_Bootstrap, BattleLib_UpdateResult, BattleLib_UpdateResult_AbilityCard } from "../gen/serverproto_pb";

export interface BattleInit {
  /** the player's id in the battle (pve_battle_start's player_id) */
  playerId: number;
  /** the battle's bootstrap (pve_battle_start's bootstrap_bytes): the abilities' costs come from it */
  bootstrap?: BattleLib_Bootstrap;
}

export interface UnitEffect {
  iconType: number;
  stackId: number;
  permanent: boolean;
  turns: number;
  stacks: number;
}

export interface BattleUnit {
  /** the battle's unit id; a later encounter's spawn may reuse the id of a dead unit */
  id: number;
  team: number;
  player: number;
  /** the unit's content id (gamedata units) */
  definitionId: bigint;
  /** the bootstrap unit it came from (BattleLib_Bootstrap.Unit.bootstrap_unique_id); 0 for summoned units */
  bootstrapId: number;
  spawnIndex: number;
  /** the alternative prefab the spawn names (BattleLib_Bootstrap.Unit.alt_prefabs), 0 for the unit's own */
  altPrefabId: number;
  x: number;
  y: number;
  maxHp: number;
  hp: number;
  healthPercent: number;
  shieldPercent: number;
  /** the turn meter, 0..1 */
  speedBar: number;
  alive: boolean;
  visible: boolean;
  effects: readonly UnitEffect[];
  /** the unit it auto-attacks (it faces it), null for none */
  autoTarget: number | null;
  /** immune to crowd control (its health bar's marker), as its last health update said */
  ccImmune: boolean;
}

/** An aura the battle shows (a mutator's rule, or a unit ability's): whose side it is on and what it names. */
export interface BattleAura {
  /** the battle player it belongs to */
  player: number;
  /** gamedata aura id */
  auraId: bigint;
  /** the unit whose ability it is (its bootstrap unique id), 0 for none */
  unitBootstrapId: number;
  /** that unit's content id, 0 for none */
  unitContentId: bigint;
  abilityId: number;
}

/** A battle choice the player accepted (a contract), shown while it runs. */
export interface AcceptedChoice {
  id: bigint;
  icon: string;
  name: string;
  description: string;
  /** Loc keys of its progress line ("{0}/{1}") and of its time left line ("{0}"); "": none */
  progressDescription: string;
  expireDescription: string;
  /** as its last status said */
  progressCurrent: number;
  progressGoal: number;
  expireRemaining: number;
}

/** A card the player can play: one of the active unit's abilities, or a spell. */
export interface Card {
  sourceType: number;
  sourceId: number;
  abilityId: number;
  abilityType: number;
  /** a unit ability's charge (its card's mana_cost; +1 per turn of the unit), or the player's spell charge */
  charge: number;
  /** the charge it needs: the bootstrap ability's mana_cost, or the spell card's mana_cost */
  cost: number;
  ready: boolean;
  /** a unit ability's turns until it is ready (0 for spells: their charge fills over time) */
  cooldownTurns: number;
  /** the ability's impairment: 0 none, 1 silenced */
  impairment: number;
  /** a passive card (shown apart; a tap on it asks for a cast like any card's): the bootstrap ability's type is passive */
  passive: boolean;
  /** an ability the battle granted (shown in its own row) */
  granted: boolean;
  /** the stat changes acting on the ability (CARD_BUFF flags: crit chance, crit power, offense up / down, tactics);
   *  absent: none */
  buffStatus?: number;
}

export interface Ended {
  winningTeam: number;
  /** BattleLib_UpdateResult.Reason_ac53 */
  reason: number;
  /** the engine's star count per team id */
  stars: ReadonlyMap<number, number>;
  won: boolean;
}

export type BattleEvent = { clock: number } & (
  | { kind: "reset" }
  | { kind: "encounterStarted"; encounter: number }
  | { kind: "encounterEnded"; encounter: number }
  | { kind: "exitCinematic"; encounter: number }
  | { kind: "spawn"; unit: number }
  | { kind: "moved"; unit: number }
  /** `expires`: the turn's duration in seconds (0: it does not expire) */
  | { kind: "turn"; unit: number; player: number; expires: number }
  | { kind: "cast"; castId: number; sourceType: number; sourceId: number; abilityId: number }
  | { kind: "castEnd"; castId: number; sourceType: number; sourceId: number; interrupted: boolean }
  | { kind: "castRefused"; sourceType: number; sourceId: number; abilityId: number; code: number }
  | { kind: "damage"; unit: number; amount: number; crit: boolean; strength: number }
  | { kind: "heal"; unit: number; amount: number }
  | { kind: "death"; unit: number }
  | { kind: "visualOnUnit"; visualId: bigint; caster: number; target: number; sourceId: number; expires: number }
  | { kind: "visualOnWorld"; visualId: bigint; caster: number; x: number; y: number; verticality: number; sourceId: number; expires: number }
  | { kind: "visualAtPosition"; visualId: bigint; from: Pos; to: Pos; sourceId: number; expires: number }
  | { kind: "visualInterrupted"; sourceId: number }
  | { kind: "emote"; player: number; emote: bigint }
  /** the battle offers the player a choice (a contract): its text keys and image to show, accepted or declined by id */
  | { kind: "choice"; id: bigint; description: string; image: string; accept: string; decline: string }
  | { kind: "ended" }
  /** the battle's progress on one of the player's activities (its activity id and value now) */
  | { kind: "activity"; activity: bigint; value: bigint }
  /** the player's hand message: the hand they are dealt now, and whether a card in it is ready to cast */
  | { kind: "handDealt"; abilityReady: boolean }
);

export interface Pos {
  x: number;
  y: number;
  verticality: number;
}

export interface BattleState {
  readonly init: BattleInit;
  readonly playerId: number;
  /** the player's team */
  readonly team: number;
  /** the battle clock of the last update, seconds */
  readonly clock: number;
  readonly units: ReadonlyMap<number, BattleUnit>;
  /** unit ids, next to act first */
  readonly turnOrder: readonly number[];
  readonly activeUnit: number | null;
  readonly activePlayer: number | null;
  /** the active unit's cards while it is the player's turn, else empty */
  readonly hand: readonly Card[];
  readonly spells: readonly Card[];
  readonly spellCharge: { current: number; max: number };
  /** something is playing out (a cast); the player waits */
  readonly busy: boolean;
  readonly encounter: { current: number | null; started: readonly number[]; ended: readonly number[] };
  readonly turnsLeft: number | null;
  /** what the battle last said about forfeiting (null: nothing yet): allowed now, or the text key saying why not */
  readonly forfeit: { enabled: boolean; reasonKey: string } | null;
  readonly ended: Ended | null;
  /** the battle said to skip its end cinematic */
  readonly skipExitCinematic: boolean;
  readonly events: readonly BattleEvent[];
  /** raw cards of the player, kept to recompute readiness when charges change */
  readonly rawHand: readonly BattleLib_UpdateResult_AbilityCard[];
  readonly rawSpells: readonly BattleLib_UpdateResult_AbilityCard[];
  /** the auras shown, in the order the battle announced them */
  readonly auras: readonly BattleAura[];
  /** the battle choices accepted and not ended */
  readonly choices: readonly AcceptedChoice[];
  /** the last hand of each other player (an enemy boss's cards), by battle player id */
  readonly otherHands: ReadonlyMap<number, readonly Card[]>;
}

export function createBattleState(init: BattleInit): BattleState {
  const me = init.bootstrap?.players.find((p) => p.playerId === init.playerId);
  return {
    init,
    playerId: init.playerId,
    team: me?.teamId ?? 0,
    clock: 0,
    units: new Map(),
    turnOrder: [],
    activeUnit: null,
    activePlayer: null,
    hand: [],
    spells: [],
    spellCharge: { current: 0, max: 0 },
    busy: false,
    encounter: { current: null, started: [], ended: [] },
    turnsLeft: null,
    forfeit: null,
    skipExitCinematic: false,
    ended: null,
    events: [],
    rawHand: [],
    rawSpells: [],
    auras: [],
    choices: [],
    otherHands: new Map(),
  };
}

/** The bootstrap abilities' mana_cost by bootstrap unit id, then ability id. */
/** what the hand reads of a bootstrap ability: its cost, whether it is cast from a card, its ability type */
interface AbilityInfo {
  cost: number;
  activated: boolean;
  type: number;
  granted: boolean;
}
const abilityCache = new WeakMap<BattleLib_Bootstrap, Map<number, Map<number, AbilityInfo>>>();
/** each bootstrap unit's abilities by id */
function abilityInfo(b: BattleLib_Bootstrap | undefined): Map<number, Map<number, AbilityInfo>> {
  if (!b) return new Map();
  let info = abilityCache.get(b);
  if (!info) {
    info = new Map();
    for (const p of b.players)
      for (const sq of p.squads)
        for (const u of sq.units) info.set(u.bootstrapUniqueId, new Map(u.abilities.map((a) => [a.id, { cost: a.manaCost, activated: a.activated, type: a.abilityType, granted: a.battleGrantedId !== 0n }])));
    abilityCache.set(b, info);
  }
  return info;
}

/** the ability types the hand shows as passive cards (in their own row, never "ready") */
export const PASSIVE_TYPES: ReadonlySet<number> = new Set([2, 4]);

/**
 * Whether a hand the player is dealt holds a card ready to cast, as the hand's ready sound asks: an activated ability
 * (not a passive card) with a cost, charged to it.
 */
function handHasReady(hand: readonly BattleLib_UpdateResult_AbilityCard[], units: ReadonlyMap<number, BattleUnit>, info: Map<number, Map<number, AbilityInfo>>): boolean {
  return hand.some((c) => {
    const unit = units.get(c.sourceId);
    const a = unit ? info.get(unit.bootstrapId)?.get(c.abilityId) : undefined;
    return !!a && a.activated && !PASSIVE_TYPES.has(a.type) && a.cost !== 0 && a.cost <= c.manaCost;
  });
}

export function reduce(state: BattleState, r: BattleLib_UpdateResult): BattleState {
  const clock = r.clockS || state.clock;
  const events: BattleEvent[] = [];
  const emit = (e: BattleEvent) => events.push(e);
  let units: Map<number, BattleUnit> | null = null;
  const edit = (id: number, f: (u: BattleUnit) => BattleUnit) => {
    units ??= new Map(state.units);
    const u = units.get(id);
    if (u) units.set(id, f(u));
  };
  let encounter = state.encounter;
  let team = state.team;

  for (const e of r.encountersStarted) {
    encounter = { ...encounter, current: e, started: encounter.started.includes(e) ? encounter.started : [...encounter.started, e] };
    emit({ kind: "encounterStarted", clock, encounter: e });
  }
  if (r.startEncounterExitCinematic) emit({ kind: "exitCinematic", clock, encounter: r.startEncounterExitCinematic.encounterIndex });

  for (const s of r.spawns) {
    units ??= new Map(state.units);
    units.set(s.unitId, {
      id: s.unitId,
      team: s.teamId,
      player: s.playerId,
      definitionId: s.unitContentId,
      bootstrapId: s.bootstrapUniqueId,
      spawnIndex: s.spawnIndex,
      altPrefabId: s.altPrefabId,
      x: s.x,
      y: s.y,
      maxHp: s.maxHp,
      hp: s.maxHp,
      healthPercent: 1,
      shieldPercent: 0,
      speedBar: 0,
      alive: true,
      visible: true,
      effects: [],
      autoTarget: null,
      ccImmune: false,
    });
    if (s.playerId === state.playerId && !state.init.bootstrap) team = s.teamId;
    emit({ kind: "spawn", clock, unit: s.unitId });
  }

  for (const h of r.health)
    edit(h.unitId, (u) => ({
      ...u,
      healthPercent: h.healthPercent,
      hp: Math.round(h.healthPercent * u.maxHp),
      shieldPercent: h.shieldPercent,
      speedBar: h.speedBarPercent,
      ccImmune: h.isCcImmune,
    }));
  for (const p of r.positions) {
    edit(p.unitId, (u) => ({ ...u, x: p.x, y: p.y }));
    emit({ kind: "moved", clock, unit: p.unitId });
  }
  for (const a of r.autoAttackTargetChanges) {
    const known = (units ?? state.units).has(a.targetUnitId);
    edit(a.unitId, (u) => ({ ...u, autoTarget: known ? a.targetUnitId : null }));
  }
  for (const v of r.unitVisibilities) edit(v.unitId, (u) => ({ ...u, visible: v.visible }));
  for (const fx of r.unitEffects)
    edit(fx.unitId, (u) => ({
      ...u,
      effects: fx.effects.map((e) => ({ iconType: e.iconType, stackId: e.iconStackId, permanent: e.isPermanent, turns: e.durationTurns, stacks: e.stackCount })),
    }));

  const turnOrder = r.unitTurnInfo.length ? [...r.unitTurnInfo].sort((a, b) => a.turnOrder - b.turnOrder).map((t) => t.unitId) : state.turnOrder;
  let activeUnit = state.activeUnit;
  let activePlayer = state.activePlayer;
  if (r.unitTurnStarted) {
    activeUnit = r.unitTurnStarted.unitId;
    activePlayer = r.unitTurnStarted.playerId;
    emit({ kind: "turn", clock, unit: activeUnit, player: activePlayer, expires: r.unitTurnStarted.turnExpireDurationS });
  }

  for (const v of r.visualsOnUnits)
    emit({ kind: "visualOnUnit", clock, visualId: v.visualId, caster: v.casterUnitId, target: v.targetUnitId, sourceId: v.sourceId, expires: v.expireTime });
  for (const v of r.visualsOnWorld)
    emit({ kind: "visualOnWorld", clock, visualId: v.visualId, caster: v.casterUnitId, x: v.targetPosX, y: v.targetPosY, verticality: v.targetPosVerticality, sourceId: v.sourceId, expires: v.expireTime });
  for (const v of r.visualsAtPosition)
    emit({ kind: "visualAtPosition", clock, visualId: v.visualId, from: pos(v.originPos), to: pos(v.targetPos), sourceId: v.sourceId, expires: v.expireTime });
  for (const v of r.visualsInterrupted) emit({ kind: "visualInterrupted", clock, sourceId: v.sourceId });

  for (const c of r.castStarts) emit({ kind: "cast", clock, castId: c.castId, sourceType: c.sourceType, sourceId: c.sourceId, abilityId: c.abilityId });
  for (const u of r.useAbilityResponses)
    if (u.playerId === state.playerId && !u.success)
      emit({ kind: "castRefused", clock, sourceType: u.sourceType, sourceId: u.sourceId, abilityId: u.abilityId, code: u.failureCode });
  for (const d of r.damage) {
    if (d.amount < 0) emit({ kind: "heal", clock, unit: d.unitId, amount: -d.amount });
    else emit({ kind: "damage", clock, unit: d.unitId, amount: d.amount, crit: d.isCrit, strength: d.strength });
  }
  for (const id of r.deaths) {
    edit(id, (u) => ({ ...u, alive: false, hp: 0, healthPercent: 0 }));
    emit({ kind: "death", clock, unit: id });
  }
  for (const c of r.castEnds) emit({ kind: "castEnd", clock, castId: c.castId, sourceType: c.sourceType, sourceId: c.sourceId, interrupted: c.reason === 2 });

  for (const e of r.encountersEnded) {
    encounter = { ...encounter, ended: encounter.ended.includes(e) ? encounter.ended : [...encounter.ended, e] };
    emit({ kind: "encounterEnded", clock, encounter: e });
  }

  // another side's turn takes the player's cards away (the unit's owner, not unit_turn_started's player id: a
  // catch-up frame leaves that 0)
  let rawHand = r.unitTurnStarted && (units ?? state.units).get(r.unitTurnStarted.unitId)?.player !== state.playerId ? [] : state.rawHand;
  let dealt = false;
  for (const h of r.hands)
    if (h.playerId === state.playerId) {
      rawHand = h.hand;
      dealt = true;
    }
  let otherHands = state.otherHands;
  const nextUnitsSoFar = units ?? state.units;
  // a cast empties the caster's card in its player's hand until that player's next hand (a boss card resets)
  for (const c of r.castStarts) {
    const owner = nextUnitsSoFar.get(c.sourceId)?.player;
    const hand = owner === undefined || owner === state.playerId ? undefined : otherHands.get(owner);
    if (!hand?.some((x) => x.sourceId === c.sourceId && x.abilityId === c.abilityId && x.charge !== 0)) continue;
    if (otherHands === state.otherHands) otherHands = new Map(state.otherHands);
    (otherHands as Map<number, readonly Card[]>).set(owner!, hand.map((x) => (x.sourceId === c.sourceId && x.abilityId === c.abilityId ? { ...x, charge: 0 } : x)));
  }
  for (const h of r.hands)
    if (h.playerId !== state.playerId) {
      if (otherHands === state.otherHands) otherHands = new Map(state.otherHands);
      (otherHands as Map<number, readonly Card[]>).set(h.playerId, h.hand.map((c) => unitCard(c, nextUnitsSoFar, abilityInfo(state.init.bootstrap))));
    }
  let rawSpells = state.rawSpells;
  for (const h of r.spellHands) if (h.playerId === state.playerId) rawSpells = h.spells;
  let spellCharge = state.spellCharge;
  for (const c of r.spellCharge) if (c.playerId === state.playerId) spellCharge = { current: c.currentCharge, max: c.chargeMax };

  for (const e of r.emotes) emit({ kind: "emote", clock, player: e.playerId, emote: e.emoteId });
  for (const a of r.battleActivityUpdates) if (a.playerId === state.playerId) emit({ kind: "activity", clock, activity: a.activityId, value: a.value });
  const c = r.battleChoiceTriggered;
  if (c) emit({ kind: "choice", clock, id: c.id, description: c.offerDescription, image: c.offerImage, accept: c.offerDescriptionAccept, decline: c.offerDescriptionDecline });
  const auras = r.auras.length
    ? [...state.auras, ...r.auras.map((a) => ({ player: a.playerId, auraId: a.auraContentId, unitBootstrapId: a.unitBootstrapUniqueId, unitContentId: a.unitContentId, abilityId: a.abilityId }))]
    : state.auras;
  let choices = state.choices;
  const accepted = r.battleChoiceAccepted;
  if (accepted)
    choices = [
      ...choices.filter((x) => x.id !== accepted.id),
      { id: accepted.id, icon: accepted.icon, name: accepted.name, description: accepted.description, progressDescription: accepted.progressDescription, expireDescription: accepted.expireDurationRemainingDescription, progressCurrent: 0, progressGoal: 0, expireRemaining: 0 },
    ];
  const status = r.battleChoiceStatusUpdated;
  if (status) choices = choices.map((x) => (x.id === status.id ? { ...x, progressCurrent: status.progressCurrent, progressGoal: status.progressGoal, expireRemaining: status.expireDurationRemaining } : x));
  const over = r.battleChoiceEnded;
  if (over) choices = choices.filter((x) => x.id !== over.id);
  let forfeit = state.forfeit;
  for (const f of r.forfeitEnabled) if (f.playerId === state.playerId) forfeit = { enabled: f.enabled, reasonKey: f.disabledReasonKey };

  let ended = state.ended;
  if (r.battleEnded) {
    const b = r.battleEnded;
    ended = { winningTeam: b.winningTeam, reason: b.reason, stars: new Map(b.teamResults.map((t) => [t.teamId, Number(t.starCount)])), won: b.winningTeam === team };
    activeUnit = null;
    activePlayer = null;
    rawHand = [];
    emit({ kind: "ended", clock });
  }

  const nextUnits: ReadonlyMap<number, BattleUnit> = units ?? state.units;
  const abilities = abilityInfo(state.init.bootstrap);
  if (dealt) emit({ kind: "handDealt", clock, abilityReady: handHasReady(rawHand, nextUnits, abilities) });
  const handChanged = rawHand !== state.rawHand || units !== null;
  const spellsChanged = rawSpells !== state.rawSpells || spellCharge !== state.spellCharge;
  return {
    ...state,
    team,
    clock,
    units: nextUnits,
    turnOrder,
    activeUnit,
    activePlayer,
    rawHand,
    rawSpells,
    hand: handChanged ? rawHand.map((c) => unitCard(c, nextUnits, abilities)) : state.hand,
    spells: spellsChanged ? rawSpells.map((c) => spellCard(c, spellCharge.current)) : state.spells,
    spellCharge,
    busy: r.battleBusy,
    encounter,
    turnsLeft: r.turnLimit ? r.turnLimit.turnsLeft : state.turnsLeft,
    forfeit,
    ended,
    skipExitCinematic: state.skipExitCinematic || r.battleSkipExitCinematic,
    auras,
    choices,
    otherHands,
    events: events.length ? [...state.events, ...events] : state.events,
  };
}

export function reduceAll(state: BattleState, results: Iterable<BattleLib_UpdateResult>): BattleState {
  for (const r of results) state = reduce(state, r);
  return state;
}

/** The first frame on a reconnected socket holds the whole battle: it replaces the state. The scene gets one reset
 *  event (and rebuilds from the state) instead of the frame's spawns and hits, which are not new. */
export function catchUp(state: BattleState, results: Iterable<BattleLib_UpdateResult>): BattleState {
  const s = reduceAll(createBattleState(state.init), results);
  return { ...s, events: [{ kind: "reset", clock: s.clock }] };
}

/** The queued events, and the state without them. */
export function takeEvents(state: BattleState): [readonly BattleEvent[], BattleState] {
  return state.events.length ? [state.events, { ...state, events: [] }] : [state.events, state];
}

function unitCard(c: BattleLib_UpdateResult_AbilityCard, units: ReadonlyMap<number, BattleUnit>, abilities: Map<number, Map<number, AbilityInfo>>): Card {
  const source = units.get(c.sourceId);
  const info = source ? abilities.get(source.bootstrapId)?.get(c.abilityId) : undefined;
  const cost = info?.cost ?? 0;
  const charge = c.manaCost;
  return {
    sourceType: c.sourceType,
    sourceId: c.sourceId,
    abilityId: c.abilityId,
    abilityType: c.abilityType,
    charge,
    cost,
    ready: c.abilityImpairmentStatus === 0 && charge >= cost,
    cooldownTurns: Math.max(0, cost - charge),
    impairment: c.abilityImpairmentStatus,
    passive: !!info && PASSIVE_TYPES.has(info.type),
    granted: !!info?.granted,
    ...(c.abilityBuffStatus ? { buffStatus: c.abilityBuffStatus } : {}),
  };
}

function spellCard(c: BattleLib_UpdateResult_AbilityCard, charge: number): Card {
  return {
    sourceType: c.sourceType,
    sourceId: c.sourceId,
    abilityId: c.abilityId,
    abilityType: c.abilityType,
    charge,
    cost: c.manaCost,
    ready: c.abilityImpairmentStatus === 0 && charge >= c.manaCost,
    cooldownTurns: 0,
    impairment: c.abilityImpairmentStatus,
    passive: false,
    granted: false,
    ...(c.abilityBuffStatus ? { buffStatus: c.abilityBuffStatus } : {}),
  };
}

function pos(p: { x: number; y: number; verticality: number } | undefined): Pos {
  return { x: p?.x ?? 0, y: p?.y ?? 0, verticality: p?.verticality ?? 0 };
}
