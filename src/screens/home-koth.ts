// The home screen's tournament tile: the player's rank, the day's battles used of all (while no attack cooldown runs)
// or the cooldown's time left; a tap opens the tournament. The daily prizes the server owes since the last payout are
// asked for on a change of screen once the payout time has passed (content-update.ts, with sendKothPayout here).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Loc } from "../content/loc";
import { HomeKothRequestSchema, HomeKothResponseSchema, KothSendPayoutRequestSchema, KothSendPayoutResponseSchema, type HomeKothResponse } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { formatTimeLeft } from "../ui/time-format";
import { abbreviated } from "../ui/number-format";
import { NO_SCRIM, read, sendOnce } from "../server-requests";
import { showUnlockedPart } from "./lockable-features";

const KOTH = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons/Koth";
export const HOME_KOTH = {
  tile: KOTH,
  unlocked: `${KOTH}/Unlocked`,
  rank: `${KOTH}/Unlocked/Rank Label`,
  cooldown: `${KOTH}/Unlocked/Attack Cooldown timer label`,
  attempts: `${KOTH}/Unlocked/Attempts Label`,
  badge: `${KOTH}/Unlocked/Badge`,
} as const;

/** Binds the tile: rank, the battles used of the day's (shown while no cooldown runs), else the cooldown left. */
export function applyHomeKoth(home: UiTree, res: Pick<HomeKothResponse, "currentRank" | "attemptsRemaining" | "attackCooldownEndTime">, dailyAttacks: number, now: number, loc: Pick<Loc, "t">): void {
  const root = home.root;
  showUnlockedPart(root.find(HOME_KOTH.unlocked), true);
  setText(root.find(HOME_KOTH.rank), abbreviated(BigInt(res.currentRank)));
  setText(root.find(HOME_KOTH.attempts), `${Math.max(0, dailyAttacks - res.attemptsRemaining)} / ${dailyAttacks}`);
  const left = Number(res.attackCooldownEndTime) - 1 - now;
  setActive(root.find(HOME_KOTH.attempts), left <= 0);
  setActive(root.find(HOME_KOTH.cooldown), left > 0);
  if (left > 0) setText(root.find(HOME_KOTH.cooldown), formatTimeLeft(left, loc));
}

export function homeKothTexts(home: UiTree): { attempts: string | null; cooldown: string | null } {
  const root = home.root;
  const shown = (p: string) => (root.find(p).active ? textOf(root.find(p)) : null);
  return { attempts: shown(HOME_KOTH.attempts), cooldown: shown(HOME_KOTH.cooldown) };
}

export const homeKoth = (session: Session) => read(session, "home_koth", create(HomeKothRequestSchema, {}), HomeKothResponseSchema, NO_SCRIM);

/**
 * Asks the server for the tournament prizes due (a change of screen does once the payout time has passed:
 * content-update.ts); the answer's next payout time keeps it from asking again until then. One request out at a time.
 */
export async function sendKothPayout(session: Session): Promise<void> {
  await sendOnce(session, "koth payout", NO_SCRIM, async (send) => {
    const res = await send.call("koth_send_payout", create(KothSendPayoutRequestSchema, {}), KothSendPayoutResponseSchema);
    await session.applyPlayer({ kothPayoutTimestamp: res.kothPayoutTimestamp });
  });
}
