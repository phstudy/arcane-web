// A friend's friendly brawl challenge, as it arrives: a banner over every screen (ui_view_socialpvpbattleinvitemessageview)
// with the friend's avatar and name, ACCEPT and DISMISS. Challenges wait in turn and one banner shows at a time, while
// the player is not in a battle, the store or a pack opening, no guide message shows and no popup view is open. The
// banner's box opens, holds and closes as the view's own fields time it, then the next one may show. ACCEPT takes the
// challenge (the light scrim at once) and opens its lobby; DISMISS closes the box at once. A challenge that comes while
// the player is in a battle (past its wipe) shows the view's in-battle indicator instead (its width opens, holds and
// closes the same way), and that challenge is used up. A friend coming online (the server's PLAYER_ONLINE push, sent
// only to players who take those notices) shows the friend-online box ("<name> is online") the same way, after every
// waiting challenge and outside a battle.
import type { Screen, Session } from "../app";
import { fromBinary } from "@bufbuild/protobuf";
import { cancelFrame, nextFrame } from "../frame-rate";
import { DynamicMessageType, PlayerOnlineDynamicMessageSchema, SocialPvpInviteActions, SocialPvpInviteStatusDynamicMessageSchema, type PlayerProfileSimple } from "../gen/serverproto_pb";
import type { Loc } from "../content/loc";
import { motion as appMotion, motionNow, tickMotion } from "../motion/clock";
import { inviteBannerClose, inviteBannerSequence, inviteBannerTiming, type BannerPart } from "../motion/recipes";
import type { Tween } from "../motion/tween";
import { renderRatio } from "../prefs";
import { drawTree, loadImages, textMeasurer, type Images } from "../ui/draw";
import { loadTreeFonts } from "../ui/font-store";
import { drawCanvas } from "../ui/gl/layer";
import { hits } from "../ui/hit";
import { layoutTree, type LaidOut } from "../ui/layout";
import { loadTreeMaterials } from "../ui/materials";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { avatarIcon, locateAvatars } from "./avatar";
import { setTexture } from "./bind";
import { guideMessageShowing } from "./guide-runner";
import { keepingContent, type Nav } from "./nav";
import { brawlLobbyScreen, challengeOf, modifyChallenge, watchChallenges } from "./social-pvp";

declare global {
  interface Window {
    /**
     * the friendly brawl invite banner, on pages opened with ?e2e: which part shows and the friend's name while it
     * does, how many challenges and friend-online notices wait
     */
    __arcaneBrawlInvite?: { kind: Banner["kind"] | null; shown: string | null; text: string | null; waiting: number; online: number; accept: { x: number; y: number } | null; dismiss: { x: number; y: number } | null };
  }
}

export const INVITE_BANNER_VIEW = "ui_view_socialpvpbattleinvitemessageview";
const O = "Overlay Canvas";
export const INVITE_BANNER = {
  box: `${O}/MessageRoot`,
  name: `${O}/MessageRoot/Message/Message`,
  avatar: `${O}/MessageRoot/Message/PlayerAvatar/Avatar`,
  frame: `${O}/MessageRoot/Message/PlayerAvatar/Frame`,
  accept: `${O}/MessageRoot/Message/Buttons/Accept`,
  dismiss: `${O}/MessageRoot/Message/Buttons/Dismiss`,
  playerOnline: `${O}/PlayerOnline`,
  onlineText: `${O}/PlayerOnline/Message/Message`,
  onlineAvatar: `${O}/PlayerOnline/Message/PlayerAvatar/Avatar`,
  onlineFrame: `${O}/PlayerOnline/Message/PlayerAvatar/Frame`,
  inBattle: `${O}/InBattleMessageIndicator`,
} as const;

/** a challenge the banner shows */
export interface Invite {
  challengeId: string;
  challenger: PlayerProfileSimple;
}

/** what the banner shows: a challenge, the in-battle indicator for a challenge, or a friend come online */
export type Banner = { kind: "invite"; invite: Invite } | { kind: "inBattle"; invite: Invite } | { kind: "online"; player: PlayerProfileSimple };

