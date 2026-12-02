// A tournament challenge: CHALLENGE on a friend's or club mate's profile fights their tournament squad (the defense,
// else the attack) for practice. The squad select shows their squad in the opponent row (no rank); BATTLE starts the
// challenge (the squad saved as the tournament's attack); the battle reports nothing to the game server: its end
// sends no request and grants nothing, the standard victory or defeat view follows, and leaving it goes back to the
// opponent's profile.
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import { KothChallengeBattleStartRequestSchema, KothChallengeBattleStartResponseSchema, type Player } from "../gen/serverproto_pb";
import type { ImageRef } from "../ui/tree";
import { locateIcons } from "./bind";
import { BATTLE_DEFAULTS, PVE_RULES, RETREAT, type BattleRules } from "./battle-rules";
import { applySquadOpponent, opponentTexts, type SquadOpponent } from "./koth-bindings";
import type { BattleMode, Nav } from "./nav";
import { deckIcons, savedSquad, squadDeck } from "./profile-bindings";
import { GM_KOTH } from "./pvp-data";
import { rosterLook } from "./roster-bindings";
import { squadScreen } from "./squad-select";
import type { SquadTarget } from "./squad-target";
import { exposeForTests } from "./view-canvas";

declare global {
  interface Window {
    /** the challenge's opponent row on its squad select, on pages opened with ?e2e */
    __arcaneChallenge?: ReturnType<typeof opponentTexts>;
  }
}

/**
 * A challenge's battle: no rounds shown, the speed button, no emotes, forfeit behind the adventure retreat feature, and
 * the menu pauses it (the opponent's squad is played by the battle, not by its owner).
 */
export const CHALLENGE_RULES: BattleRules = { ...PVE_RULES, showRounds: false, allowEmotes: false, quitFeature: RETREAT.pve, defaults: BATTLE_DEFAULTS.koth };

/** the challenge's end: nothing goes to the game server and nothing is granted (the battle's own outcome is shown) */
export const KOTH_CHALLENGE_MODE: BattleMode<null> = {
  end: () => Promise.resolve(null),
  change: () => ({}),
  delta: () => undefined,
  shownStars: (engineStars) => engineStars,
  rules: CHALLENGE_RULES,
};

/** The challenged player's squad as the opponent row shows it: their name, the squad's cards and power, no rank. */
export function challengeOpponent(opponent: Player, mode: number, gd: Gamedata): SquadOpponent | null {
  const sel = savedSquad(opponent, mode);
  if (!sel) return null;
  const deck = squadDeck(opponent, sel, gd);
  const leader = deck.units.find((u) => u.definitionId === sel.leaderUnitId);
  if (leader) leader.leader = true;
  return { name: opponent.username, power: deck.power, units: deck.units, spells: deck.spells, rank: null };
}

/** Challenging a player's squad of game mode `mode`: the squad select with their squad, then the battle. */
export function kothChallengeTarget(opponent: Player, mode: number, gd: Gamedata, loc: Nav["session"]["loc"]): SquadTarget {
  const save = { gameMode: GM_KOTH, slot: 0n };
  const row = challengeOpponent(opponent, mode, gd);
  const look = rosterLook(gd);
  let icons: ReadonlyMap<string, ImageRef> = new Map();
  return {
    restriction: 0,
    entryCost: null,
    save,
    request: (squad) => create(KothChallengeBattleStartRequestSchema, { enemyPlayerId: opponent.id, units: squad.units, spells: squad.spells, leaderUnit: squad.leader, squadSave: save }),
    send: async (_session, req, send) => {
      const got = await send.remoteBattleStart(req, "koth_challenge_battle_start", KothChallengeBattleStartResponseSchema);
      // the challenged player does not play the battle: no versus view and no opponent HUD
      return { response: { bootstrapBytes: got.response.bootstrapBytes, playerId: got.response.playerId }, ticket: got.ticket };
    },
    // the battle, then the squad select: back on the challenged player's profile
    back: 2,
    mode: KOTH_CHALLENGE_MODE,
    extras: {
      async load(session) {
        icons = await locateIcons(session.assets, row ? deckIcons([row]) : []);
        return [];
      },
      bindSquad: (squad) => {
        if (row) applySquadOpponent(squad, row, loc, look, icons);
        if (exposeForTests()) window.__arcaneChallenge = opponentTexts(squad);
      },
    },
  };
}

/** The challenge's squad select against `opponent`'s squad of game mode `mode`. */
export function kothChallengeScreen(nav: Nav, opponent: Player, mode: number): Screen {
  return squadScreen(nav, (gd) => kothChallengeTarget(opponent, mode, gd, nav.session.loc));
}
