// The home screen's event tiles in the world: SUMMONER CHALLENGES with today's challenges used of all
// (home_daily_events), and LIMITED TIME EVENTS with the event group in the marquee, its title and description and when
// it begins or ends (home_scheduled_events). Paths start below the home view's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import type { HomeDailyEventsResponse, HomeScheduledEventsResponse } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { showUnlockedPart } from "./lockable-features";
import { dailyCount, marquee, MarqueeTurns } from "./events-data";

/** the marquee group the home portal shows, for the page's lifetime (home shown again goes on with it) */
export const homeMarqueeTurns = new MarqueeTurns();

const WORLD = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons";
export const HOME_EVENTS = {
  /** SUMMONER CHALLENGES: opens the daily events */
  challenges: `${WORLD}/Challenges`,
  challengesUnlocked: `${WORLD}/Challenges/Unlocked`,
  challengesProgress: `${WORLD}/Challenges/Unlocked/Progress`,
  /** LIMITED TIME EVENTS: opens the scheduled events */
  event: `${WORLD}/Event`,
  title: `${WORLD}/Event/Event Title`,
  description: `${WORLD}/Event/Event Desc`,
  eventsText: `${WORLD}/Event/Events Text`,
  unlocked: `${WORLD}/Event/Unlocked`,
  timer: `${WORLD}/Event/Unlocked/Event Timer`,
  timerPrefix: `${WORLD}/Event/Unlocked/Event Timer/Event Timer Prefix`,
  badge: `${WORLD}/Event/Unlocked/Badge`,
} as const;

/** The challenges tile: "used / total" today, hidden without challenges. */
export function applyHomeDailyEvents(view: UiTree, res: Pick<HomeDailyEventsResponse, "availableBattles" | "totalBattles">): void {
  const root = view.root;
  const text = dailyCount(res.availableBattles, res.totalBattles);
  showUnlockedPart(root.find(HOME_EVENTS.challengesUnlocked), text !== null);
  if (text !== null) setText(root.find(HOME_EVENTS.challengesProgress), text);
}

/** The events tile: the marquee group of turn `turn`: its title and description (else "LIMITED TIME EVENTS") and its timer. */
export function applyHomeScheduledEvents(view: UiTree, res: Pick<HomeScheduledEventsResponse, "eventGroups" | "scheduledEvents">, loc: Loc, now: number, turn = 0): void {
  const root = view.root;
  const m = marquee(res.eventGroups, res.scheduledEvents, now, turn);
  const titled = !!m?.titled;
  setActive(root.find(HOME_EVENTS.title), titled);
  setActive(root.find(HOME_EVENTS.description), titled);
  setActive(root.find(HOME_EVENTS.eventsText), !titled && !!m);
  if (m) {
    setText(root.find(HOME_EVENTS.title), loc.t(m.titleKey));
    setText(root.find(HOME_EVENTS.description), loc.t(m.descKey));
  }
  showUnlockedPart(root.find(HOME_EVENTS.unlocked), !!m?.timer);
  if (m?.timer) {
    setText(root.find(HOME_EVENTS.timerPrefix), loc.t(m.timer.prefixKey));
    setText(root.find(HOME_EVENTS.timer), formatTimeLeft(m.timer.at - now, loc));
  }
}

export function homeEventTexts(view: UiTree): { challenges: string | null; title: string | null; timer: string | null } {
  const root = view.root;
  return {
    challenges: root.find(HOME_EVENTS.challengesUnlocked).active ? textOf(root.find(HOME_EVENTS.challengesProgress)) : null,
    title: root.find(HOME_EVENTS.title).active ? textOf(root.find(HOME_EVENTS.title)) : null,
    timer: root.find(HOME_EVENTS.unlocked).active ? `${textOf(root.find(HOME_EVENTS.timerPrefix))} ${textOf(root.find(HOME_EVENTS.timer))}` : null,
  };
}
