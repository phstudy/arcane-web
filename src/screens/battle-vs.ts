// The "VS" transition before a battle against another player (ui_view_remotebattlestatetransitionview): both
// players' squads face each other while the battle loads. The view shows as the wipe goes: after a short wait each
// side's unit cards fly in one after another (a move, then a scale punch), the spell cards turn in after the last unit
// and the player's avatar slides in; once the wipe is gone the loading line (spinner and VS badge) shows. When the
// battle's first encounter starts the cards fly out (spells first), the loading line goes and the background fades
// out over the battle; then the view is gone. Arena and friendly brawl show the spells as card backs, the tournament
// and club wars their faces; the arena shows each player's league and score, the tournament their ranks. The summoner
// showdown has a view of its own (ui_view_ltabattlestatetransitionview): the same parts laid out differently, card
// backs, each unit card marked with the showdown's bonus icon when one of its bonuses names the unit, and timings of
// its own (its cards land at once, its avatars do not move, its loading line stays until the view is gone). Timings and
// the cards' rotations come from the prefab's serialized fields; the clock is the caller's (advance). Paths start
// below the view's root and were read from the v29 prefabs.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { BattleLib_Bootstrap, BattleLib_Bootstrap_Player, LimitedTimeArena, Player } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { avatarIcon, frameIcon } from "./avatar";
import { locateIcons, setTexture } from "./bind";
import { abbreviated } from "../ui/number-format";
import { Ease, evaluate } from "../motion/ease";
import { punchAt, punchPath, type PunchPath } from "../motion/ui";
import { leagueOf, seasonScore } from "./pvp-data";
import { bindCard, rosterLook, type RosterCard, type RosterLook } from "./roster-bindings";
import { sceneImages, type Scene } from "./view-canvas";

export const VS_VIEW = "ui_view_remotebattlestatetransitionview";
export const LTA_VS_VIEW = "ui_view_ltabattlestatetransitionview";

/** the battles that open with a VS view, and what each shows */
export type VsMatch = "pvp" | "koth" | "clubWar" | "socialPvp" | "lta";

/** what a battle start tells the battle screen about its VS view */
export interface Versus {
  match: VsMatch;
  /** the tournament's ranks of the player and of the opponent */
  kothRanks?: { player: bigint; opponent: bigint };
  /** the summoner showdown fought: its bonuses mark the unit cards they name */
  lta?: Pick<LimitedTimeArena, "mutators">;
}

const O = "Overlay Canvas";
export const VS = {
  bg: `${O}/BG`,
  /** turned off as the battle starts */
  loadingRoot: `${O}/Loading`,
  /** the loading line (spinner, text, VS badge): shown while the battle loads */
  loading: `${O}/Loading/Loading`,
  versus: `${O}/Loading/Loading/VS icon`,
  coop: `${O}/Loading/Loading/Coop icon`,
  local: `${O}/Local Player Container`,
  remote: `${O}/Remote Player Container`,
} as const;

/** below each player container */
export const VS_SIDE = {
  /** the cards' bonus marks (none in this view) */
  mutators: null as readonly string[] | null,
  units: [1, 2, 3, 4, 5].map((i) => `Card Container/Unit ${i}/Unit ${i}`),
  spells: [1, 2].map((i) => `Card Container/Spells/Card Fronts/Spell ${i}`),
  backs: [1, 2].map((i) => `Card Container/Spells/Card Backs/spell card back ${i}`),
  cardBacks: "Card Container/Spells/Card Backs",
  cardFronts: "Card Container/Spells/Card Fronts",
  avatarObject: "PlayerContainer",
  avatar: "PlayerContainer/PlayerAvatar/Avatar",
  frame: "PlayerContainer/PlayerAvatar/Frame",
  name: "PlayerContainer/Player Name",
  club: "PlayerContainer/Club Name",
  power: "Power Fitter/Power Value",
  pvpStats: "Pvp stats",
  rankIcon: "Pvp stats/Rank/Icon",
  rankName: "Pvp stats/Rank/Rank name",
  score: "Pvp stats/Score ",
  kothStats: "Koth stats",
  kothRank: "Koth stats/Rank name",
  start: "cardsTweenStartPos",
  end: "cardsTweenEndPos",
} as const;

