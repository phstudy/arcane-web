// The tournament's views: the lobby (rank, defense power, the day's battles, the attack cooldown and its refresh, the
// daily prizes and their timer, three opponents with their defense squads and BATTLE), the opponent's row on the
// attack's squad select, and the result views (victory with the ladder around the new rank, defeat). Paths start below
// each prefab's root and were read from the v29 prefabs.
import { answerPointAt } from "./guide-targets";
import type { Loc } from "../content/loc";
import type { Gamedata } from "../content/gamedata";
import type { KothLobbyOpponent, Spell, Unit } from "../gen/serverproto_pb";
import { abbreviated } from "../ui/number-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { formatTimeLeft } from "../ui/time-format";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { setInteractable } from "./button-state";
import type { LadderRow } from "./koth-data";
import { bindCard, rosterCards, type RosterCard, type RosterLook } from "./roster-bindings";
import { plainText, SPELL_ITEM } from "./squad-bindings";

const O = "Overlay Canvas";

export const KOTH_VIEW = "ui_view_kothlobbyview";
export const KOTH = {
  rank: `${O}/Leaderboard Label`,
  leaderboard: `${O}/Leaderboard Button`,
  defensePower: `${O}/PlayerInfo/PlayerDeckPowerLabel`,
  setDefense: `${O}/PlayerInfo/SetDefenseButton`,
  attempts: `${O}/AttemptsContainer/AttemptsRemainingLabel`,
  cooldown: `${O}/CooldownContainer`,
  cooldownTimer: `${O}/CooldownContainer/GameObject/CooldownTimer`,
  refresh: `${O}/CooldownContainer/RefreshContainer`,
  refreshButton: `${O}/CooldownContainer/RefreshContainer/RefreshCooldownButton`,
  refreshCost: `${O}/CooldownContainer/RefreshContainer/RefreshCooldownButton/Cost Text`,
  refreshCostImage: `${O}/CooldownContainer/RefreshContainer/RefreshCooldownButton/Cost Text/Cost Image`,
  refreshAd: `${O}/CooldownContainer/RefreshContainer/AdButton`,
  refreshOpponents: `${O}/Opponents/RefershOpponentsButton`,
  rewards: `${O}/Rewards Button`,
  rewardIcons: [1, 2, 3].map((i) => `${O}/Rewards Button/Rewards Layout Group/Reward ${i}`),
  rewardAmounts: [1, 2, 3].map((i) => `${O}/Rewards Button/Rewards Layout Group/Reward ${i}/Amount Label ${i}`),
  payoutTimer: `${O}/Rewards Button/Timer Label Layout Group/Rewards Timer Label`,
  defenseLog: `${O}/Defense Log Button`,
  shipment: `${O}/Shipment`,
  /** the club support button (an extra attempt from the club): shown with no attempt left */
  clubSupport: `${O}/ClubSupportRequestButton`,
  opponents: [`${O}/Opponents/Opponent`, `${O}/Opponents/Opponent (1)`, `${O}/Opponents/Opponent (2)`],
} as const;
/** below each opponent widget */
export const OPPONENT = {
  name: "ProfileButton/PlayerName",
  club: "ProfileButton/ClubName",
  avatar: "ProfileButton/PlayerAvatar/PlayerAvatar/Avatar",
  frame: "ProfileButton/PlayerAvatar/PlayerAvatar/Frame",
  level: "Level",
  rank: "Rank",
  power: "Power",
  battle: "BattleButton",
  units: ["", " (1)", " (2)", " (3)", " (4)"].map((s) => `Deck/UnitListItemV2${s}`),
  spells: ["", " (1)"].map((s) => `Deck/SpellListItemV2${s}`),
} as const;
export const KOTH_HIDDEN: readonly Hidden[] = [
  { path: `${O}/CooldownContainer/RefreshContainer/AdButton`, why: "this client plays no rewarded videos" },
];
const CARD_HIDDEN = ["Selected", "Leader Icon"];

/** a squad's cards (units with the leader marked, spells), in the squad's order */
export interface Deck {
  units: (RosterCard & { leader: boolean })[];
  spells: { icon: string; level: number }[];
}

