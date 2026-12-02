// The club list (the social section's CLUB tab without a club, or FIND CLUB from a lobby): the clubs the server finds
// (every policy, full ones too; the search field narrows them by name; pages back and forth, one request at a time: a
// search typed meanwhile follows), CREATE CLUB while its cooldown allows (the club form), AUTO JOIN (its popup, then
// any club with room) and the player's own club. A club tapped offers its lobby and, without a club, JOIN / REQUEST TO
// JOIN (a second tap confirms) or cancelling a request out; with a club its lobby opens at once. While the player may
// not join yet (after leaving a club) the time left shows. Joining, creating and auto joining open the player's new
// club's lobby.
import type { Screen, Session } from "../app";
import { followHeader } from "./header-energy";
import type { Gamedata } from "../content/gamedata";
import { FilterClubsResponseSchema, type Club, type FilterClubsRequest, type Player } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { VerticalScroll } from "../ui/scroll";
import { setActive, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { locateAvatars } from "./avatar";
import { isInteractable } from "./button-state";
import { refuse } from "./refusal";
import { autoJoinClub, cancelJoinRequest, createClub, joinClub } from "./club-actions";
import { ClubForm, newClubSettings } from "./club-form";
import { ACTIONS, ACTIONS_VIEW, applyChoices, applyListBindings, AUTOJOIN, AUTOJOIN_VIEW, AVATARS_VIEW, choiceTexts, CREATE_VIEW, formTexts, LIST, LIST_VIEW, listTexts } from "./clubs-bindings";
import { ClubPages, clubChoices, clubConstants, defaultClubAvatar, filteredRequest, joinLockedFor, LIST_FILTER_POLICIES, LIST_FILTER_TYPES, listButtons, listRequest, ownedClubAvatars, policyKey, type Choice, type ClubChoice, type ClubConstants } from "./clubs-data";
import { applyFilterSortBindings, FILTER_SORT_VIEW, filterSortTexts, optionAt, POPUP } from "./collection-bindings";
import { clubHubScreen, clubScreen } from "./club-hub";
import type { Nav } from "./nav";
import { loadSocialFrame, tapSocialFrame } from "./social";
import { closeTextEntry, editText } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { NO_SCRIM, read } from "../server-requests";
import { ConfirmDialog } from "./confirm-dialog";
import { RpcFailed } from "../net/connection";
import { ResponseCode } from "../gen/serverproto_pb";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the club list shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubList?: ReturnType<typeof listTexts> & { choices: string[] | null; form: ReturnType<typeof formTexts> | null; autoJoinPopup: boolean; dialog: string | null; filter: ReturnType<typeof filterSortTexts> | null };
  }
}

export const CLUB_TABLES = ["constants", "inventoryItem"];

export interface ClubListScene extends Scene {
  /** drawn in order: the tab column, the list, the header, the club form, its avatar list, auto join, a club's choices */
  trees: [social: UiTree, list: UiTree, hud: UiTree, form: UiTree, avatars: UiTree, autoJoin: UiTree, actions: UiTree, filter: UiTree];
  player: Player;
  gd: Gamedata;
  k: ClubConstants;
  avatars: Map<bigint, ImageRef>;
  form: ClubForm;
  /** the pages: one request out at a time (clubs-data.ts ClubPages) */
  page: ClubPages;
}

