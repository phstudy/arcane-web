// The friendly brawl mode (ui_view_socialpvpmodeview), opened by FRIENDLY BRAWLS of the battle mode selection: the
// friendly brawl tile, whose tap opens the social section's friendly brawl list, and the daily arena pack (the
// arena's widget: locked with its timer, the trophies being earned, OPEN NOW), which can be claimed here too. The
// header shows back and home only. The tile's badge counts the friends' challenges the player missed (the badge
// model's count, from the friend list the mode reads as it opens once friendly brawls are unlocked).
// Paths start below the view's root and were read from the v29 prefab.
import { refuse } from "./refusal";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { create } from "@bufbuild/protobuf";
import { FriendsListRequestSchema, FriendsListResponseSchema, type Player } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { friendlyBrawlsUnlocked } from "./clubs-data";
import { friendRows } from "./friends-data";
import type { Loc } from "../content/loc";
import type { UiTree } from "../ui/tree";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { bindLockableFeatures } from "./lockable-features";
import type { Nav, ScreenFactory } from "./nav";
import { tapPack } from "./pvp";
import { bindPack, pack } from "./pvp-bindings";
import { dailyPack, PVP_TABLES } from "./pvp-data";
import { socialTabScreen } from "./social";
import { sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

export const BRAWL_MODE_VIEW = "ui_view_socialpvpmodeview";
const O = "Overlay Canvas";
export const BRAWL_MODE = {
  enter: `${O}/SocialPvpArena`,
  badge: `${O}/SocialPvpArena/Badge`,
  daily: `${O}/DailyPvpRewardWidget`,
} as const;
export const BRAWL_MODE_PACK = pack(BRAWL_MODE.daily, "Pack", "Pvp Star Count bg", "Pvp Star Count bg/Pvp Star Count", "Claimable VFX Canvas");

const nowS = serverNow;

/** The mode view for the player: the tile (locked as the player has it) and the daily arena pack. */
export function applyBrawlModeBindings(view: UiTree, player: Pick<Player, "unlockedFeatures" | "disabledFeatures">, pack: ReturnType<typeof dailyPack>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  bindLockableFeatures(view, player);
  bindPack(root, BRAWL_MODE_PACK, pack, loc);
}

interface ModeScene extends Scene {
  player: Player;
  gd: Gamedata;
}

/** The friend list as the mode reads it when friendly brawls are unlocked: its rows feed the badges (the missed challenges). */
export async function readModeFriends(session: Pick<Session, "player" | "badges">): Promise<void> {
  if (!friendlyBrawlsUnlocked(await session.player())) return;
  const res = await read(session, "friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema, NO_SCRIM);
  session.badges.set("friends", friendRows(res.friends));
}

async function loadMode(session: Session): Promise<ModeScene> {
  const [gd, player, view, hud] = await Promise.all([
    session.gamedata(...PVP_TABLES),
    session.player(),
    session.assets.prefab(BRAWL_MODE_VIEW),
    session.assets.prefab(HUD_VIEW),
    readModeFriends(session).catch((e: unknown) => console.warn("brawl mode friends:", e)),
  ]);
  applyBrawlModeBindings(view, player, dailyPack(player, gd, nowS(), "social"), session.loc);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "pvpModes"));
  return { trees: [view, hud], images: await sceneImages(session.assets, [view, hud]), player, gd };
}

/** The friendly brawl mode: its tile opens the friendly brawl list; the daily arena pack can be claimed. */
export function brawlModeScreen(nav: Nav, options: { brawls?: ScreenFactory; load?: (s: Session) => Promise<ModeScene> } = {}): Screen {
  const brawls = options.brawls ?? socialTabScreen("socialPvp")!;
  const view = new ViewCanvas<ModeScene>("brawl-mode", "friendly brawl mode");
  const stopHud = followHeader(nav, view);
  view.run(() => (options.load ?? loadMode)(nav.session), "the friendly brawl mode", (e) => nav.log(e));
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tree, hud] = scene.trees as [UiTree, UiTree];
      const on = view.hits(x, y);
      if (on.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (on.includes(hud.root.find(HUD_HOME))) return nav.home();
      if (on.includes(tree.root.find(BRAWL_MODE.enter))) return nav.push(brawls);
      if (on.includes(tree.root.find(BRAWL_MODE_PACK.button))) return void tapPack(nav, scene.player, scene.gd, (t) => refuse(nav.session.assets, view, t, "default"), "social");
    },
  });
  return { el: view.el, dispose: () => (stopHud(), view.dispose()) };
}
