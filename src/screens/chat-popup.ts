// The chat popup (ui_view_chatpopupview) a screen's chat button opens over it: one channel of the player's (the club's
// in the club screens), its name in the header, its messages as the chat tab shows them (club-chat-bindings.ts's feed),
// new ones arriving while it is open, and the message field with the emote toggle (not on the club's system channel).
// The close button or a tap beside the feed closes it; the screen under it takes no input meanwhile. Opening it marks
// the channel's messages seen (the chat buttons' new-message badge).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { ChatChannelType, ChatMessageResponseSchema, ChatMessageSchema, ChatMessageType, type Player } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendEach } from "../server-requests";
import { tappedOutside, within } from "../ui/hit";
import { UpwardScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { brawlsKillSwitch, canType, chatChannels, emoteMessage, emoteOf, locateEmotes, ownedEmotes, type ListedChannel } from "./chat-data";
import { bindFeed, bindKeyboard, feedTexts, type FeedModel } from "./club-chat-bindings";
import { closeTextEntry, editText } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, type Scene, type ViewCanvas } from "./view-canvas";

export const CHAT_POPUP_VIEW = "ui_view_chatpopupview";
const O = "Overlay Canvas";
const F = `${O}/Feed/Offset`;
export const POPUP = {
  scrim: `${O}/Scrim`,
  window: `${O}/Feed`,
  header: `${F}/Chat Channel List Item template/Label`,
  viewport: `${F}/Scroll View Canvas/Scroll View/Viewport`,
  feed: `${F}/Scroll View Canvas/Scroll View/Viewport/Content`,
  message: `${F}/Chat text template`,
  close: `${F}/Close Button`,
  input: `${F}/InputField`,
  inputText: `${F}/InputField/Text Area/Text`,
  inputPlaceholder: `${F}/InputField/Text Area/Placeholder`,
  noInput: `${F}/No Input Filler`,
  emotes: `${F}/Keyboard Toggle`,
  keyboard: `${O}/Emote Keyboard`,
  emoteList: `${O}/Emote Keyboard/Scroll View Canvas/Scroll View/Viewport/Content`,
  emoteItem: `${O}/Emote Keyboard/Scroll View Canvas/Scroll View/Viewport/Content/Emote List Item`,
} as const;

export interface ChatPopupModel extends FeedModel {
  channel: ListedChannel;
  draft: string;
  keyboard: { open: boolean; emotes: readonly bigint[] };
}

const templates = new WeakMap<UiTree, { message: UiNode; emote: UiNode }>();

export function applyChatPopupBindings(view: UiTree, m: ChatPopupModel, loc: Loc, timeZone?: string): void {
  const root = view.root;
  let t = templates.get(view);
  if (!t) {
    t = { message: root.find(POPUP.message), emote: root.find(POPUP.emoteItem) };
    for (const n of Object.values(t)) setActive(n, false);
    templates.set(view, t);
  }
  setText(root.find(POPUP.header), m.channel.label);
  bindFeed(root.find(POPUP.feed), t.message, m, loc, timeZone);
  const typing = canType(m.channel.type, true);
  setActive(root.find(POPUP.input), typing);
  setActive(root.find(POPUP.noInput), !typing);
  setActive(root.find(POPUP.emotes), typing);
  setText(root.find(POPUP.inputText), m.draft);
  setActive(root.find(POPUP.inputPlaceholder), m.draft === "");
  bindKeyboard({ toggle: root.find(POPUP.emotes), keyboard: root.find(POPUP.keyboard), list: root.find(POPUP.emoteList), template: t.emote }, typing && m.keyboard.open, m.keyboard.emotes, m.emotes);
}

export function chatPopupTexts(view: UiTree): { header: string; messages: ReturnType<typeof feedTexts>; canSend: boolean; emotes: number | null } {
  const root = view.root;
  return {
    header: textOf(root.find(POPUP.header)),
    messages: feedTexts(root.find(POPUP.feed)),
    canSend: root.find(POPUP.input).active,
    emotes: root.find(POPUP.keyboard).active ? root.find(POPUP.emoteList).children.length : null,
  };
}

