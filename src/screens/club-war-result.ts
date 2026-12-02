// A club war battle's result (ui_view_clubwarbattleresultsvictoryview / ui_view_clubwarbattleresultsdefeatview): the
// attacking club (the player's) and the defending club in their team widgets, each from its score before the battle
// counting up to its score after it with the points gained counting down beside it, the battle's end reason, the
// collection button, CONTINUE back to the war. When the server did not confirm the result the alert says so (its
// dismiss button closes it). Paths start below each view's root and were read from the v29 prefabs; the view's parts are
// found by its own fields.
import type { Session } from "../app";
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { ClubWar, ClubWarBattleResultResponse, ClubWarClubScoreDelta } from "../gen/serverproto_pb";
import { motion } from "../motion/clock";
import { grouped } from "../ui/number-format";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { REASON_KEYS } from "./battle-result";
import { bindTeamHud, setTeamScore, teamGained, teamTallySeconds } from "./club-war-bindings";
import type { BattleOutcome, BattleResultView, Nav } from "./nav";
import { rosterScreen } from "./roster";
import { sceneImages } from "./view-canvas";

export const CLUB_WAR_VICTORY_VIEW = "ui_view_clubwarbattleresultsvictoryview";
export const CLUB_WAR_DEFEAT_VIEW = "ui_view_clubwarbattleresultsdefeatview";

const F = "_serializedFields.";
const field = (tree: UiTree, name: string): UiNode => refNode(tree.root, tree.root, `${F}${name}`) ?? tree.root.find(`<no field ${name}>`);

/** The clubs' avatar images by avatar item (gamedata inventoryItem icons; one not located is left out). */
export async function clubAvatars(assets: Pick<Assets, "named">, gd: Gamedata, ids: readonly bigint[]): Promise<Map<bigint, ImageRef>> {
  const items = gd.byId("inventoryItem");
  const icon = (id: bigint) => String(items.get(Number(id))?.icon ?? "");
  const located = await locateIcons(assets, ids.map(icon).filter((n) => n.includes("/")));
  return new Map(ids.flatMap((id) => (located.get(icon(id)) ? [[id, located.get(icon(id))!] as const] : [])));
}

/** the attacking (the player's club) and the defending club's score changes of a result */
export function scoreSides(deltas: readonly ClubWarClubScoreDelta[], clubId: string): { attacker: ClubWarClubScoreDelta | null; defender: ClubWarClubScoreDelta | null } {
  let attacker: ClubWarClubScoreDelta | null = null;
  let defender: ClubWarClubScoreDelta | null = null;
  for (const d of deltas) {
    if (d.club?.id === clubId) attacker = d;
    else defender = d;
  }
  return { attacker, defender };
}

/** A team widget's score counting from its old score to the new one, the gained points counting down beside it, then hidden. */
function animateTeamScore(w: UiNode, d: ClubWarClubScoreDelta, threshold: number, play: (t: ReturnType<typeof motion.sequence>) => void): void {
  if (d.newScore === d.oldScore) return;
  const gained = teamGained(w);
  const seconds = teamTallySeconds(w);
  const diff = d.newScore - d.oldScore;
  if (gained) {
    setActive(gained, true);
    setText(gained, grouped(diff));
  }
  const at = (share: number) => {
    setTeamScore(w, d.oldScore + BigInt(Math.round(Number(diff) * share)), threshold);
    if (gained) setText(gained, grouped(BigInt(Math.round(Number(diff) * (1 - share)))));
  };
  if (seconds <= 0) {
    at(1);
    if (gained) setActive(gained, false);
    return;
  }
  const seq = motion.sequence("scaled").appendInterval(seconds);
  seq.onUpdate = () => at(Math.min(1, seq.position / seconds));
  seq.onCompleted(() => {
    at(1);
    if (gained) setActive(gained, false);
  });
  play(seq);
}

/** The result views of a club war battle (`war`: the war the battle was in, `threshold`: its points to win). */
export async function clubWarResult(session: Session, end: BattleOutcome<ClubWarBattleResultResponse>, war: ClubWar, threshold: number): Promise<BattleResultView> {
  const [gd, player, tree] = await Promise.all([session.gamedata("inventoryItem"), session.player(), session.assets.prefab(end.won ? CLUB_WAR_VICTORY_VIEW : CLUB_WAR_DEFEAT_VIEW)]);
  const { attacker, defender } = scoreSides(end.response?.scoreDeltas ?? [], player.clubId);
  const avatars = await clubAvatars(session.assets, gd, [attacker, defender].flatMap((d) => (d?.club ? [d.club.avatarId] : [])));
  const pending: ReturnType<typeof motion.sequence>[] = [];
  const sides: [UiNode, ClubWarClubScoreDelta | null][] = [
    [field(tree, "AttackerScore"), attacker],
    [field(tree, "DefenderScore"), defender],
  ];
  for (const [w, d] of sides) {
    setActive(w, d !== null);
    if (!d) continue;
    bindTeamHud(w, { name: d.club?.name ?? "", avatar: avatars.get(d.club?.avatarId ?? 0n), teamId: Number(d.gdTeamId), score: d.oldScore, threshold });
    animateTeamScore(w, d, threshold, (s) => pending.push(s));
  }
  const reason = REASON_KEYS[end.reason];
  setText(field(tree, "EndReasonLabel"), reason ? session.loc.t(reason) : "");
  // a result the server did not confirm: the alert says so
  const alert = end.response ? "" : session.loc.t(end.won ? "CLUB_WAR_VICTORY_ERROR" : "CLUB_WAR_DEFEAT_ERROR");
  setText(field(tree, "AlertLabel"), alert);
  setActive(field(tree, "AlertContainer"), alert !== "");
  const images = await sceneImages(session.assets, [tree]);
  for (const s of pending) motion.add(s, "scaled");
  const cont = () => field(tree, "ContinueButton");
  return {
    trees: [tree],
    images,
    // the view's world (its world camera's fireworks or bats, its world canvas behind them) under it, as the battle's
    world: { bundle: end.won ? CLUB_WAR_VICTORY_VIEW : CLUB_WAR_DEFEAT_VIEW, prefab: tree.root.name, tree },
    continueNode: cont,
    tap(on) {
      const alertBox = field(tree, "AlertContainer");
      if (alertBox.active) {
        if (on.includes(field(tree, "AlertDismissButton"))) {
          setActive(alertBox, false);
          return "redraw";
        }
        return undefined;
      }
      if (on.includes(cont())) return "leave";
      if (on.includes(field(tree, "InventoryButton"))) return { open: (n: Nav) => rosterScreen(n) };
      return undefined;
    },
    texts: () => ({
      view: end.won ? "clubWarVictory" : "clubWarDefeat",
      clubs: sides.map(([w]) => (w.active ? textOf(refNode(w, w, "_clubNameLabel") ?? w) : "")),
      scores: sides.map(([w]) => (w.active ? textOf(refNode(w, w, "_scoreLabel") ?? w) : "")),
      reason: textOf(field(tree, "EndReasonLabel")),
      alert: field(tree, "AlertContainer").active ? textOf(field(tree, "AlertLabel")) : null,
      war: String(war.definitionId),
    }),
  };
}