/** the summoner showdown's view: no nested unit cards, no avatar container, lower-case spell cards */
export const LTA_VS = {
  bg: `${O}/BG`,
  /** its loading line is the whole loading part, and nothing is turned off as the battle starts */
  loadingRoot: `${O}/Loading`,
  loading: `${O}/Loading`,
  versus: `${O}/Loading/VS icon`,
  coop: `${O}/Loading/Coop icon`,
  local: `${O}/Local Player Container`,
  remote: `${O}/Remote Player Container`,
} as const;

export const LTA_VS_SIDE = {
  ...VS_SIDE,
  units: [1, 2, 3, 4, 5].map((i) => `Card Container/Unit ${i}`),
  /** each unit card's bonus mark: the bonus's icon, or the plain mark */
  mutators: [1, 2, 3, 4, 5].map((i) => `Card Container/Unit ${i}/Unit 1-LtaBattleMutatorIcon`),
  spells: [1, 2].map((i) => `Card Container/Spells/Card Fronts/spell ${i}`),
  avatarObject: null as string | null,
  avatar: "PlayerAvatar/Avatar",
  frame: "PlayerAvatar/Frame",
  name: "Player Name",
  club: "Club Name",
};

/** below a bonus mark */
const MUTATOR = { icon: "DataImage", plain: "DefaultImage" } as const;

interface VsLayout {
  view: string;
  root: { bg: string; loadingRoot: string; loading: string; versus: string; coop: string; local: string; remote: string };
  side: { [K in Exclude<keyof typeof VS_SIDE, "avatarObject" | "mutators" | "units" | "spells" | "backs">]: string } & {
    units: readonly string[];
    spells: readonly string[];
    backs: readonly string[];
    avatarObject: string | null;
    mutators: readonly string[] | null;
  };
  /** turned off as the battle starts (null: nothing) */
  offOnStart: string | null;
}

const REMOTE_LAYOUT: VsLayout = { view: VS_VIEW, root: VS, side: VS_SIDE, offOnStart: VS.loadingRoot };
const LTA_LAYOUT: VsLayout = { view: LTA_VS_VIEW, root: LTA_VS, side: LTA_VS_SIDE, offOnStart: null };
/** the view a match opens with */
export const vsLayout = (match: VsMatch): VsLayout => (match === "lta" ? LTA_LAYOUT : REMOTE_LAYOUT);

/** below a unit card: the marks a VS card never shows, and its leader mark */
const UNIT_OFF = ["Dead Icon", "Ineligible Container", "No Longer Eligible Container"];
const UNIT_LEADER = "Leader Icon";
/** below a spell card */
const SPELL = { icon: "Spell Icon", level: "Level Label Number (1)" } as const;
const SPELL_OFF = ["Selected", "Active Bonus Container", "Ineligible Container", "No Longer Eligible Container", "Required Container"];

/** the unit slot type of a squad's leader */
const LEADER_SLOT = 2;

/** One side of the VS view. */
export interface VsSide {
  name: string;
  /** the club's name (the "no club" text when none) */
  club: string;
  /** gamedata image names; "" when none */
  avatar: string;
  frame: string;
  /** `mutator`: the showdown bonus naming the unit (its icon, "" for the plain mark); null: none names it */
  units: (RosterCard & { leader: boolean; mutator?: string | null })[];
  spells: { icon: string; level: number }[];
  /** the squad's power: its units' and spells' */
  power: bigint;
  /** the league of the player's arena score (null: below every league) */
  rank: { nameKey: string; icon: string } | null;
  score: bigint;
  /** the tournament rank (0: not a tournament battle) */
  kothRank: bigint;
}

