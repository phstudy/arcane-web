// Friend gift packs (a store item marked as a gift for a friend). Buying one first asks who gets it: the friend gift
// popup (ui_view_friendsgiftview) lists the player's club members, then their friends not already listed, each with
// avatar, level, name and club and a SELECT button (no one listed: its no-friends line). SELECT goes out once
// (friend_gift_select, the light scrim) and the purchase follows as the store's plain purchase (the server sends the
// pack to the friend chosen last); the player's own row selects no one. The gift celebration popup
// (ui_view_friendsgiftcelebrationview) follows only a store-platform purchase, which this client has none of: a gift
// bought with gems ends like any other purchase. Paths start below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import {
  ClubRequestSchema,
  ClubResponseSchema,
  ClubRole,
  FriendGiftSelectRequestSchema,
  FriendGiftSelectResponseSchema,
  type FriendGiftSelectResponse,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  type Player,
  type PlayerProfileSimple,
} from "../gen/serverproto_pb";
import { LIGHT_SCRIM, read, sendOnce } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { avatarIcon, frameIcon, locateAvatars } from "./avatar";
import { listItemIn, showTexture } from "./bind";
import type { Nav } from "./nav";
import { popupView } from "./nav";
import { PLAYER_ROW } from "./player-row";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the friend gift popup's rows, on pages opened with ?e2e */
    __arcaneFriendGift?: ReturnType<typeof giftListTexts>;
  }
}

export const FRIEND_GIFT_VIEW = "ui_view_friendsgiftview";
const BG = "Overlay Canvas/Background";
const LIST = `${BG}/Scroll View Canvas/Scroll View`;
export const FRIEND_GIFT = {
  scrim: "Overlay Canvas/Scrim",
  window: BG,
  close: `${BG}/Close Button`,
  title: `${BG}/Title`,
  none: `${BG}/No Friends Text`,
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
} as const;
/** below each row (besides PLAYER_ROW's) */
export const GIFT_ROW = { select: "Send Friend Gift Button" } as const;

/**
 * Who can get the gift, in the popup's order: the club's members (the player's club; none outside one), then the
 * entries of the friends list (whatever their status, as the list gives them) not already listed.
 */
export function giftCandidates(club: readonly PlayerProfileSimple[], friends: readonly { profile?: PlayerProfileSimple }[]): PlayerProfileSimple[] {
  const out = [...club];
  const seen = new Set(club.map((p) => p.id));
  for (const f of friends) {
    if (!f.profile || seen.has(f.profile.id)) continue;
    seen.add(f.profile.id);
    out.push(f.profile);
  }
  return out;
}

/**
 * Tells the server who gets the friend gift pack `itemId` (friend_gift_select, the light scrim; once however often
 * asked): the purchase that follows sends the pack to them. "busy": the same selection is already on its way.
 */
export function selectGiftReceiver(session: Session, senderId: string, receiverId: string, itemId: bigint): Promise<FriendGiftSelectResponse | "busy"> {
  return sendOnce(session, `friend gift ${itemId}`, LIGHT_SCRIM, (send) =>
    send.call("friend_gift_select", create(FriendGiftSelectRequestSchema, { senderId, receiverId, productId: "" }), FriendGiftSelectResponseSchema),
  );
}

type Images = { avatars: ReadonlyMap<bigint, ImageRef>; frames: ReadonlyMap<bigint, ImageRef> };

function bindProfile(at: (p: keyof typeof PLAYER_ROW) => UiNode, p: PlayerProfileSimple, images: Images): void {
  showTexture(at("avatar"), images.avatars.get(p.avatarId));
  const frame = p.frameId ? images.frames.get(p.frameId) : undefined;
  setActive(at("frame"), !!frame);
  if (frame) showTexture(at("frame"), frame);
  setText(at("level"), String(p.level));
  setText(at("name"), p.username);
  setActive(at("club"), p.clubName !== "");
  setText(at("clubName"), p.clubName);
  setActive(at("leader"), p.clubRole === ClubRole.LEADER_ROLE);
}

