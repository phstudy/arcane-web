// A friendly brawl's result views: over the results backdrop, the brawl's players view (both players' avatars,
// levels and names, the winner's and the loser's shields, CHALLENGE AGAIN) and the brawl's own victory or defeat view
// (the arena's layout: the season score, stars, the rewards, the daily arena pack). CONTINUE goes back to the social
// section's friendly brawl list; CHALLENGE AGAIN challenges the same friend again (the light scrim at once) and opens
// the new challenge's lobby (a refusal is said with its response code's text).
// Paths start below the views' roots and were read from the v29 prefabs.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { PvpRankRewardPreviewRequestSchema, PvpRankRewardPreviewResponseSchema, SocialPvpInviteActions, type MultiplayerBattleResultResponse, type PlayerProfileSimple } from "../gen/serverproto_pb";
import { RpcFailed } from "../net/connection";
import { rpcErrorKey } from "../net/rpc-error-keys";
import { NO_SCRIM, read } from "../server-requests";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { avatarIcon, locateAvatars } from "./avatar";
import { locateIcons, setTexture } from "./bind";
import { REASON_KEYS } from "./battle-result";
import { keepingContent, type BattleOutcome, type BattleResultView, type Nav } from "./nav";
import { applyBackdropBindings, applyPvpResultBindings, BACKDROP_VIEW, pvpResultTexts, RESULT } from "./pvp-bindings";
import { dailyPack, leagueOf, PVP_TABLES, seasonActive, seasonScore } from "./pvp-data";
import { rewardsOf } from "./reward-items";
import { backToBrawls, brawlLobbyScreen, challengeOf, modifyChallenge } from "./social-pvp";
import { sceneImages } from "./view-canvas";
import { serverNow } from "../net/server-clock";

export const BRAWL_VICTORY_VIEW = "ui_view_socialpvpbattleresultsvictoryview";
export const BRAWL_DEFEAT_VIEW = "ui_view_socialpvpbattleresultsdefeatview";
export const BRAWL_PLAYERS_VIEW = "ui_view_socialpvpbattleresultsview";
const P = "Overlay Canvas/PlayerProfiles";
/** the players view's two players: the player first, then the opponent */
export const BRAWL_PLAYERS = [
  { avatar: `${P}/Player1/PlayerAvatar/Avatar`, frame: `${P}/Player1/PlayerAvatar/Frame`, level: `${P}/Player1/Level (1)`, name: `${P}/Player1/playerName`, win: `${P}/Player1/Shilds (1)/win`, lose: `${P}/Player1/Shilds (1)/loose` },
  { avatar: `${P}/Player2/PlayerAvatar/Avatar`, frame: `${P}/Player2/PlayerAvatar/Frame`, level: `${P}/Player2/Level (2)`, name: `${P}/Player2/playerName (1)`, win: `${P}/Player2/Shilds (1)/win`, lose: `${P}/Player2/Shilds (1)/loose` },
] as const;
export const CHALLENGE_AGAIN = "Overlay Canvas/ChallengeAgainButton";

/** a player as the players view shows them */
export interface BrawlPlayer {
  name: string;
  level: bigint;
  avatar?: ImageRef;
}

/** The players view: the player and the opponent, each with the winner's shield or the loser's. */
export function applyBrawlPlayersBindings(view: UiTree, me: BrawlPlayer, opponent: BrawlPlayer, won: boolean, loc: { t(key: string, ...args: unknown[]): string }): void {
  const root = view.root;
  [me, opponent].forEach((p, i) => {
    const at = BRAWL_PLAYERS[i]!;
    setActive(root.find(at.avatar), setTexture(root.find(at.avatar), p.avatar));
    setActive(root.find(at.frame), false);
    setText(root.find(at.level), loc.t("HOME_PLAYER_LEVEL", p.level));
    setText(root.find(at.name), p.name);
    const winner = i === 0 ? won : !won;
    setActive(root.find(at.win), winner);
    setActive(root.find(at.lose), !winner);
  });
}