/** A squad's cards: its units (the leader marked) and spells as the gamedata draws them, in the order given. */
export function deckOf(units: readonly Unit[], spells: readonly Spell[], leader: bigint, gd: Gamedata): Deck {
  const rows = gd.byId("spell");
  return {
    units: units.flatMap((u) => rosterCards([u], gd).map((c) => ({ ...c, leader: u.definitionId === leader }))),
    spells: spells.flatMap((s) => {
      const row = rows.get(Number(s.definitionId));
      return row ? [{ icon: String(row.icon ?? ""), level: Number(s.level) }] : [];
    }),
  };
}

export interface OpponentRow extends Deck {
  opponent: KothLobbyOpponent;
  name: string;
  club: string;
  level: number;
  rank: bigint;
  power: bigint;
  avatar?: string;
}

export interface KothLobbyData {
  rank: bigint;
  defensePower: bigint;
  done: [number, number];
  /** seconds of cooldown left (0: none) */
  cooldown: number;
  attemptsLeft: number;
  cooldownCost: { count: number; icon: string };
  payout: { icon: string; count: bigint }[];
  /** seconds to the next daily prizes */
  payoutIn: number;
  opponents: OpponentRow[];
}

/** binds a deck's cards onto a widget's unit and spell items (the items past the deck hidden) */
export function bindDeck(widget: UiNode, units: Deck["units"], spells: Deck["spells"], look: RosterLook, icons: ReadonlyMap<string, ImageRef>, unitPaths: readonly string[], spellPaths: readonly string[]): void {
  unitPaths.forEach((p, i) => {
    const card = widget.find(p);
    const u = units[i];
    setActive(card, !!u);
    if (!u) return;
    bindCard(card, u, look, icons);
    for (const c of CARD_HIDDEN) setActive(card.find(c), c === "Leader Icon" && u.leader);
  });
  spellPaths.forEach((p, i) => {
    const item = widget.find(p);
    const s = spells[i];
    setActive(item, !!s);
    if (!s) return;
    showTexture(item.find(SPELL_ITEM.icon), icons.get(s.icon));
    setText(item.find(SPELL_ITEM.level), String(s.level));
    hide(item, SPELL_ITEM.hidden);
  });
}

/** The lobby: the player's rank and defense, the day's battles, the cooldown, the daily prizes and the opponents. */
export function applyKothLobbyBindings(view: UiTree, d: KothLobbyData, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, KOTH_HIDDEN);
  setText(root.find(KOTH.rank), loc.t("KOTH_LOBBY_PLAYER_RANK", abbreviated(d.rank)));
  setText(root.find(KOTH.defensePower), plainText(loc.t("KOTH_LOBBY_PLAYER_POWER", abbreviated(d.defensePower))));
  setText(root.find(KOTH.attempts), loc.t("KOTH_LOBBY_ATTEMPTS_REMAINING", d.done[0], d.done[1]));
  setActive(root.find(KOTH.cooldown), d.cooldown > 0);
  setText(root.find(KOTH.cooldownTimer), formatTimeLeft(d.cooldown, loc));
  setActive(root.find(KOTH.refresh), d.attemptsLeft !== 0);
  setActive(root.find(KOTH.clubSupport), d.attemptsLeft === 0);
  setText(root.find(KOTH.refreshCost), String(d.cooldownCost.count));
  showTexture(root.find(KOTH.refreshCostImage), icons.get(d.cooldownCost.icon));
  KOTH.rewardIcons.forEach((p, i) => {
    const r = d.payout[i];
    setActive(root.find(p), !!r);
    if (!r) return;
    showTexture(root.find(p), icons.get(r.icon));
    setActive(root.find(p), true);
    setText(root.find(KOTH.rewardAmounts[i]!), abbreviated(r.count, "millions")); // "3,700", "1.25 M"
  });
  setText(root.find(KOTH.payoutTimer), formatTimeLeft(d.payoutIn, loc));
  KOTH.opponents.forEach((p, i) => {
    const widget = root.find(p);
    const o = d.opponents[i];
    setActive(widget, !!o);
    if (!o) return;
    setText(widget.find(OPPONENT.name), o.name);
    setActive(widget.find(OPPONENT.club), !!o.club);
    setText(widget.find(OPPONENT.club), o.club);
    setText(widget.find(OPPONENT.level), loc.t("KOTH_LOBBY_OPPONENT_LEVEL", o.level));
    setText(widget.find(OPPONENT.rank), loc.t("KOTH_LOBBY_OPPONENT_RANK", abbreviated(o.rank)));
    setText(widget.find(OPPONENT.power), loc.t("KOTH_LOBBY_OPPONENT_POWER", abbreviated(o.power)));
    showTexture(widget.find(OPPONENT.avatar), o.avatar ? icons.get(o.avatar) : undefined);
    setActive(widget.find(OPPONENT.frame), false);
    bindDeck(widget, o.units, o.spells, look, icons, OPPONENT.units, OPPONENT.spells);
    // the attack's BATTLE waits out the cooldown
    setInteractable(widget.find(OPPONENT.battle), d.cooldown <= 0);
  });
  // a guide step points at the first opponent's name, power or BATTLE, while that opponent shows
  answerPointAt(view, "KothLobbyView", (t) => {
    const first = root.find(KOTH.opponents[0]);
    if (!first.active) return undefined;
    return first.find(t.kind === "*opponent_name" ? OPPONENT.name : t.kind === "*opponent_power" ? OPPONENT.power : OPPONENT.battle);
  });
}

