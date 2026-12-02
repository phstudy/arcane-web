// The quest screen's tab column (ui_view_playeractivitytabview), the same on each of its tabs: a tap on another tab
// opens that tab's screen in this one's place (the passholder season is a screen of its own, opened over it).
import { achievementsScreen } from "./achievements";
import { clubQuestsScreen } from "./club-quests";
import type { Nav } from "./nav";
import { passportScreen } from "./passport";
import { questsScreen } from "./quests";
import { QuestTab, TABS } from "./quests-bindings";
import type { UiNode, UiTree } from "../ui/tree";

/** Opens the tab under the tap (`on`, the tab view's nodes hit) unless it is `current`; false when no other tab was hit. */
export function openQuestTab(nav: Nav, tabs: UiTree, on: readonly UiNode[], current: QuestTab): boolean {
  const tab = (Object.keys(TABS).map(Number) as QuestTab[]).find((t) => on.includes(tabs.root.find(TABS[t])));
  if (tab === undefined || tab === current) return false;
  if (tab === QuestTab.PassportSeason) nav.push((n) => passportScreen(n));
  else nav.replace((n) => (tab === QuestTab.Daily ? questsScreen(n) : tab === QuestTab.Club ? clubQuestsScreen(n) : achievementsScreen(n)));
  return true;
}