/** One side from the player and the battle's bootstrap player: every unit of its squads, its spells, its leader. */
export function vsSide(
  player: Pick<Player, "username" | "clubName" | "avatarId" | "profileFrameId" | "pvpScore">,
  battle: Pick<BattleLib_Bootstrap_Player, "squads" | "spells">,
  gd: Gamedata,
  loc: Pick<Loc, "t">,
  kothRank = 0n,
  lta?: Pick<LimitedTimeArena, "mutators">,
): VsSide {
  const units = battle.squads.flatMap((sq) => sq.units);
  const leader = units.find((u) => u.unitSlotType === LEADER_SLOT)?.definitionId;
  const items = gd.byId("inventoryItem");
  const stoneIcon = (id: bigint) => {
    const icon = id ? items.get(Number(id))?.icon : undefined;
    return typeof icon === "string" && icon ? icon : null;
  };
  const score = seasonScore(player);
  const league = leagueOf(gd, score);
  return {
    name: player.username,
    club: player.clubName || loc.t("PVP_BATTLE_HUD_NO_CLUB"),
    avatar: (player.avatarId && avatarIcon(gd, player.avatarId)) || "",
    frame: (player.profileFrameId && frameIcon(gd, player.profileFrameId)) || "",
    units: units.map((u) => ({
      definitionId: u.definitionId,
      level: u.level,
      rarity: u.rarity,
      gearTier: u.gearTier,
      portrait: u.icon,
      stone: stoneIcon(u.sorcererStoneId),
      leader: leader !== undefined && u.definitionId === leader,
      ...(lta ? { mutator: mutatorOf(lta, u.definitionId) } : {}),
    })),
    spells: battle.spells.map((s) => ({ icon: s.ability?.icon ?? "", level: s.ability?.level ?? 0 })),
    power: units.reduce((p, u) => p + BigInt(u.powerRating), 0n) + battle.spells.reduce((p, s) => p + BigInt(s.powerRating), 0n),
    rank: league ? { nameKey: league.nameKey, icon: league.icon } : null,
    score,
    kothRank,
  };
}

/** The icon of the first showdown bonus whose units include the unit ("" when it has none); null: no bonus names it. */
export function mutatorOf(lta: Pick<LimitedTimeArena, "mutators">, definitionId: bigint): string | null {
  const m = lta.mutators.find((x) => x.units.includes(definitionId));
  return m ? m.icon : null;
}

/** the image names a side shows (to locate before binding) */
export const vsIcons = (side: VsSide): string[] =>
  [side.avatar, side.frame, ...side.units.flatMap((u) => [u.portrait, ...(u.stone ? [u.stone] : []), ...(u.mutator ? [u.mutator] : [])]), ...side.spells.map((s) => s.icon), ...(side.rank ? [side.rank.icon] : [])].filter(Boolean);

/** spell faces (the tournament, club wars) or card backs (the arena, friendly brawl) */
const showsFronts = (m: VsMatch) => m === "koth" || m === "clubWar";

/** Binds both sides (a side without data is hidden) and what the match shows. */
export function applyVsBindings(view: UiTree, match: VsMatch, local: VsSide | null, remote: VsSide | null, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const r = view.root;
  const layout = vsLayout(match);
  setActive(r.find(layout.root.versus), match !== "socialPvp");
  setActive(r.find(layout.root.coop), false);
  for (const [path, side] of [
    [layout.root.local, local],
    [layout.root.remote, remote],
  ] as const) {
    const c = r.find(path);
    setActive(c, !!side);
    if (side) bindSide(c, layout.side, side, match, loc, look, icons);
  }
}