export function brawlPlayersTexts(view: UiTree): { names: string[]; winners: boolean[] } {
  const root = view.root;
  return { names: BRAWL_PLAYERS.map((p) => textOf(root.find(p.name))), winners: BRAWL_PLAYERS.map((p) => root.find(p.win).active) };
}

/** CHALLENGE AGAIN: the same friend challenged again; its answer opens the lobby (after the battle is left). */
export async function challengeAgain(nav: Nav, opponent: PlayerProfileSimple, leave: () => void, refuse: (text: string) => void): Promise<void> {
  try {
    const res = await modifyChallenge(nav.session, SocialPvpInviteActions.CHALLENGE_INVITE, opponent.id);
    if (res === "busy") return;
    leave();
    nav.push(keepingContent((n) => brawlLobbyScreen(n, challengeOf(res, opponent))));
  } catch (e) {
    if (e instanceof RpcFailed) return refuse(nav.session.loc.t(rpcErrorKey(e.code)));
    nav.log(e);
  }
}

/** The friendly brawl's result views (see the file comment); `opponent` is the friend the battle was against. */
export async function brawlResult(session: Session, end: BattleOutcome<MultiplayerBattleResultResponse>, opponent: PlayerProfileSimple | null, now: () => number = serverNow): Promise<BattleResultView> {
  const won = end.won;
  const [gd, player, preview, backdrop, players, result] = await Promise.all([
    session.gamedata(...PVP_TABLES),
    session.player(),
    read(session, "pvp_rank_reward_preview", create(PvpRankRewardPreviewRequestSchema, {}), PvpRankRewardPreviewResponseSchema, NO_SCRIM).catch(() => null),
    session.assets.prefab(BACKDROP_VIEW),
    session.assets.prefab(BRAWL_PLAYERS_VIEW),
    session.assets.prefab(won ? BRAWL_VICTORY_VIEW : BRAWL_DEFEAT_VIEW),
  ]);
  const score = end.response?.pvpScore?.currentSeasonScore ?? seasonScore(player);
  const league = leagueOf(gd, score);
  const rewards = rewardsOf((end.response?.inventoryDelta?.items ?? []).filter((i) => i.count > 0n), gd);
  const [icons, avatars] = await Promise.all([
    locateIcons(session.assets, [...(league ? [league.icon] : []), ...rewards.map((r) => r.icon)]),
    locateAvatars(session.assets, gd, [player.avatarId, ...(opponent ? [opponent.avatarId] : [])], avatarIcon),
  ]);
  const t = now();
  applyBackdropBindings(backdrop, won);
  applyBrawlPlayersBindings(
    players,
    { name: player.username, level: player.level, ...(avatars.get(player.avatarId) ? { avatar: avatars.get(player.avatarId)! } : {}) },
    { name: opponent?.username ?? "", level: opponent?.level ?? 0n, ...(opponent && avatars.get(opponent.avatarId) ? { avatar: avatars.get(opponent.avatarId)! } : {}) },
    won,
    session.loc,
  );
  const reasonKey = REASON_KEYS[end.reason];
  applyPvpResultBindings(
    result,
    {
      won,
      score,
      league,
      stars: won ? end.stars : 0,
      reason: reasonKey ? session.loc.t(reasonKey) : "",
      rewards,
      seasonActive: preview ? seasonActive(preview.seasonStartTime, preview.seasonEndTime, t) : true,
      nextSeasonIn: preview ? Number(preview.nextSeasonStartTime) - t : 0,
      pack: dailyPack(player, gd, t, "social"),
    },
    session.loc,
    icons,
  );
  const trees = [backdrop, players, result];
  const images = await sceneImages(session.assets, trees);
  const cont = (): UiNode => result.root.find(RESULT.continue);
  return {
    trees,
    images,
    continueNode: cont,
    tap(on) {
      if (on.includes(cont())) return { run: ({ nav }) => backToBrawls(nav) };
      if (on.includes(players.root.find(CHALLENGE_AGAIN)) && opponent?.id) return { run: ({ nav, leave, refuse }) => void challengeAgain(nav, opponent, leave, refuse) };
      return undefined;
    },
    texts: () => ({ view: "result", ...brawlPlayersTexts(players), ...pvpResultTexts(result) }),
  };
}