/** the screens a banner waits out: a battle, the store, a pack opening (by their screens' names) */
const WAITS_OUT = ["battle", "store", "pack-opening"];

/** whether banners may show now: nothing shows while `blocked`; a banner while `canShow`; the indicator while `inBattle` */
export interface BannerGate {
  blocked: boolean;
  canShow: boolean;
  inBattle: boolean;
}

/**
 * The gate over `shown` (the screens shown, bottom first): a guide message or a popup view blocks every part; a battle,
 * the store or a pack opening keeps the banners out; a battle past its wipe (its screen marked battling) takes the
 * in-battle indicator.
 */
export function bannerGate(shown: readonly Pick<Screen, "el">[], guideShowing: boolean): BannerGate {
  return {
    blocked: guideShowing || shown.length > 1, // a popup view over the screen
    canShow: !shown.some((s) => WAITS_OUT.some((name) => s.el.classList.contains(name))),
    inBattle: shown.some((s) => s.el.classList.contains("battle") && s.el.dataset?.battling === "true"),
  };
}

/**
 * The challenges and the friend-online notices, each in the order they came: one banner shows at a time; challenges
 * go first.
 */
export class BannerQueue {
  readonly invites: Invite[] = [];
  readonly online: PlayerProfileSimple[] = [];
  showing: Banner | null = null;

  /** a status push: an invite joins the queue */
  heard(challengeId: string, status: SocialPvpInviteActions, challenger: PlayerProfileSimple | undefined): void {
    if (status === SocialPvpInviteActions.CHALLENGE_INVITE && challengeId && challenger) this.invites.push({ challengeId, challenger });
  }

  /** a friend came online */
  heardOnline(player: PlayerProfileSimple | undefined): void {
    if (player) this.online.push(player);
  }

  /** the banner to show now (null: none waits, one shows, or the gate keeps it) */
  next(gate: BannerGate): Banner | null {
    if (this.showing || gate.blocked) return null;
    const invite = this.invites[0];
    if (invite) {
      if (gate.canShow) return (this.showing = { kind: "invite", invite });
      if (gate.inBattle) return (this.showing = { kind: "inBattle", invite });
      return null;
    }
    const player = this.online[0];
    if (player && gate.canShow) return (this.showing = { kind: "online", player });
    return null;
  }

  /** the banner shown ended (its time ran out, it was dismissed or taken): its challenge or notice is used up */
  ended(): void {
    const s = this.showing;
    this.showing = null;
    if (!s) return;
    if (s.kind === "online") {
      if (this.online[0] === s.player) this.online.shift();
    } else if (this.invites[0] === s.invite) this.invites.shift();
  }
}

/** the view part a banner opens */
export const bannerPart = (b: Banner): BannerPart => (b.kind === "invite" ? "invite" : b.kind);
const PART_NODE: Record<BannerPart, string> = { invite: INVITE_BANNER.box, online: INVITE_BANNER.playerOnline, inBattle: INVITE_BANNER.inBattle };
/** the node of the view a banner opens */
export const bannerNode = (view: UiTree, b: Banner): UiNode => view.root.find(PART_NODE[bannerPart(b)]);

/**
 * Binds a banner onto the view: every part closed (the view's own closed sizes); a challenge's box on (the
 * friend-online box off) with the friend's name; a friend-online box on (the challenge's off) with its text; the
 * in-battle indicator switches nothing.
 */