function bindSide(c: UiNode, VS_SIDE: VsLayout["side"], side: VsSide, match: VsMatch, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const avatar = c.find(VS_SIDE.avatar);
  setActive(avatar, setTexture(avatar, icons.get(side.avatar)));
  const frame = c.find(VS_SIDE.frame);
  setActive(frame, setTexture(frame, icons.get(side.frame)));
  setText(c.find(VS_SIDE.name), side.name);
  setText(c.find(VS_SIDE.club), side.club);
  setText(c.find(VS_SIDE.power), loc.t("SQUAD_SELECT_SQUAD_POWER", abbreviated(side.power)));
  VS_SIDE.units.forEach((p, i) => {
    const item = c.find(p);
    const u = side.units[i];
    // every card waits hidden; a bound one shows as it flies in
    setActive(item, false);
    if (!u) return;
    bindCard(item, u, look, icons);
    for (const off of UNIT_OFF) setActive(item.find(off), false);
    setActive(item.find(UNIT_LEADER), u.leader);
    const mark = VS_SIDE.mutators?.[i];
    if (mark) {
      const m = c.find(mark);
      const data = m.find(MUTATOR.icon);
      const shown = u.mutator ? setTexture(data, icons.get(u.mutator)) : false;
      setActive(data, shown);
      setActive(m.find(MUTATOR.plain), u.mutator === "" || (!!u.mutator && !shown));
    }
  });
  const fronts = showsFronts(match);
  setActive(c.find(VS_SIDE.cardBacks), !fronts);
  setActive(c.find(VS_SIDE.cardFronts), fronts);
  VS_SIDE.backs.forEach((p, i) => setActive(c.find(p), side.spells.length > i));
  VS_SIDE.spells.forEach((p, i) => {
    const item = c.find(p);
    const s = side.spells[i];
    setActive(item, !!s);
    if (!s) return;
    const icon = item.find(SPELL.icon);
    setActive(icon, setTexture(icon, icons.get(s.icon)));
    setText(item.find(SPELL.level), String(s.level));
    for (const off of SPELL_OFF) setActive(item.find(off), false);
  });
  setActive(c.find(VS_SIDE.pvpStats), match === "pvp");
  setActive(c.find(VS_SIDE.kothStats), match === "koth");
  const rankIcon = c.find(VS_SIDE.rankIcon);
  setActive(rankIcon, !!side.rank && setTexture(rankIcon, icons.get(side.rank.icon)));
  if (side.rank) setText(c.find(VS_SIDE.rankName), loc.t(side.rank.nameKey));
  setText(c.find(VS_SIDE.score), abbreviated(side.score));
  setText(c.find(VS_SIDE.kothRank), loc.t("KOTH_LOBBY_OPPONENT_RANK", abbreviated(side.kothRank)));
}

/**
 * The VS view bound for a battle: the local player's side from the bootstrap player with the battle's player id, the
 * opponent's from the other one; with its images.
 */
export async function loadVs(session: Session, bootstrap: Pick<BattleLib_Bootstrap, "players">, playerId: number, opponent: Player, versus: Versus): Promise<{ transition: VsTransition; images: Scene["images"] }> {
  const layout = vsLayout(versus.match);
  const [tree, gd, me] = await Promise.all([session.assets.prefab(layout.view), session.gamedata("inventoryItem", "pvpRank", "constants"), session.player()]);
  const mine = bootstrap.players.find((p) => p.playerId === playerId);
  const theirs = bootstrap.players.find((p) => p !== mine);
  const local = mine ? vsSide(me, mine, gd, session.loc, versus.kothRanks?.player ?? 0n, versus.lta) : null;
  const remote = theirs ? vsSide(opponent, theirs, gd, session.loc, versus.kothRanks?.opponent ?? 0n, versus.lta) : null;
  const icons = await locateIcons(session.assets, [...(local ? vsIcons(local) : []), ...(remote ? vsIcons(remote) : [])]);
  applyVsBindings(tree, versus.match, local, remote, session.loc, rosterLook(gd), icons);
  const images = await sceneImages(session.assets, [tree]);
  return { transition: new VsTransition(tree, vsSettings(tree, versus.match), { local: local?.units.length ?? 0, remote: remote?.units.length ?? 0 }, versus.match), images };
}

