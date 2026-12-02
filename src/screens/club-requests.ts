// The social section's REQUESTS tab (in a club): the club's open item and support requests (club-requests-bindings.ts),
// soonest to expire first, filtered by the toggles (all, items, support). DONATE gives one of the item asked for (the
// player's count and daily donations go down; once each, however often tapped), FULFILL answers a support request,
// FULFILL ALL every support request of the others (then the player is asked for again: the cooldown the server set);
// after each the club's requests and the donations left are asked for again (the day's donations too once their reset
// time passes). FIND (an item the player lacks) belongs to the item finder and says so. The time labels tick.
import { create } from "@bufbuild/protobuf";
import { followHeader } from "./header-energy";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  DonateClubItemRequestSchema,
  DonateClubItemResponseSchema,
  FulfillAllClubSupportRequestSchema,
  FulfillAllClubSupportResponseSchema,
  FulfillClubSupportRequestSchema,
  FulfillClubSupportResponseSchema,
  ClubSchema,
  HomeClubDonationsRequestSchema,
  HomeClubDonationsResponseSchema,
  type Club,
  type Player,
} from "../gen/serverproto_pb";
import { VerticalScroll } from "../ui/scroll";
import type { ImageRef, UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { locateIcons } from "./bind";
import { isInteractable } from "./button-state";
import { applyRequestsBindings, REQ, REQUESTS, REQUESTS_VIEW, requestsTexts } from "./club-requests-bindings";
import { clubRequests, donateState, filtered, type ClubRequest, type RequestFilter } from "./clubs-data";
import type { Nav } from "./nav";
import { claimOnce } from "./reward-claims";
import { loadSocialFrame, tapSocialFrame } from "./social";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";
import { refuse } from "./refusal";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the club's requests show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubRequests?: ReturnType<typeof requestsTexts>;
  }
}

export interface ClubRequestsScene extends Scene {
  trees: [social: UiTree, requests: UiTree, hud: UiTree];
  player: Player;
  gd: Gamedata;
  club: Club | null;
  itemIcons: Map<bigint, ImageRef>;
  avatars: Map<bigint, ImageRef>;
}

const iconOf = (gd: Gamedata, id: bigint) => String(gd.byId("inventoryItem").get(Number(id))?.icon ?? "");

async function addImages(session: Session, scene: ClubRequestsScene): Promise<void> {
  const club = scene.club;
  if (!club) return;
  const items = [...new Set(club.itemRequests.map((r) => r.itemId))].filter((id) => !scene.itemIcons.has(id));
  const icons = await locateIcons(session.assets, items.map((id) => iconOf(scene.gd, id)));
  for (const id of items) {
    const ref = icons.get(iconOf(scene.gd, id));
    if (ref) scene.itemIcons.set(id, ref);
  }
  const owners = [...club.itemRequests.map((r) => r.owner?.avatarId ?? 0n), ...club.supportRequests.map((s) => s.owner?.avatarId ?? 0n)].filter((id) => !scene.avatars.has(id));
  for (const [id, ref] of await locateAvatars(session.assets, scene.gd, owners)) scene.avatars.set(id, ref);
}

/**
 * The club's requests and the player's daily donations as the server holds them (home_club_donations: the donations
 * left and when they come back are the server's, reset by it at the day's end); applied to the player.
 */
async function askDonations(session: Session): Promise<Club> {
  const res = await read(session, "home_club_donations", create(HomeClubDonationsRequestSchema, {}), HomeClubDonationsResponseSchema, NO_SCRIM);
  await session.applyPlayer({ club: { donationsRemaining: BigInt(res.itemDonationsRemaining), donationsReset: res.itemDonationsResetTimestamp } });
  return create(ClubSchema, { itemRequests: res.itemRequests, supportRequests: res.supportRequests });
}

async function loadForSession(session: Session): Promise<ClubRequestsScene> {
  const [frame, gd, requests] = await Promise.all([loadSocialFrame(session, "requests", "social"), session.gamedata("constants", "inventoryItem"), session.assets.prefab(REQUESTS_VIEW)]);
  const club = frame.player.clubId ? await askDonations(session) : null;
  const scene: ClubRequestsScene = { trees: [frame.social, requests, frame.hud], images: new Map(), player: frame.player, gd, club, itemIcons: new Map(), avatars: new Map() };
  await addImages(session, scene);
  scene.images = await sceneImages(session.assets, scene.trees);
  return scene;
}

export interface ClubRequestsOptions {
  load?: (session: Session) => Promise<ClubRequestsScene>;
  now?: () => number;
  tickMs?: number;
}