/** Fills the popup's list (a row per candidate, SELECT on each) or its no-friends line. */
export function applyGiftList(view: UiTree, people: readonly PlayerProfileSimple[], images: Images): void {
  const root = view.root;
  setActive(root.find(FRIEND_GIFT.none), people.length < 1);
  const proto = listItemIn(view, FRIEND_GIFT.list);
  root.find(FRIEND_GIFT.content).children = people.map((p) => {
    const row = proto.clone();
    setActive(row, true);
    bindProfile((k) => row.find(PLAYER_ROW[k]), p, images);
    setActive(row.find(GIFT_ROW.select), true);
    return row;
  });
}

/** the row whose SELECT is under a tap, or -1 */
export function selectAt(view: UiTree, hits: readonly UiNode[]): number {
  return view.root.find(FRIEND_GIFT.content).children.findIndex((r) => hits.includes(r.find(GIFT_ROW.select)));
}

export function giftListTexts(view: UiTree): { none: boolean; rows: { name: string; level: string; club: string | null }[] } {
  const root = view.root;
  return {
    none: root.find(FRIEND_GIFT.none).active,
    rows: root.find(FRIEND_GIFT.content).children.map((r) => ({
      name: textOf(r.find(PLAYER_ROW.name)),
      level: textOf(r.find(PLAYER_ROW.level)),
      club: r.find(PLAYER_ROW.club).active ? textOf(r.find(PLAYER_ROW.clubName)) : null,
    })),
  };
}

async function profileImages(nav: Nav, people: readonly PlayerProfileSimple[]): Promise<Images> {
  const session = nav.session;
  const gd = await session.gamedata("inventoryItem");
  const [avatars, frames] = await Promise.all([
    locateAvatars(session.assets, gd, people.map((p) => p.avatarId), avatarIcon),
    locateAvatars(session.assets, gd, people.filter((p) => p.frameId).map((p) => p.frameId), frameIcon),
  ]);
  return { avatars, frames };
}

interface GiftListScene extends Scene {
  people: PlayerProfileSimple[];
  player: Player;
}

/** The friend gift popup for store item `itemId`: `buy()` buys it once a friend was chosen (the popup is off by then). */
export function friendGiftScreen(itemId: bigint, buy: (nav: Nav) => void) {
  return popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<GiftListScene>("friend-gift", "friend gift", true);
    let scroll: VerticalScroll | undefined;
    const publish = () => {
      if (view.scene && exposeForTests()) window.__arcaneFriendGift = giftListTexts(view.scene.trees[0]!);
    };
    view.run(
      async () => {
        const player = await session.player();
        const [tree, club, friends] = await Promise.all([
          session.assets.prefab(FRIEND_GIFT_VIEW),
          player.clubId ? read(session, "get_club", create(ClubRequestSchema, { id: player.clubId }), ClubResponseSchema, LIGHT_SCRIM) : null,
          read(session, "friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema, LIGHT_SCRIM),
        ]);
        const people = giftCandidates((club?.club?.roster ?? []).flatMap((e) => (e.player ? [e.player] : [])), friends.friends);
        applyGiftList(tree, people, await profileImages(nav, people));
        return { trees: [tree], images: await sceneImages(session.assets, [tree]), people, player };
      },
      "the friend gift list",
      (e) => nav.log(e),
      (scene) => {
        const root = scene.trees[0]!.root;
        scroll = new VerticalScroll(root.find(FRIEND_GIFT.viewport), root.find(FRIEND_GIFT.content));
        publish();
      },
    );
    const select = async (scene: GiftListScene, receiver: PlayerProfileSimple) => {
      if (receiver.id === scene.player.id) return; // the player's own row: no one to gift
      try {
        if ((await selectGiftReceiver(session, scene.player.id, receiver.id, itemId)) === "busy") return;
        nav.back();
        buy(nav);
      } catch (e) {
        nav.log(e); // the original only logs a failed selection
      }
    };
    view.onPointer({
      drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
      wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const tree = scene.trees[0]!;
        const on = view.hits(x, y);
        const i = selectAt(tree, on);
        if (i >= 0) return void select(scene, scene.people[i]!);
        if (on.includes(tree.root.find(FRIEND_GIFT.close)) || tappedOutside(on, tree.root.find(FRIEND_GIFT.scrim), tree.root.find(FRIEND_GIFT.window))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneFriendGift;
      },
    };
  });
}