// ---- the timed sequences -------------------------------------------------------------------------------------------

/** The prefab's timings (serialized fields of the view and of each squad widget). */
export interface VsSettings {
  /** seconds after the view shows before the cards fly in */
  waitBeforeCards: number;
  /** seconds the background takes to fade out */
  backgroundFade: number;
  cardMove: number;
  nextCard: number;
  spellTurn: number;
  avatarMove: number;
  punch: number;
  /** the spell cards' z rotation shown (to) and hidden (from), degrees, per side */
  spellAngles: { local: { from: number; to: number }; remote: { from: number; to: number } };
}

/** seconds from the battle's start to the cards flying out, and from then to the background fading */
export const HIDE_CARDS_S = 1;
export const FADE_OUT_S = 1.2;
/** seconds after the wipe is gone before the loading line shows */
export const LOADING_AFTER_S = 0.5;
/** the cards' scale punch: its size, vibrato and elasticity */
const PUNCH = { size: 0.1, vibrato: 10, elasticity: 1 };

const num = (n: UiNode, key: string): number | undefined => {
  for (const c of n.components) {
    const v = c.numberRefs?.[key];
    if (typeof v === "number") return v;
  }
  return undefined;
};

/** The timings the view's prefab holds (a missing one: the v29 value). */
export function vsSettings(view: UiTree, match: VsMatch = "pvp"): VsSettings {
  const root = view.root;
  const layout = vsLayout(match);
  const local = root.find(layout.root.local);
  const remote = root.find(layout.root.remote);
  const tw = (k: string, d: number) => num(local, `_tweenTime.${k}`) ?? d;
  return {
    waitBeforeCards: num(root, "_serializedFields.WaitBeforeShowingCards") ?? 0.7,
    backgroundFade: num(root, "_serializedFields.BackgroundFadeDurationS") ?? 2,
    cardMove: tw("CardTweenInOut", 0.1),
    nextCard: tw("NextCardWaiting", 0.2),
    spellTurn: tw("SpellCardRotation", 0.3),
    avatarMove: tw("PlayerAvatarTransInOut", 0.25),
    punch: tw("CardScalePunch", 0.5),
    spellAngles: {
      local: { from: num(local, "_spellCardRotation.from") ?? 0, to: num(local, "_spellCardRotation.to") ?? -30 },
      remote: { from: num(remote, "_spellCardRotation.from") ?? -50, to: num(remote, "_spellCardRotation.to") ?? 0 },
    },
  };
}

const clamp01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t);
/** how far a tween of `d` seconds is `at` seconds in, eased (a tween of no length is done once it starts) */
const progress = (at: number, d: number) => (d > 0 ? evaluate(Ease.OutQuad, clamp01(at / d), 1) : at >= 0 ? 1 : 0);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

interface SideMotion {
  /** the bound unit cards, in order */
  cards: UiNode[];
  cardStart: { x: number; y: number };
  cardEnd: { x: number; y: number };
  /** the spell cards' container shown (backs or fronts), if any */
  spells: UiNode | null;
  angles: { from: number; to: number };
  avatar: UiNode | null;
  avatarStart: { x: number; y: number };
}

export type VsPhase = "cards" | "leaving" | "gone";

export class VsTransition {
  /** seconds since the view showed */
  private t = 0;
  /** seconds since the battle started (null: not yet) */
  private sinceStart: number | null = null;
  /** seconds since the wipe went (null: still there) */
  private sinceWipe: number | null = null;
  private readonly sides: SideMotion[];
  private readonly path: PunchPath;
  private readonly bg: { alpha: number } | null;
  private readonly loadingRoot: UiNode;
  private readonly loading: UiNode;
  /** turned off as the battle starts (null: nothing is) */
  private readonly offOnStart: UiNode | null;

