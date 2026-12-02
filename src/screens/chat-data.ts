// What the chat shows and allows, from the player and the gamedata: the channels (GLOBAL, the Friendly Brawls invites
// channel while the feature is on and unlocked, the club's channel and its system channel), which one opens, where a
// message can be typed and a brawls invite posted, emote messages ("emote:<item id>") and the player's emotes, the
// choices a tap on another player's avatar offers, and the chat preview (whether it shows, its channel, its lines).
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Gamedata, Row } from "../content/gamedata";
import type { Assets } from "../content/assets";
import type { Loc } from "../content/loc";
import type { ImageRef } from "../ui/tree";
import { locateIcons } from "./bind";
import { ChatChannelType, ChatMessageType, type ChatMessage, type ClubRole, type Player } from "../gen/serverproto_pb";
import type { ChannelKey } from "../chat-log";
import { canManageInvites, friendlyBrawlsUnlocked, type ChatChannel, type Choice } from "./clubs-data";

/** the chat feature (the preview and the chat buttons need it) */
export const CHAT_FEATURE = featureId("CHAT");

/** a channel of the chat list; `icon` says whether it shows the club's avatar (the club channels) */
export interface ListedChannel extends ChatChannel {
  icon: boolean;
}

type ChannelPlayer = Pick<Player, "clubId" | "clubName" | "globalChatChannelName" | "socialPvpChatChannelName" | "unlockedFeatures" | "disabledFeatures">;

/**
 * The player's chat channels, in the list's order: GLOBAL; BRAWLS INVITES when Friendly Brawls are on in the gamedata
 * (`killSwitch` off) and unlocked for the player; the club's channel and its system channel when in a club.
 */
export function chatChannels(player: ChannelPlayer, loc: Pick<Loc, "t">, killSwitch: boolean): ListedChannel[] {
  const out: ListedChannel[] = [{ type: ChatChannelType.GLOBAL_CHANNEL, name: player.globalChatChannelName, label: loc.t("CHAT_CHANNEL_GLOBAL"), icon: false }];
  if (!killSwitch && friendlyBrawlsUnlocked(player)) {
    out.push({ type: ChatChannelType.SOCIAL_CHALLENGES_CHANNEL, name: player.socialPvpChatChannelName, label: loc.t("SOCIAL_PVP_OPEN_CHALLENGE_CHANEL_DISPLAY_NAME"), icon: false });
  }
  if (player.clubId) {
    out.push({ type: ChatChannelType.CLUB_CHANNEL, name: player.clubId, label: player.clubName, icon: true });
    out.push({ type: ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL, name: player.clubId, label: loc.t("CLUB_SYSTEM_MESSAGE_CHANEL_DISPLAY_NAME", player.clubName), icon: true });
  }
  return out;
}

/** Whether the gamedata switched Friendly Brawls off (constants.socialPvpKillSwitch). */
export function brawlsKillSwitch(gd: Pick<Gamedata, "single">): boolean {
  return gd.single("constants").socialPvpKillSwitch === true;
}

/** The channel the chat opens on: the one asked for (by type), else the one shown last while it is still listed, else the first. */
export function openingChannel(channels: readonly ChatChannel[], last: ChannelKey | undefined, asked?: ChatChannelType): number {
  if (asked) {
    const i = channels.findIndex((c) => c.type === asked);
    if (i >= 0) return i;
  }
  if (last) {
    const i = channels.findIndex((c) => c.type === last.type && c.name === last.name);
    if (i >= 0) return i;
  }
  return 0;
}

/** Whether a message can be typed in a channel: not in the club's system channel nor (in the chat tab) the brawls invites. */
export function canType(type: ChatChannelType | undefined, inPopup = false): boolean {
  if (type === undefined || type === ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL) return false;
  return inPopup || type !== ChatChannelType.SOCIAL_CHALLENGES_CHANNEL;
}

/** Whether SEND BRAWLS INVITE shows: on the global and the club channel. */
export const canPostInvite = (type: ChatChannelType | undefined): boolean => type === ChatChannelType.GLOBAL_CHANNEL || type === ChatChannelType.CLUB_CHANNEL;

/** Where a brawls invite posted from a channel goes: the club's channel, or the global and the brawls invites channels. */
export function inviteChannels(c: ChatChannel, player: Pick<Player, "clubId" | "globalChatChannelName" | "socialPvpChatChannelName">): string[] {
  return c.type === ChatChannelType.CLUB_CHANNEL ? [player.clubId] : [player.globalChatChannelName, player.socialPvpChatChannelName];
}

// ---- emotes -----------------------------------------------------------------------------------------------------

const EMOTE_PREFIX = "emote:";

/** the text of a message that shows an emote */
export const emoteMessage = (itemId: bigint): string => `${EMOTE_PREFIX}${itemId}`;

/** The emote item a message shows (none: a text message). */
export function emoteOf(text: string): bigint | undefined {
  if (!text.startsWith(EMOTE_PREFIX)) return undefined;
  try {
    return BigInt(text.slice(EMOTE_PREFIX.length));
  } catch {
    return undefined;
  }
}