declare global {
  interface Window {
    /** what the open chat popup shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneChatPopup?: ReturnType<typeof chatPopupTexts> | null;
  }
}

/** what the popup needs of its screen */
export interface ChatPopupHost {
  view: ViewCanvas<Scene>;
  say: (text: string) => void;
  log: (e: unknown) => void;
  /** the time zone of message times (tests) */
  timeZone?: string;
}

/** A chat popup a screen hosts: `show` opens it; while open, the screen hands it its taps, drags and wheel turns. */
export class ChatPopup {
  private tree: UiTree | null = null;
  private model: ChatPopupModel | null = null;
  private gd: Gamedata | null = null;
  private scroll: UpwardScroll | undefined;
  private toEnd = false;
  private disposed = false;
  private readonly stopHearing: () => void;
  private readonly hostAfterDraw: ViewCanvas<Scene>["afterDraw"];

  constructor(
    private readonly session: Session,
    private readonly host: ChatPopupHost,
  ) {
    const view = host.view;
    this.hostAfterDraw = view.afterDraw;
    view.afterDraw = (laid) => {
      this.hostAfterDraw(laid);
      const i = this.index();
      if (i < 0 || !this.scroll) return;
      this.scroll.measure(laid[i]!);
      if (this.toEnd) {
        this.toEnd = false;
        if (this.scroll.to(0)) view.invalidate();
      }
    };
    this.stopHearing = session.chat.onMessage((msg) => {
      const m = this.model;
      if (!m || msg.channelType !== m.channel.type) return;
      void this.locate([msg])
        .then(() => this.rebind())
        .catch((e: unknown) => host.log(e));
    });
  }

  get open(): boolean {
    return this.tree !== null;
  }

  private index(): number {
    return this.tree ? (this.host.view.scene?.trees.indexOf(this.tree) ?? -1) : -1;
  }

  /** Opens the popup on the player's channel of `type` (says so when the player has none). */
  async show(type: ChatChannelType, player: Player): Promise<void> {
    const scene = this.host.view.scene;
    if (!scene || this.tree) return;
    const session = this.session;
    const gd = (this.gd = await session.gamedata("inventoryItem", "constants"));
    const channel = chatChannels(player, session.loc, brawlsKillSwitch(gd)).find((c) => c.type === type);
    if (!channel) return this.host.say(type === ChatChannelType.CLUB_CHANNEL ? "Join a club to chat with its members." : "That chat is not open to this player.");
    const tree = await session.assets.prefab(CHAT_POPUP_VIEW);
    if (this.disposed || this.tree) return;
    const owned = ownedEmotes(gd, player).map((r) => BigInt(r.id as number | bigint));
    this.model = { channel, messages: [], avatars: new Map(), emotes: new Map(), playerId: player.id, draft: "", keyboard: { open: false, emotes: owned } };
    await this.locate([...session.chat.channel(channel.type, channel.name)], owned);
    for (const [k, v] of await sceneImages(session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
    if (this.disposed) return;
    this.tree = tree;
    scene.trees.push(tree);
    this.scroll = new UpwardScroll(tree.root.find(POPUP.viewport), tree.root.find(POPUP.feed));
    await this.rebind();
  }

  close(): void {
    const scene = this.host.view.scene;
    closeTextEntry();
    if (scene && this.tree) scene.trees = scene.trees.filter((t) => t !== this.tree);
    this.tree = null;
    this.model = null;
    this.scroll = undefined;
    if (typeof window !== "undefined") window.__arcaneChatPopup = null;
    this.host.view.invalidate();
  }

  /** a tap while open (true: the popup took it) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const m = this.model;
    if (!tree || !m) return false;
    const on = this.host.view.hitsIn(this.index(), x, y);
    const root = tree.root;
    if (on.includes(root.find(POPUP.close)) || tappedOutside(on, root.find(POPUP.scrim), root.find(POPUP.window), root.find(POPUP.keyboard))) {
      this.close();
      return true;
    }
    if (root.find(POPUP.emotes).active && within(root.find(POPUP.emotes), on)) {
      m.keyboard = { ...m.keyboard, open: !m.keyboard.open };
      void this.rebind();
      return true;
    }
    const e = root.find(POPUP.emoteList).children.findIndex((n) => within(n, on));
    const emote = e >= 0 ? m.keyboard.emotes[e] : undefined;
    if (emote !== undefined) {
      void this.send(emoteMessage(emote));
      return true;
    }
    if (on.includes(root.find(POPUP.input)) && root.find(POPUP.input).active) {
      const view = this.host.view;
      void editText(view.el, view.canvas, view.laid[this.index()] ?? [], root.find(POPUP.input), { value: m.draft }).then((text) => {
        if (text === null || this.model !== m) return;
        m.draft = text.trim();
        void this.rebind();
        void this.send(m.draft);
      });
    }
    return true;
  }

  /** a drag or wheel turn while open (true: the popup took it): dragging down brings older messages in */
  scrollBy(dy: number): boolean {
    if (!this.tree) return false;
    if (this.scroll?.byPixels(dy)) this.host.view.invalidate();
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.stopHearing();
    this.host.view.afterDraw = this.hostAfterDraw;
    closeTextEntry();
    if (typeof window !== "undefined") delete window.__arcaneChatPopup;
  }

  private async send(text: string): Promise<void> {
    const m = this.model;
    if (!m || !text) return;
    try {
      const msg = create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, message: text, channelType: m.channel.type, channelName: m.channel.name });
      await sendEach(this.session, "send_message", msg, ChatMessageResponseSchema, LIGHT_SCRIM);
      if (m.draft === text) m.draft = "";
      await this.rebind();
    } catch (e) {
      this.host.log(e);
    }
  }

  /** loads the pictures messages (and emotes) need that are not loaded yet */
  private async locate(msgs: readonly { avatarId: bigint; message: string }[], emotes: readonly bigint[] = []): Promise<void> {
    const m = this.model;
    if (!m || !this.gd) return;
    const avatars = m.avatars as Map<bigint, ImageRef>;
    const pictures = m.emotes as Map<bigint, ImageRef>;
    const a = msgs.map((x) => x.avatarId).filter((id) => !avatars.has(id));
    const e = [...emotes, ...msgs.flatMap((x) => emoteOf(x.message) ?? [])].filter((id) => !pictures.has(id));
    if (a.length) for (const [id, ref] of await locateAvatars(this.session.assets, this.gd, a)) avatars.set(id, ref);
    if (e.length) for (const [id, ref] of await locateEmotes(this.session.assets, this.gd, e)) pictures.set(id, ref);
  }

  private async rebind(): Promise<void> {
    const m = this.model;
    const tree = this.tree;
    const scene = this.host.view.scene;
    if (!m || !tree || !scene) return;
    m.messages = this.session.chat.channel(m.channel.type, m.channel.name);
    applyChatPopupBindings(tree, m, this.session.loc, this.host.timeZone);
    this.session.chat.markSeen(m.channel);
    this.toEnd = true;
    await fetchMissingImages(this.session.assets, scene, [tree]);
    if (this.disposed || this.tree !== tree) return;
    this.host.view.draw();
    if (exposeForTests()) window.__arcaneChatPopup = chatPopupTexts(tree);
  }
}