  constructor(
    readonly tree: UiTree,
    private readonly s: VsSettings,
    /** the unit cards bound per side (local, remote) */
    counts: { local: number; remote: number },
    readonly match: VsMatch = "pvp",
  ) {
    const r = tree.root;
    const { root: VS, side: VS_SIDE, offOnStart } = vsLayout(match);
    this.offOnStart = offOnStart ? r.find(offOnStart) : null;
    this.path = punchPath([PUNCH.size, PUNCH.size, PUNCH.size], s.punch, PUNCH.vibrato, PUNCH.elasticity);
    const g = r.find(VS.bg).component("CanvasGroup");
    this.bg = g ?? null;
    this.loadingRoot = r.find(VS.loadingRoot);
    this.loading = r.find(VS.loading);
    this.sides = [
      [VS.local, counts.local, s.spellAngles.local],
      [VS.remote, counts.remote, s.spellAngles.remote],
    ].flatMap(([path, count, angles]) => {
      const c = r.find(path as string);
      if (!c.active) return [];
      const pos = (p: string) => ({ ...(c.find(p).rect?.anchoredPosition ?? { x: 0, y: 0 }) });
      const cards = VS_SIDE.units.slice(0, count as number).map((p) => c.find(p));
      // each card is scaled by its own punch: its own scale object
      for (const card of cards) card.scale = { x: 1, y: 1 };
      const backs = c.find(VS_SIDE.cardBacks);
      const fronts = c.find(VS_SIDE.cardFronts);
      const spells = backs.active ? backs : fronts.active ? fronts : null;
      const avatar = VS_SIDE.avatarObject ? c.find(VS_SIDE.avatarObject) : null;
      return [{ cards, cardStart: pos(VS_SIDE.start), cardEnd: pos(VS_SIDE.end), spells, angles: angles as { from: number; to: number }, avatar: avatar?.rect ? avatar : null, avatarStart: pos(VS_SIDE.start) }];
    });
    this.apply();
  }

  get phase(): VsPhase {
    if (this.sinceStart === null) return "cards";
    return this.sinceStart < HIDE_CARDS_S + FADE_OUT_S + this.s.backgroundFade ? "leaving" : "gone";
  }

  /** the view stands over the battle (taps do not reach it) until its background starts fading */
  get covers(): boolean {
    return this.sinceStart === null || this.sinceStart < HIDE_CARDS_S + FADE_OUT_S;
  }

  /** the loading line shows */
  get loadingShown(): boolean {
    return this.loading.active && this.loadingRoot.active;
  }

  /** the wipe over the view has gone: the loading line shows a moment later */
  wipeGone(): void {
    if (this.sinceWipe === null) this.sinceWipe = 0;
  }

  /** the battle's first encounter starts: the cards fly out and the view fades */
  battleStarts(): void {
    if (this.sinceStart === null) this.sinceStart = 0;
  }

  advance(dt: number): void {
    this.t += dt;
    if (this.sinceWipe !== null) this.sinceWipe += dt;
    if (this.sinceStart !== null) this.sinceStart += dt;
  }