/** the opponent widgets' BATTLE buttons (shown ones), by opponent */
export const opponentButtons = (view: UiTree): UiNode[] => KOTH.opponents.map((p) => view.root.find(p).find(OPPONENT.battle));

export function kothLobbyTexts(view: UiTree): { rank: string; power: string; attempts: string; cooldown: string | null; opponents: { name: string; rank: string; power: string }[] } {
  const root = view.root;
  return {
    rank: textOf(root.find(KOTH.rank)),
    power: textOf(root.find(KOTH.defensePower)),
    attempts: textOf(root.find(KOTH.attempts)),
    cooldown: root.find(KOTH.cooldown).active ? textOf(root.find(KOTH.cooldownTimer)) : null,
    opponents: KOTH.opponents
      .map((p) => root.find(p))
      .filter((w) => w.active)
      .map((w) => ({ name: textOf(w.find(OPPONENT.name)), rank: textOf(w.find(OPPONENT.rank)), power: textOf(w.find(OPPONENT.power)) })),
  };
}

// --- the attack's squad select: the opponent's row ---------------------------------------------------------------

const OPP = `${O}/Opponent Container`;
export const SQUAD_OPPONENT = {
  row: OPP,
  name: `${OPP}/Labels/Username`,
  power: `${OPP}/Labels/Power`,
  rank: `${OPP}/Labels/Rank`,
  units: ["", " (1)", " (2)", " (3)", " (4)"].map((s) => `${OPP}/Units And Spells/UnitListItemV2${s}`),
  bolster: `${OPP}/BolsterLabel`,
} as const;

/** What the squad view's opponent row shows: the tournament's opponent, or a friendly brawl's friend (no rank). */
export type SquadOpponent = Pick<OpponentRow, "name" | "power" | "units" | "spells"> & {
  /** null: the rank label hidden */
  rank: bigint | null;
  /** the opponent's squad is raised to its best (UNLEASH): the bolstered label */
  bolstered?: boolean;
};

/** The squad view's opponent row: the opponent's name, power, rank and units and spells. */
export function applySquadOpponent(squad: UiTree, o: SquadOpponent, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = squad.root;
  setActive(root.find(SQUAD_OPPONENT.row), true);
  setText(root.find(SQUAD_OPPONENT.name), o.name);
  setText(root.find(SQUAD_OPPONENT.power), loc.t("SQUAD_SELECT_SQUAD_POWER", abbreviated(o.power)));
  setActive(root.find(SQUAD_OPPONENT.rank), o.rank !== null);
  if (o.rank !== null) setText(root.find(SQUAD_OPPONENT.rank), loc.t("KOTH_LOBBY_OPPONENT_RANK", abbreviated(o.rank)));
  try {
    setActive(root.find(SQUAD_OPPONENT.bolster), !!o.bolstered);
  } catch {
    // a stand-in squad view without it
  }
  const row = root.find(OPP);
  const spellPaths = row.find("Units And Spells").children.filter((c) => c.name.startsWith("SpellListItem")).map((c) => `Units And Spells/${c.name}`);
  bindDeck(row, o.units, o.spells, look, icons, SQUAD_OPPONENT.units.map((p) => p.slice(OPP.length + 1)), spellPaths);
}

