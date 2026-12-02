// The social section: its tab column (ui_view_socialtabview, bound by friends-bindings.ts) over each tab's screen and
// the currency header. The CLUB tab shows the player's club lobby (or the club list without a club), REQUESTS the club's
// donation and support requests, FRIENDS the friend list, CHAT the club chat and INVITES (without a club) the club
// invites, the friendly brawl tab the friend list as the brawl list; a tab tapped replaces the screen (back still
// leaves the section).
import type { Screen, Session } from "../app";
import type { Player } from "../gen/serverproto_pb";
import type { UiNode, UiTree } from "../ui/tree";
import { clubChatScreen } from "./club-chat";
import { clubInvitesScreen } from "./club-invites";
import { clubRequestsScreen } from "./club-requests";
import { clubScreen } from "./club-hub";
import { applySocialTabBindings, SOCIAL_TAB, SOCIAL_VIEW, socialTabs, type SocialTab } from "./friends-bindings";
import { friendsScreen } from "./friends";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { hudFor, HUD_TABLES } from "./hud-config";
import { sectionScreen, type Nav, type ScreenFactory } from "./nav";

/** The screen of a social tab (none: a feature of its own), as a screen of the social section. */
export function socialTabScreen(tab: SocialTab): ScreenFactory | null {
  const make = tabScreen(tab);
  return make && sectionScreen("social", make);
}

function tabScreen(tab: SocialTab): ((nav: Nav) => Screen) | null {
  switch (tab) {
    case "club":
      return (n) => clubScreen(n);
    case "requests":
      return (n) => clubRequestsScreen(n);
    case "friends":
      return (n) => friendsScreen(n);
    case "chat":
      return (n) => clubChatScreen(n);
    case "invites":
      return (n) => clubInvitesScreen(n);
    case "socialPvp":
      return (n) => friendsScreen(n, { brawls: true });
    default:
      return null;
  }
}

/** The tab column (with `open` selected) and the header, bound for the player. */
export async function loadSocialFrame(session: Session, open: SocialTab, screen: "social" | "clubHub"): Promise<{ social: UiTree; hud: UiTree; player: Player }> {
  const [player, social, hud, gd] = await Promise.all([session.player(), session.assets.prefab(SOCIAL_VIEW), session.assets.prefab(HUD_VIEW), session.gamedata(...HUD_TABLES)]);
  applySocialTabBindings(social, player, open);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, screen));
  return { social, hud, player };
}

/**
 * A tap on the header or the tab column (the nodes under it in each): back, home, or another tab (its screen replaces
 * this one; a tab without one here is logged). True when the tap was theirs.
 */
export function tapSocialFrame(nav: Nav, frame: { social: UiTree; hud: UiTree; player: Player }, open: SocialTab, onSocial: readonly UiNode[], onHud: readonly UiNode[]): boolean {
  if (onHud.includes(frame.hud.root.find(HUD_BACK))) {
    nav.back();
    return true;
  }
  if (onHud.includes(frame.hud.root.find(HUD_HOME))) {
    nav.home();
    return true;
  }
  for (const t of socialTabs(frame.player)) {
    if (t === open || !onSocial.includes(frame.social.root.find(SOCIAL_TAB[t].tab))) continue;
    const make = socialTabScreen(t);
    if (make) nav.replace(make);
    else nav.log(new Error("That part of the social section is not in this client yet."));
    return true;
  }
  return false;
}