/** The emote items the player holds (the emote keyboard), in the gamedata's order. */
export function ownedEmotes(gd: Pick<Gamedata, "table">, player: Pick<Player, "itemInventory">): Row[] {
  const held = new Set(player.itemInventory.filter((i) => i.count >= 1n).map((i) => i.id));
  return gd.table("inventoryItem").filter((r) => r.type === "EMOTE" && held.has(BigInt(r.id as number | bigint)));
}

/** an emote item's static picture ("<bundle>/<name>"; empty for the few without one) */
export const emoteIcon = (row: Row | undefined): string => (typeof row?.icon === "string" ? row.icon : "");

/** The emote pictures of `ids` (their items' icons; none for an emote without one). */
export async function locateEmotes(assets: Pick<Assets, "named">, gd: Pick<Gamedata, "table">, ids: Iterable<bigint>): Promise<Map<bigint, ImageRef>> {
  const rows = new Map(gd.table("inventoryItem").map((r) => [BigInt(r.id as number | bigint), r] as const));
  const names = new Map<bigint, string>();
  for (const id of ids) {
    const icon = emoteIcon(rows.get(id));
    if (icon) names.set(id, icon);
  }
  const located = await locateIcons(assets, names.values());
  const out = new Map<bigint, ImageRef>();
  for (const [id, icon] of names) {
    const ref = located.get(icon);
    if (ref) out.set(id, ref);
  }
  return out;
}

// ---- the player menu (a tap on another player's avatar) -----------------------------------------------------------

export type PlayerAct = "profile" | "friend" | "block" | "report" | "invite";

/**
 * What a tap on another player's avatar offers: their profile, adding them as a friend (not one already), blocking and
 * reporting them, and inviting them to the club (the player may send invites; not on the club's own channels, whose
 * players are in it).
 */
export function playerChoices(o: { friend: boolean; role: ClubRole; inClub: boolean; channel: ChatChannelType }): Choice<PlayerAct>[] {
  const out: Choice<PlayerAct>[] = [{ act: "profile", look: "action", key: "CHAT_PLAYER_PROFILE_BUTTON", confirm: false }];
  if (!o.friend) out.push({ act: "friend", look: "standard", key: "FRIEND_ADD", confirm: false });
  out.push({ act: "block", look: "negative", key: "CHAT_PLAYER_BLOCK_BUTTON", confirm: false });
  out.push({ act: "report", look: "negative", key: "CHAT_PLAYER_REPORT_BUTTON", confirm: false });
  const clubChannel = o.channel === ChatChannelType.CLUB_CHANNEL || o.channel === ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL;
  if (o.inClub && canManageInvites(o.role) && !clubChannel) out.push({ act: "invite", look: "standard", key: "CLUB_INVITE_BUTTON", confirm: false });
  return out;
}

// ---- the chat preview ---------------------------------------------------------------------------------------------

/** the most lines the preview shows */
export const PREVIEW_MAX = 3;

/** Whether the chat preview shows: switched on in the settings and the chat unlocked. */
export function previewShown(player: Pick<Player, "unlockedFeatures" | "disabledFeatures">, enabled: boolean): boolean {
  return enabled && featureUnlocked(player, CHAT_FEATURE);
}

/** The preview's channel type: the one chosen when it is the global channel, else the club's when in a club, else global. */
export function previewType(chosen: ChatChannelType, player: Pick<Player, "clubId">): ChatChannelType {
  if (chosen !== ChatChannelType.INVALID_CHANNEL && chosen !== ChatChannelType.CLUB_CHANNEL) return chosen;
  return player.clubId ? ChatChannelType.CLUB_CHANNEL : ChatChannelType.GLOBAL_CHANNEL;
}

/** A message's preview line (rich text: the sender in teal, the text in lilac, the text drawn as is); none for system lines and emotes. */
export function previewLine(m: ChatMessage): string | undefined {
  if (m.messageType === ChatMessageType.SYSTEM_CHAT_MESSAGE || emoteOf(m.message) !== undefined || !m.message) return undefined;
  return `<color=#00FFCE>[${m.playerUsername}] <color=#CFABFF><noparse>${m.message}</noparse>`;
}

/** The preview's lines for a channel's messages (oldest first): the newest PREVIEW_MAX that make a line, newest last. */
export function previewLines(messages: readonly ChatMessage[]): string[] {
  return messages.flatMap((m) => previewLine(m) ?? []).slice(-PREVIEW_MAX);
}

/** Whether a chat button shows its new-message badge: a message newer than the channel's seen one, not the player's own, not an emote. */
export function hasNewMessage(messages: readonly ChatMessage[], seenUpTo: bigint, playerId: string): boolean {
  return messages.some((m) => m.timestamp > seenUpTo && m.playerId !== playerId && emoteOf(m.message) === undefined);
}