async function loadForSession(session: Session): Promise<ClubListScene> {
  const [frame, gd, list, form, avatarsTree, autoJoin, actions, filter] = await Promise.all([
    loadSocialFrame(session, "club", "social"),
    session.gamedata(...CLUB_TABLES),
    session.assets.prefab(LIST_VIEW),
    session.assets.prefab(CREATE_VIEW),
    session.assets.prefab(AVATARS_VIEW),
    session.assets.prefab(AUTOJOIN_VIEW),
    session.assets.prefab(ACTIONS_VIEW),
    session.assets.prefab(FILTER_SORT_VIEW),
  ]);
  const k = clubConstants(gd);
  const player = frame.player;
  const owned = ownedClubAvatars(player, gd);
  const avatars = await locateAvatars(session.assets, gd, owned);
  const costItem = k.createCost ? String(gd.byId("inventoryItem").get(Number(k.createCost.itemId))?.icon ?? "") : "";
  const costIcon = costItem.includes("/") ? await session.assets.named(costItem.split("/")[0]!, costItem.split("/")[1]!).catch(() => undefined) : undefined;
  const clubForm = new ClubForm(form, avatarsTree, "create", newClubSettings(defaultClubAvatar(player, gd), k.minLevel), k, {
    avatarIcons: avatars,
    owned,
    cost: k.createCost ? { count: k.createCost.count, icon: costIcon } : null,
  });
  setActive(autoJoin.root, false);
  setActive(actions.root, false);
  setActive(filter.root, false);
  const trees: ClubListScene["trees"] = [frame.social, list, frame.hud, form, avatarsTree, autoJoin, actions, filter];
  return { trees, images: await sceneImages(session.assets, trees), player, gd, k, avatars, form: clubForm, page: new ClubPages(k) };
}

export interface ClubListOptions {
  load?: (session: Session) => Promise<ClubListScene>;
  /** the time in epoch seconds */
  now?: () => number;
  tickMs?: number;
}

