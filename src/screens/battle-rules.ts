// What a battle mode allows on the battle screen: the round counter, the speed button, the menu, forfeiting (behind
// the mode's retreat feature, which the player must have unlocked), pausing while the menu is open, and emotes. Every
// mode names its rules (BattleMode.rules is required): adventure-style modes (campaign, events, towers, raids, club
// adventures) play by PVE_RULES, the modes against another player by PVP_RULES or a variant of it, which never pauses
// (the other player's battle goes on). Every mode also names how its battles start (BattleDefaults): whether auto
// battle starts as the player left it in the last battle of that kind, and at which speed, and whether a loss still
// plays the winners' victory.
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { BattleLib_Bootstrap, Player } from "../gen/serverproto_pb";

/** the retreat features (the client's lockable feature values) forfeiting needs, by mode */
export const RETREAT = {
  pve: featureId("PVE_RETREAT"),
  pvp: featureId("PVP_RETREAT"),
  koth: featureId("KOTH_RETREAT"),
  lta: featureId("LTA_RETREAT"),
  socialPvp: featureId("SOCIAL_PVP_RETREAT"),
} as const;

export interface BattleRules {
  /** the round counter beside the menu button */
  showRounds: boolean;
  /** the battle speed button */
  speedToggle: boolean;
  /** the menu button */
  allowMenu: boolean;
  /** FORFEIT in the menu (the battle stream may still disable it for a while) */
  allowQuit: boolean;
  /** the lockable feature forfeiting needs (Player.unlocked_features; 0: none) */
  quitFeature: number;
  /** the text key FORFEIT shows from the start ("": none until the battle says why) */
  quitReason: string;
  /** the battle stops while the menu is open */
  allowPause: boolean;
  /** the emote keyboard (with the opponent's emotes shown) */
  allowEmotes: boolean;
  /** the boss HUD: the battle's bosses at the top of the screen instead of bars over them (raids, club adventures) */
  bossHud: boolean;
  /** how the mode's battles start and end */
  defaults: BattleDefaults;
}

/**
 * How a mode's battles start: auto battle as it was when the player's last battle of the kind ended (kept under
 * `autoKey`; null: it always starts off and nothing is kept), the speed the player last left (kept under `speedKey`
 * while the speed button shows, else `speed`); and whether a loss plays the winners' victory (their celebration and
 * the victory cameras, or the battle's end cinematic) as a win does.
 */
export interface BattleDefaults {
  autoKey: string | null;
  speedKey: string | null;
  /** the speed (its index among the speeds the button cycles through) without a kept one */
  speed: number;
  victoryOnDefeat: boolean;
}

const kept = (autoKey: string | null, speedKey: string | null, victoryOnDefeat = false): BattleDefaults => ({ autoKey, speedKey, speed: 0, victoryOnDefeat });

/** each mode's battle defaults (the keys are the player's settings the game keeps them under) */
export const BATTLE_DEFAULTS = {
  campaign: kept("autobattle-enabled", "autobattle-speed"),
  event: kept("autobattle-enabled-event", "autobattle-speed-event"),
  tower: kept("autobattle-enabled-tower", "autobattle-speed-tower"),
  towerEvent: kept("autobattle-enabled-tower-event", "autobattle-speed-tower-event"),
  clubDungeon: kept("autobattle-enabled-club-dungeon", "autobattle-speed-club-dungeon"),
  raid: kept(null, "autobattle-speed-raid"),
  clubExpedition: kept(null, "autobattle-speed-club-expedition"),
  clubWar: kept(null, "autobattle-speed-club-war", true),
  koth: kept(null, "autobattle-speed-koth", true),
  pvp: kept(null, "autobattle-speed-pvp", true),
  /** the tournament of champions runs at the high speed, without the speed button */
  lta: { autoKey: null, speedKey: null, speed: 2, victoryOnDefeat: true },
  tutorial: { autoKey: null, speedKey: null, speed: 0, victoryOnDefeat: false },
} as const satisfies Record<string, BattleDefaults>;

/** the rules every adventure-style mode shares (each adds its own defaults) */
export const PVE_RULES: Omit<BattleRules, "defaults"> = { showRounds: true, speedToggle: true, allowMenu: true, allowQuit: true, quitFeature: RETREAT.pve, quitReason: "", allowPause: true, allowEmotes: false, bossHud: false };

/** raids and club adventures: PVE_RULES with the boss HUD */
export const BOSS_RULES: Omit<BattleRules, "defaults"> = { ...PVE_RULES, bossHud: true };

/** the rules of a battle against another player: never paused (and never paused by a variant: allowPause is fixed) */
export type OpponentRules = BattleRules & { allowPause: false };

/** a battle against another player: no rounds, nothing stops the battle, emotes */
export const PVP_RULES: OpponentRules = { ...PVE_RULES, showRounds: false, allowPause: false, allowEmotes: true, quitFeature: RETREAT.pvp, defaults: BATTLE_DEFAULTS.pvp };

/**
 * The rules the battle screen plays by: the mode's, except that a battle another person plays too (more than one
 * human player in its bootstrap, or an opponent named by the start) is never paused, whatever the mode names.
 */
export function battleScreenRules<R extends Pick<BattleRules, "allowPause">>(rules: R, bootstrap: Pick<BattleLib_Bootstrap, "players">, opponent?: Player): R {
  const humans = bootstrap.players.filter((p) => p.isHuman).length;
  return humans > 1 || opponent ? { ...rules, allowPause: false } : rules;
}

/** FORFEIT is offered: the mode allows it and the player has its retreat feature */
export const quitAllowed = (r: Pick<BattleRules, "allowQuit" | "quitFeature">, p: Pick<Player, "unlockedFeatures" | "disabledFeatures">): boolean => r.allowQuit && featureUnlocked(p, r.quitFeature);

/** the speeds the speed button cycles through (a time scale each), lowest first */
export const BATTLE_SPEEDS = [1, 1.5, 2] as const;

/** Whether auto battle starts on: as the player last left it in the mode, where the mode keeps it. */
export function startsOnAuto(d: BattleDefaults, kept: (key: string) => unknown): boolean {
  return d.autoKey !== null && kept(d.autoKey) === true;
}

/**
 * The speed a battle starts at (an index into BATTLE_SPEEDS): the one the player last left where the speed button
 * shows (a kept value past the speeds there are starts at the lowest; the fourth, which only some players have, at
 * the highest), else the mode's.
 */
export function startSpeed(d: BattleDefaults, speedToggle: boolean, kept: (key: string) => unknown): number {
  if (!speedToggle || d.speedKey === null) return d.speed;
  const v = kept(d.speedKey);
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > BATTLE_SPEEDS.length) return 0;
  return Math.min(v, BATTLE_SPEEDS.length - 1);
}

/** What a battle leaves kept for the next of its kind: auto battle (where the mode keeps it) and the speed (where its button shows). */
export function keptAfter(d: BattleDefaults, speedToggle: boolean, auto: boolean, speed: number): [key: string, value: unknown][] {
  const out: [string, unknown][] = [];
  if (d.autoKey !== null) out.push([d.autoKey, auto]);
  if (speedToggle && d.speedKey !== null) out.push([d.speedKey, speed]);
  return out;
}