export function clubRequestsScreen(nav: Nav, options: ClubRequestsOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<ClubRequestsScene>("club-requests", "club requests");
  session.badges.sawClubRequests(); // the item requests made until now no longer badge
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  let disposed = false;
  let filter: RequestFilter = "all";
  let shown: ClubRequest[] = [];

  const say = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const owned = (scene: ClubRequestsScene) => (id: bigint) => scene.player.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
  const rebind = (scene: ClubRequestsScene) => {
    const t = now();
    shown = scene.club ? filtered(clubRequests(scene.club, scene.player.id, t), filter) : [];
    applyRequestsBindings(
      scene.trees[1],
      {
        rows: shown,
        filter,
        owned: owned(scene),
        donationsLeft: scene.player.clubItemDonationsRemaining,
        donationsReset: Number(scene.player.clubItemDonationsResetTimestamp),
        fulfillCooldown: Number(scene.player.clubSupportFulfillCooldownExpireTimestamp),
        itemIcons: scene.itemIcons,
        avatars: scene.avatars,
      },
      t,
      session.loc,
    );
  };
  const redraw = () => {
    view.draw();
    const scene = view.scene;
    if (scene && exposeForTests()) window.__arcaneClubRequests = requestsTexts(scene.trees[1]);
  };
  let asking = false;
  const refresh = async (scene: ClubRequestsScene) => {
    if (!scene.player.clubId || asking) return;
    asking = true;
    try {
      scene.club = await askDonations(session);
    } finally {
      asking = false;
    }
    await addImages(session, scene);
    if (disposed) return;
    rebind(scene);
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (!disposed) redraw();
  };

  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    rebind(scene);
    redraw();
  });

  const donate = async (scene: ClubRequestsScene, r: ClubRequest & { kind: "item" }) => {
    const state = donateState(r.data, owned(scene)(r.data.itemId), scene.player.clubItemDonationsRemaining);
    if (state === "no-item") return refuse(session.assets, view, session.loc.t("CLUB_DONATE_ITEM_COUNT_ZERO"), "default");
    if (state === "none-left") return refuse(session.assets, view, session.loc.t("CLUB_DONATE_ON_COOLDOWN_ALERT"), "default");
    if (state === "full") return;
    try {
      const got = await claimOnce(
        session,
        "club donation",
        LIGHT_SCRIM_AT_ONCE,
        (send) => send.call("donate_club_item", create(DonateClubItemRequestSchema, { requestId: r.data.id }), DonateClubItemResponseSchema),
      );
      if (got === "busy" || disposed) return;
      say("");
      await refresh(scene);
    } catch (e) {
      failed(e);
    }
  };

  const fulfil = async (scene: ClubRequestsScene, r: (ClubRequest & { kind: "support" }) | null) => {
    try {
      await sendOnce(session, "club support", LIGHT_SCRIM_AT_ONCE, async (send) => {
        if (r) {
          const res = await send.call("fulfill_club_support", create(FulfillClubSupportRequestSchema, { requestId: r.data.id }), FulfillClubSupportResponseSchema);
          await session.applyPlayer({ club: { fulfillCooldown: res.nextFulfillAvailableTimestamp } });
        } else {
          await send.call("fulfill_all_club_support", create(FulfillAllClubSupportRequestSchema, {}), FulfillAllClubSupportResponseSchema);
          await session.refresh(); // the fulfil cooldown the server set (its answer carries none)
        }
        if (disposed) return;
        say("");
        await refresh(scene);
      });
    } catch (e) {
      failed(e);
    }
  };

  const scrollBy = (pixels: number) => {
    if (scroll?.byPixels(pixels)) view.invalidate();
  };
  let timer = 0;
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(() => load(session), "the club's requests", (e) => nav.log(e), (scene) => {
    const r = scene.trees[1].root;
    scroll = new VerticalScroll(r.find(REQUESTS.viewport), r.find(REQUESTS.content));
    rebind(scene);
    redraw();
    void fetchMissingImages(session.assets, scene, [scene.trees[1]]).then(() => !disposed && redraw()); // the images the bindings put in
    timer = window.setInterval(() => {
      if (!view.scene || disposed) return;
      const sc = view.scene;
      // the day's donations came back on the server: ask for them again
      if (sc.player.clubId && Number(sc.player.clubItemDonationsResetTimestamp) <= now()) void refresh(sc).catch(failed);
      rebind(sc);
      view.invalidate();
    }, options.tickMs ?? 1000);
  });

  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [social, requests, hud] = scene.trees;
      if (tapSocialFrame(nav, { social, hud, player: scene.player }, "requests", view.hitsIn(0, x, y), view.hitsIn(2, x, y))) return;
      const on = view.hitsIn(1, x, y);
      const root = requests.root;
      for (const f of ["all", "items", "support"] as const) {
        if (!on.includes(root.find(REQUESTS[f]))) continue;
        filter = f;
        scroll?.to(0);
        rebind(scene);
        return redraw();
      }
      if (on.includes(root.find(REQUESTS.fulfillAll))) {
        if (isInteractable(root.find(REQUESTS.fulfillAll))) void fulfil(scene, null);
        return;
      }
      const rows = root.find(REQUESTS.content).children;
      const i = rows.findIndex((row) => on.includes(row));
      const r = shown[i];
      const row = rows[i];
      if (!r || !row) return;
      const at = (p: string) => on.includes(row.find(p)) && row.find(p).active;
      if (r.kind === "item" && at(REQ.donate)) return void donate(scene, r);
      if (r.kind === "item" && at(REQ.find)) return nav.log(new Error("Finding an item is not in this client yet."));
      if (r.kind === "support" && at(REQ.fulfill)) {
        if (isInteractable(row.find(REQ.fulfill))) void fulfil(scene, r);
        else refuse(session.assets, view, session.loc.t("CLUB_SUPPORT_FULFILL_ON_COOLDOWN"), "default");
      }
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(timer);
      stopListening();
      stopHud();
      view.dispose();
      delete window.__arcaneClubRequests;
    },
  };
}