export function clubListScreen(nav: Nav, options: ClubListOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<ClubListScene>("clubs", "clubs");
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  let disposed = false;
  let choices: { club: Club; list: Choice<ClubChoice>[]; confirming: ClubChoice | null } | null = null;
  /** clubs the player asked to join (a club by request) this visit */
  const requested = new Set<string>();

  const say = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  /** the alert a club name the server refuses shows */
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  /** the filter popup's checks (indices into its columns; -1: ALL / DEFAULT), kept between openings */
  let filterChoice = { filter: -1, sort: -1 };
  const bindFilter = (tree: UiTree) =>
    applyFilterSortBindings(tree, { filters: LIST_FILTER_POLICIES.map(policyKey), sorts: LIST_FILTER_TYPES, filter: filterChoice.filter, sort: filterChoice.sort }, session.loc);
  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneClubList = {
      ...listTexts(scene.trees[1]),
      choices: choices ? choiceTexts(scene.trees[6]) : null,
      form: scene.form.open ? formTexts(scene.trees[3], true) : null,
      autoJoinPopup: scene.trees[5].root.active,
      dialog: dialog.texts()?.text ?? null,
      filter: scene.trees[7].root.active ? filterSortTexts(scene.trees[7]) : null,
    };
  };
  const redraw = () => {
    view.draw();
    publish();
  };
  const rebind = (scene: ClubListScene) => {
    const lock = scene.player.clubId ? 0 : joinLockedFor(scene.player, scene.k, now());
    applyListBindings(
      scene.trees[1],
      scene.page.clubs,
      scene.page.first,
      listButtons(scene.player, scene.k, now()),
      { prev: scene.page.canPrev, next: scene.page.canNext, search: shownSearch ?? scene.page.request.name, joinLockText: lock > 0 ? formatTimeLeft(lock, session.loc) : null },
      { playerLevel: scene.player.level, playerClubId: scene.player.clubId, maxRoster: scene.k.maxRoster, loc: session.loc, avatars: scene.avatars },
    );
  };

  /** the search text typed while a page was out (it is asked for once the page is in) */
  let shownSearch: string | null = null;
  /** asks for a page of clubs (the scrim shows while it is out; NEXT and PREV wait for it) */
  const find = async (scene: ClubListScene, request: FilterClubsRequest | null) => {
    if (!request) return;
    setActive(scene.trees[1].root.find(LIST.loading), true);
    rebind(scene);
    redraw();
    let then: FilterClubsRequest | null = null;
    try {
      const res = await read(session, "filter_clubs", request, FilterClubsResponseSchema, NO_SCRIM);
      if (disposed) return;
      then = scene.page.answered(res);
      const missing = res.clubs.map((c) => c.settings?.avatarId ?? 0n).filter((id) => !scene.avatars.has(id));
      for (const [id, ref] of await locateAvatars(session.assets, scene.gd, missing)) scene.avatars.set(id, ref);
      scroll?.to(0);
    } catch (e) {
      then = scene.page.failed();
      failed(e);
    }
    if (disposed) return;
    if (!then) shownSearch = null;
    setActive(scene.trees[1].root.find(LIST.loading), scene.page.loading);
    rebind(scene);
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (disposed) return;
    redraw();
    if (then) void find(scene, then);
  };

  const openChoices = (scene: ClubListScene, club: Club) => {
    const list = clubChoices(scene.player, club, requested.has(club.id));
    if (list.length === 1) return nav.push((n) => clubHubScreen(n, club.id));
    choices = { club, list, confirming: null };
    setActive(scene.trees[6].root, true);
    applyChoices(scene.trees[6], list, null, session.loc);
    void fetchMissingImages(session.assets, scene, [scene.trees[6]]).then(() => !disposed && redraw());
    redraw();
  };
  const closeChoices = (scene: ClubListScene) => {
    choices = null;
    setActive(scene.trees[6].root, false);
    redraw();
  };

  const join = async (scene: ClubListScene, club: Club) => {
    const lock = joinLockedFor(scene.player, scene.k, now());
    if (lock > 0) return say(session.loc.t("CLUB_JOIN_FAILED_JOINING_LOCKED", formatTimeLeft(lock, session.loc)));
    try {
      const got = await joinClub(session, club);
      if (got === "busy" || disposed) return;
      if (got === "joined") return nav.replace((n) => clubScreen(n));
      requested.add(club.id);
      say(""); // the request is out: the club now offers to cancel it
    } catch (e) {
      failed(e);
    }
  };

  const choose = (scene: ClubListScene, act: ClubChoice) => {
    const c = choices!;
    const choice = c.list.find((x) => x.act === act)!;
    if (choice.confirm && c.confirming !== act) {
      c.confirming = act;
      applyChoices(scene.trees[6], c.list, act, session.loc);
      return redraw();
    }
    closeChoices(scene);
    if (act === "lobby") return nav.push((n) => clubHubScreen(n, c.club.id));
    if (act === "join") return void join(scene, c.club);
    void cancelJoinRequest(session, c.club.id)
      .then((got) => {
        if (got === "busy") return;
        requested.delete(c.club.id);
        say("");
      })
      .catch(failed);
  };

  const submitCreate = async (scene: ClubListScene) => {
    if (!scene.form.checkSubmit()) return redraw();
    const cost = scene.k.createCost;
    const have = cost ? scene.player.itemInventory.filter((i) => i.id === cost.itemId).reduce((n, i) => n + i.count, 0n) : 0n;
    if (cost && have < cost.count) return say(session.loc.t("INSUFFICIENT_CURRENCY"));
    try {
      const got = await createClub(session, scene.form.name, scene.form.settings);
      if (got === "busy" || disposed) return;
      nav.replace((n) => clubScreen(n));
    } catch (e) {
      // a name the server refuses: the alert asks for another
      if (e instanceof RpcFailed && e.code === ResponseCode.USERNAME_IS_RESTRICTED) void dialog.alert(session.loc.t("PROFANITY_FILTER_NAME_REJECTION")).catch((x: unknown) => nav.log(x));
      else failed(e);
    }
  };

  const autoJoin = async () => {
    try {
      const got = await autoJoinClub(session);
      if (got === "busy" || disposed) return;
      nav.replace((n) => clubScreen(n));
    } catch (e) {
      failed(e);
    }
  };

  const scrollBy = (pixels: number) => {
    if (!choices && !view.scene?.form.open && scroll?.byPixels(pixels)) {
      view.invalidate();
      publish();
    }
  };
  let timer = 0;
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(() => load(session), "the clubs", (e) => nav.log(e), (scene) => {
    const l = scene.trees[1].root;
    scroll = new VerticalScroll(l.find(LIST.viewport), l.find(LIST.content));
    rebind(scene);
    redraw();
    void find(scene, scene.page.search(listRequest()));
    timer = window.setInterval(() => {
      if (!view.scene || disposed) return;
      rebind(view.scene);
      view.invalidate();
    }, options.tickMs ?? 1000);
  });

  const formHost = { el: view.el, canvas: view.canvas, laid: () => view.laid[3] ?? [], redraw };

  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      const [social, list, hud, , , autoJoinTree, actions, filterTree] = scene.trees;
      // the filter popup: its options change its checks; closing it asks for the list so filtered
      if (filterTree.root.active) {
        const on = view.hitsIn(7, x, y);
        const option = optionAt(filterTree, on);
        if (option) {
          filterChoice = { ...filterChoice, [option.column]: option.index };
          bindFilter(filterTree);
        } else if (tappedOutside(on, filterTree.root.find(POPUP.scrim), filterTree.root.find(POPUP.window)) || on.includes(filterTree.root.find(POPUP.close))) {
          setActive(filterTree.root, false);
          void find(scene, scene.page.search(filteredRequest(filterChoice.filter, filterChoice.sort, scene.page.request)));
        }
        return redraw();
      }
      if (choices) {
        const on = view.hitsIn(6, x, y);
        const buttons = actions.root.find(ACTIONS.content).children;
        const i = buttons.findIndex((b) => on.includes(b));
        if (i >= 0) return choose(scene, choices.list[i]!.act);
        return closeChoices(scene);
      }
      if (scene.form.open) {
        const got = scene.form.tap(formHost, view.hitsIn(3, x, y), view.hitsIn(4, x, y));
        if (got === "cancel") {
          scene.form.hide();
          redraw();
        } else if (got === "submit") void submitCreate(scene);
        return;
      }
      if (autoJoinTree.root.active) {
        const on = view.hitsIn(5, x, y);
        if (on.includes(autoJoinTree.root.find(AUTOJOIN.join))) void autoJoin();
        else if (on.includes(autoJoinTree.root.find(AUTOJOIN.close)) || tappedOutside(on, autoJoinTree.root.find(AUTOJOIN.scrim), autoJoinTree.root.find(AUTOJOIN.window))) {
          setActive(autoJoinTree.root, false);
          redraw();
        }
        return;
      }
      if (tapSocialFrame(nav, { social, hud, player: scene.player }, "club", view.hitsIn(0, x, y), view.hitsIn(2, x, y))) return;
      const on = view.hitsIn(1, x, y);
      const l = list.root;
      const at = (p: string) => on.includes(l.find(p));
      if (at(LIST.playerClub) && scene.player.clubId) return nav.replace((n) => clubScreen(n));
      if (at(LIST.create) && l.find(LIST.create).active) {
        if (!isInteractable(l.find(LIST.create))) return refuse(session.assets, view, session.loc.t("CLUB_CREATE_COOLDOWN_RESTRICTION_ERROR"), "default");
        scene.form.show();
        void fetchMissingImages(session.assets, scene, [scene.trees[3], scene.trees[4]]).then(() => !disposed && redraw());
        return redraw();
      }
      if (at(LIST.autoJoin) && l.find(LIST.autoJoin).active) {
        setActive(autoJoinTree.root, true);
        void fetchMissingImages(session.assets, scene, [autoJoinTree]).then(() => !disposed && redraw());
        return redraw();
      }
      if (at(LIST.filter) && l.find(LIST.filter).active) {
        setActive(filterTree.root, true);
        bindFilter(filterTree);
        void fetchMissingImages(session.assets, scene, [filterTree]).then(() => !disposed && redraw());
        return redraw();
      }
      if (at(LIST.next)) return void find(scene, scene.page.goNext());
      if (at(LIST.prev)) return void find(scene, scene.page.goPrev());
      if (at(LIST.input)) {
        void editText(view.el, view.canvas, view.laid[1] ?? [], l.find(LIST.input), { value: shownSearch ?? scene.page.request.name, placeholder: textOf(l.find(LIST.inputPlaceholder)) }).then((text) => {
          if (text === null || disposed) return;
          shownSearch = text.trim();
          rebind(scene);
          redraw();
          void find(scene, scene.page.search(listRequest(shownSearch)));
        });
        return;
      }
      const rows = l.find(LIST.content).children;
      const i = rows.findIndex((r) => on.includes(r));
      const club = scene.page.clubs?.[i];
      if (club) openChoices(scene, club);
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(timer);
      closeTextEntry();
      stopHud();
      view.dispose();
      delete window.__arcaneClubList;
    },
  };
}