export function bindBanner(view: UiTree, b: Banner, loc: Pick<Loc, "t">): void {
  const root = view.root;
  for (const part of ["invite", "online", "inBattle"] as const) {
    const t = inviteBannerTiming(root, part);
    const n = root.find(PART_NODE[part]);
    if (t && n.rect) n.rect.sizeDelta[part === "inBattle" ? "x" : "y"] = t.closed;
  }
  if (b.kind === "invite") {
    setActive(root.find(INVITE_BANNER.playerOnline), false);
    setActive(root.find(INVITE_BANNER.box), true);
    setText(root.find(INVITE_BANNER.name), b.invite.challenger.username);
  } else if (b.kind === "online") {
    setActive(root.find(INVITE_BANNER.box), false);
    setActive(root.find(INVITE_BANNER.playerOnline), true);
    setText(root.find(INVITE_BANNER.onlineText), loc.t("SOCIAL_PVP_PLAYER_ONLINE", b.player.username));
  }
}

/** the friend a banner names */
const friendOf = (b: Banner): PlayerProfileSimple => (b.kind === "online" ? b.player : b.invite.challenger);

/** Shows the challenges friends send over every screen; returns the stop. */
export function startBrawlInvites(nav: Nav, shownScreens: () => readonly Screen[], expose = false): () => void {
  const session = nav.session;
  // challenges called off and squads sent before a lobby opens are kept from the session's start
  watchChallenges(session.conn);
  const queue = new BannerQueue();
  let view: UiTree | null = null;
  let images: Images = new Map();
  let canvas: HTMLCanvasElement | null = null;
  let laid: LaidOut[] = [];
  let frame = 0;
  let sequence: Tween | null = null;
  let pressed: UiNode | null = null;
  let taking = false;
  /** a button's middle on the page, as last drawn */
  const middle = (path: string): { x: number; y: number } | null => {
    const node = view?.root.find(path);
    const at = laid.find((l) => l.node === node);
    if (!at) return null;
    const r = renderRatio(window.devicePixelRatio);
    return { x: (at.rect.x + at.rect.w / 2) / r, y: (at.rect.y + at.rect.h / 2) / r };
  };
  const publish = () => {
    if (!expose) return;
    const b = view ? queue.showing : null;
    const asks = b?.kind === "invite";
    window.__arcaneBrawlInvite = {
      kind: b?.kind ?? null,
      shown: b ? friendOf(b).username : null,
      text: b?.kind === "invite" ? textOf(view!.root.find(INVITE_BANNER.name)) : b?.kind === "online" ? textOf(view!.root.find(INVITE_BANNER.onlineText)) : null,
      waiting: queue.invites.length,
      online: queue.online.length,
      accept: asks ? middle(INVITE_BANNER.accept) : null,
      dismiss: asks ? middle(INVITE_BANNER.dismiss) : null,
    };
  };
  const end = () => {
    sequence?.kill();
    sequence = null;
    queue.ended();
    publish();
  };
  const draw = () => {
    if (frame) cancelFrame(frame);
    frame = 0;
    if (!queue.showing || !view) {
      canvas?.remove();
      laid = [];
      return;
    }
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "brawl-invite";
      canvas.setAttribute("aria-label", "friendly brawl invite");
    }
    if (!canvas.isConnected) document.body.append(canvas);
    tickMotion();
    const ratio = renderRatio(window.devicePixelRatio);
    canvas.width = Math.round(window.innerWidth * ratio);
    canvas.height = Math.round(window.innerHeight * ratio);
    const tree = view;
    drawCanvas(canvas, [0, 0, 0, 0], motionNow(), (batch) => {
      laid = layoutTree(tree, { w: canvas!.width, h: canvas!.height }, textMeasurer());
      drawTree(batch, laid, images);
    });
    publish();
    frame = nextFrame(draw);
  };
  const show = async (b: Banner) => {
    const tree = await session.assets.prefab(INVITE_BANNER_VIEW);
    bindBanner(tree, b, session.loc);
    if (b.kind !== "inBattle") {
      // the friend's avatar in the shown box (its frame off)
      const gd = await session.gamedata("inventoryItem");
      const friend = friendOf(b);
      const avatar = (await locateAvatars(session.assets, gd, [friend.avatarId], avatarIcon)).get(friend.avatarId);
      const [pic, frame] = b.kind === "invite" ? [INVITE_BANNER.avatar, INVITE_BANNER.frame] : [INVITE_BANNER.onlineAvatar, INVITE_BANNER.onlineFrame];
      setActive(tree.root.find(pic), setTexture(tree.root.find(pic), avatar));
      setActive(tree.root.find(frame), false);
    }
    await Promise.all([loadTreeFonts([tree]), loadTreeMaterials([tree])]);
    const loaded = await loadImages(session.assets, tree);
    const timing = inviteBannerTiming(tree.root, bannerPart(b));
    if (!timing) throw new Error("the invite banner view has no timing fields");
    for (const img of images.values()) img.close();
    images = loaded;
    view = tree;
    sequence = appMotion.add(inviteBannerSequence(bannerNode(tree, b), timing, bannerPart(b)).onCompleted(end), "scaled");
    publish();
    draw();
  };
  const tick = () => {
    const b = queue.next(bannerGate(shownScreens(), guideMessageShowing()));
    if (b)
      show(b).catch((e: unknown) => {
        console.warn("brawl invite:", e);
        end();
      });
  };
  const ticker = window.setInterval(tick, 250);
  const stopPushes = session.conn.onPush((m) => {
    if (m.type === DynamicMessageType.PLAYER_ONLINE_DYNAMIC_MESSAGE) queue.heardOnline(fromBinary(PlayerOnlineDynamicMessageSchema, m.payload).player);
    else if (m.type === DynamicMessageType.SOCIAL_PVP_INVITE_STATUS_UPDATE_DYNAMIC_MESSAGE) {
      const st = fromBinary(SocialPvpInviteStatusDynamicMessageSchema, m.payload);
      queue.heard(st.challengeId, st.status, st.player);
    } else return;
    publish();
  });
  /** a challenge's buttons take the taps on them; every other tap goes to the screen under the banner */
  const at = (e: PointerEvent): UiNode | null => {
    if (queue.showing?.kind !== "invite" || !view || !canvas) return null;
    const r = renderRatio(window.devicePixelRatio);
    const on = hits(laid, e.clientX * r, e.clientY * r);
    const root = view.root;
    return [root.find(INVITE_BANNER.accept), root.find(INVITE_BANNER.dismiss)].find((b) => on.includes(b)) ?? null;
  };
  const down = (e: PointerEvent) => {
    pressed = at(e);
    if (pressed) e.stopImmediatePropagation();
  };
  const up = (e: PointerEvent) => {
    const was = pressed;
    pressed = null;
    if (!was) return;
    e.stopImmediatePropagation();
    const shown = queue.showing;
    if (at(e) !== was || !view || shown?.kind !== "invite") return;
    const invite = shown.invite;
    if (was === view.root.find(INVITE_BANNER.dismiss)) {
      const timing = inviteBannerTiming(view.root)!;
      sequence?.kill();
      sequence = appMotion.add(inviteBannerClose(view.root.find(INVITE_BANNER.box), timing).onCompleted(end), "scaled");
      return;
    }
    if (taking) return;
    taking = true;
    void accept(session, nav, invite)
      .then((took) => {
        if (took) end();
      })
      .catch((err: unknown) => console.warn("brawl invite accept:", err))
      .finally(() => (taking = false));
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointerup", up, true);
  return () => {
    clearInterval(ticker);
    stopPushes();
    sequence?.kill();
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointerup", up, true);
    if (frame) cancelFrame(frame);
    canvas?.remove();
    for (const img of images.values()) img.close();
    if (expose) delete window.__arcaneBrawlInvite;
  };
}

/** ACCEPT: the challenge taken, its lobby opened; false when it did not go out (another is under way). */
async function accept(session: Session, nav: Nav, invite: Invite): Promise<boolean> {
  // the banner's accept names the challenge only
  const res = await modifyChallenge(session, SocialPvpInviteActions.CHALLENGE_ACCEPTED, "", invite.challengeId);
  if (res === "busy") return false;
  nav.push(keepingContent((n) => brawlLobbyScreen(n, challengeOf(res, invite.challenger))));
  return true;
}