  /** Binds the frame onto the view (nothing is allocated). */
  apply(): void {
    const s = this.s;
    const tIn = this.t - s.waitBeforeCards;
    const out = this.sinceStart === null ? null : this.sinceStart - HIDE_CARDS_S;
    for (const side of this.sides) {
      const n = side.cards.length;
      for (let i = 0; i < n; i++) {
        const card = side.cards[i]!;
        const rect = card.rect;
        // flying out: the spells turn away first, then the cards leave one after another
        const leaving = out !== null && out >= 0;
        const from = leaving ? side.cardEnd : side.cardStart;
        const to = leaving ? side.cardStart : side.cardEnd;
        const at = leaving ? out - s.spellTurn - i * s.nextCard : tIn - i * s.nextCard;
        // a card waits hidden until it flies in; flying out, it waits where it landed
        setActive(card, leaving || at >= 0);
        const p = at < 0 ? 0 : progress(at, s.cardMove);
        if (rect) {
          rect.anchoredPosition.x = lerp(from.x, to.x, p);
          rect.anchoredPosition.y = lerp(from.y, to.y, p);
        }
        const k = 1 + punchAt(this.path, at - s.cardMove);
        card.scale.x = k;
        card.scale.y = k;
      }
      if (side.spells) {
        const shownAt = tIn - ((n - 1) * s.nextCard + s.cardMove + s.punch);
        if (out !== null && out >= 0) {
          setActive(side.spells, out < s.spellTurn);
          side.spells.rotZ = lerp(side.angles.to, side.angles.from, progress(out, s.spellTurn));
        } else {
          setActive(side.spells, n > 0 && shownAt >= 0);
          side.spells.rotZ = lerp(side.angles.from, side.angles.to, progress(shownAt, s.spellTurn));
        }
      }
      if (side.avatar?.rect) {
        const a = side.avatar.rect.anchoredPosition;
        const k = out !== null && out >= 0 ? 1 - progress(out, s.avatarMove) : progress(tIn, s.avatarMove);
        a.x = lerp(side.avatarStart.x, 0, k);
        a.y = lerp(side.avatarStart.y, 0, k);
      }
    }
    const fade = this.sinceStart === null ? -1 : this.sinceStart - HIDE_CARDS_S - FADE_OUT_S;
    if (this.offOnStart) setActive(this.offOnStart, fade < 0);
    setActive(this.loading, this.sinceWipe !== null && this.sinceWipe >= LOADING_AFTER_S);
    if (this.bg) this.bg.alpha = fade < 0 ? 1 : 1 - progress(fade, s.backgroundFade);
  }
}

/** What the VS view shows (tests and the end-to-end hook); `marks`: each unit card's bonus mark ("icon", "plain", "none"). */
export function vsTexts(
  view: UiTree,
  match: VsMatch = "pvp",
): { versus: boolean; loading: boolean; sides: { name: string; club: string; cards: number; spells: number; rank: string; score: string; kothRank: string; pvpStats: boolean; kothStats: boolean; leader: number; marks: string[] }[] } {
  const r = view.root;
  const { root: VS, side: VS_SIDE } = vsLayout(match);
  const sides = [VS.local, VS.remote].flatMap((p) => {
    const c = r.find(p);
    if (!c.active) return [];
    const backs = c.find(VS_SIDE.cardBacks);
    const spells = backs.active ? VS_SIDE.backs.filter((b) => c.find(b).active).length : VS_SIDE.spells.filter((s) => c.find(s).active).length;
    const shown = VS_SIDE.units.filter((u) => c.find(u).active).length;
    return [
      {
        name: textOf(c.find(VS_SIDE.name)),
        club: textOf(c.find(VS_SIDE.club)),
        cards: shown,
        spells,
        rank: textOf(c.find(VS_SIDE.rankName)),
        score: textOf(c.find(VS_SIDE.score)),
        kothRank: textOf(c.find(VS_SIDE.kothRank)),
        pvpStats: c.find(VS_SIDE.pvpStats).active,
        kothStats: c.find(VS_SIDE.kothStats).active,
        leader: VS_SIDE.units.findIndex((u) => c.find(u).find(UNIT_LEADER).active),
        marks: (VS_SIDE.mutators ?? []).slice(0, shown).map((m) => (c.find(m).find(MUTATOR.icon).active ? "icon" : c.find(m).find(MUTATOR.plain).active ? "plain" : "none")),
      },
    ];
  });
  return { versus: r.find(VS.versus).active && r.find(VS.loading).active && r.find(VS.loadingRoot).active, loading: r.find(VS.loading).active && r.find(VS.loadingRoot).active, sides };
}