/** what the squad view's opponent row shows (null: hidden) */
export function opponentTexts(squad: UiTree | undefined): { name: string; units: number; rank: string | null; bolstered: boolean } | null {
  const row = squad?.root.find(SQUAD_OPPONENT.row);
  if (!row?.active) return null;
  const root = squad!.root;
  const rank = root.find(SQUAD_OPPONENT.rank);
  return { name: textOf(root.find(SQUAD_OPPONENT.name)), units: SQUAD_OPPONENT.units.filter((p) => root.find(p).active).length, rank: rank.active ? textOf(rank) : null, bolstered: root.find(SQUAD_OPPONENT.bolster).active };
}

// --- results ---------------------------------------------------------------------------------------------------

export const KOTH_VICTORY_VIEW = "ui_view_kothbattleresultsvictoryview";
export const KOTH_DEFEAT_VIEW = "ui_view_kothbattleresultsdefeatview";
const LADDER = `${O}/Victory leaderboard/Scroll View Canvas/Scroll View`;
export const KOTH_RESULT = {
  victoryLabel: `${O}/Banner/Victory Label`,
  defeatLabel: `${O}/Banner/Defeat Label`,
  reason: `${O}/End Reason Label`,
  rank: `${O}/Rank`,
  delta: `${O}/Rank delta/Delta label`,
  ladder: LADDER,
  ladderContent: `${LADDER}/Viewport/Content`,
  leaderboard: `${O}/Leaderboard Button`,
  continue: `${O}/Continue Button`,
} as const;
/** below each ladder row (a player list item) */
export const ROW = {
  rank: "Rank",
  rankIcon: "Rank icon",
  delta: "Rank delta",
  avatar: "Icon container",
  avatarImage: "Icon container/PlayerAvatar/Avatar",
  level: "Player/Club/Level/Name/Level",
  name: "Player/Club/Level/Name/Name",
  clubRow: "Player/Club/Club",
  club: "Player/Club/Club/Name",
  leader: "Player/Club/Club/Leader icon container",
  unblock: "Unblock button",
  score: "Score container",
} as const;
const KOTH_RESULT_HIDDEN: readonly Hidden[] = [{ path: "World", why: "the 3D backdrop behind the overlay is not drawn by this client" }];

export interface KothResultData {
  won: boolean;
  newRank: number;
  rankDelta: number;
  reason: string;
  rows: LadderRow[];
  me: { name: string; level: number; club: string; avatar?: string };
}

export function applyKothResultBindings(view: UiTree, d: KothResultData, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, KOTH_RESULT_HIDDEN);
  setText(root.find(KOTH_RESULT.reason), d.reason);
  if (!d.won) return;
  setText(root.find(KOTH_RESULT.rank), abbreviated(BigInt(d.newRank)));
  setText(root.find(KOTH_RESULT.delta), abbreviated(BigInt(d.rankDelta)));
  const proto = listItemIn(view, KOTH_RESULT.ladder);
  root.find(KOTH_RESULT.ladderContent).children = d.rows.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(ROW.rank), abbreviated(BigInt(r.rank)));
    for (const p of [ROW.delta, ROW.unblock, ROW.score, ROW.leader]) setActive(row.find(p), false);
    setActive(row.find(ROW.rankIcon), false);
    for (const p of [ROW.avatar, ROW.level, ROW.name, ROW.clubRow]) setActive(row.find(p), r.own);
    // the other ranks are placeholders: ghosted, the rank only
    const group = row.component("CanvasGroup");
    if (group) group.alpha = r.own ? 1 : 0.5;
    if (r.own) {
      setText(row.find(ROW.name), d.me.name);
      setText(row.find(ROW.level), String(d.me.level));
      setActive(row.find(ROW.clubRow), !!d.me.club);
      setText(row.find(ROW.club), d.me.club);
      showTexture(row.find(ROW.avatarImage), d.me.avatar ? icons.get(d.me.avatar) : undefined);
    }
    return row;
  });
}

export function kothResultTexts(view: UiTree, won: boolean): { rows: { rank: string; name: string | null }[] } {
  if (!won) return { rows: [] };
  return {
    rows: view.root.find(KOTH_RESULT.ladderContent).children.map((r) => ({ rank: textOf(r.find(ROW.rank)), name: r.find(ROW.name).active && r.find(ROW.avatar).active ? textOf(r.find(ROW.name)) : null })),
  };
}

// --- defense log -----------------------------------------------------------------------------------------------

export const DEFENSE_LOG_VIEW = "ui_view_kothbattlehistoryview";
const LOG_LIST = "Overlay Canvas/Background/Scroll View Canvas/Scroll View";
export const DEFENSE_LOG = {
  scrim: "Overlay Canvas/Scrim",
  window: "Overlay Canvas/Background",
  close: "Overlay Canvas/Background/Close Button",
  list: LOG_LIST,
  viewport: `${LOG_LIST}/Viewport`,
  content: `${LOG_LIST}/Viewport/Content`,
} as const;
/** below each defense row */
export const LOG_ROW = {
  profile: "ProfileButton",
  avatar: "ProfileButton/PlayerAvatar/PlayerAvatar/Avatar",
  frame: "ProfileButton/PlayerAvatar/PlayerAvatar/Frame",
  name: "ProfileButton/PlayerName",
  club: "ProfileButton/ClubName",
  level: "ProfileButton/Level",
  power: "ProfileButton/Power",
  elapsed: "TimeElapsed",
  victory: "Victory",
  defeat: "Defeat",
  rank: "Rank",
} as const;

/** One attack on the player's defense: the attacker as the lobby shows an opponent, the outcome and when. */
export interface DefenseRow extends OpponentRow {
  /** the player's defense held */
  won: boolean;
  /** the player's rank after it */
  playerRank: bigint;
  /** seconds since the battle ended */
  ago: number;
}

/** Fills the defense log: newest first, one row per attack. */
export function applyDefenseLogBindings(view: UiTree, rows: readonly DefenseRow[], loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const proto = listItemIn(view, DEFENSE_LOG.list);
  view.root.find(DEFENSE_LOG.content).children = rows.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(LOG_ROW.name), r.name);
    setText(row.find(LOG_ROW.level), loc.t("KOTH_LOBBY_OPPONENT_LEVEL", r.level));
    setActive(row.find(LOG_ROW.club), r.club !== "");
    setText(row.find(LOG_ROW.club), r.club);
    showTexture(row.find(LOG_ROW.avatar), r.avatar ? icons.get(r.avatar) : undefined);
    setActive(row.find(LOG_ROW.frame), false);
    setText(row.find(LOG_ROW.power), loc.t("KOTH_LOBBY_OPPONENT_POWER", abbreviated(r.power)));
    setText(row.find(LOG_ROW.rank), loc.t("KOTH_LOBBY_OPPONENT_RANK", abbreviated(r.playerRank)));
    setText(row.find(LOG_ROW.elapsed), loc.t("KOTH_BATTLE_HISTORY_CHAT_TIME_AGO", formatTimeLeft(Math.max(0, r.ago), loc)));
    setActive(row.find(LOG_ROW.victory), r.won);
    setActive(row.find(LOG_ROW.defeat), !r.won);
    const deck = row.find("Deck").children;
    const at = (prefix: string) => deck.filter((c) => c.name.startsWith(prefix)).map((c) => `Deck/${c.name}`);
    bindDeck(row, r.units, r.spells, look, icons, at("UnitListItem"), at("SpellListItem"));
    return row;
  });
}

export function defenseLogTexts(view: UiTree): { rows: { name: string; rank: string; won: boolean; ago: string }[] } {
  return {
    rows: view.root.find(DEFENSE_LOG.content).children.map((r) => ({
      name: textOf(r.find(LOG_ROW.name)),
      rank: textOf(r.find(LOG_ROW.rank)),
      won: r.find(LOG_ROW.victory).active,
      ago: textOf(r.find(LOG_ROW.elapsed)),
    })),
  };
}
