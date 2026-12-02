// The chat messages the session holds: the history the player fetch brings (PlayerResponse.chat_history: the club's
// channels) and the server's CHAT pushes (a message sent by the player or another player, a club system line), each
// kept once by its message id, in the order they were sent, at most CHANNEL_MAX a channel (the oldest go as a message
// comes in). Screens read a channel's messages and hear new ones and changes. The log also keeps what the chat remembers for the session: the channel
// last selected, the newest message seen per channel (the chat buttons' new-message badge) and the preview's channel.
import { ChatChannelType } from "./gen/serverproto_pb";
import type { ChatLine } from "./chat-lines";

/** the most messages a channel keeps */
export const CHANNEL_MAX = 80;

/** a channel: its type and its name on the server */
export interface ChannelKey {
  type: ChatChannelType;
  name: string;
}

const keyOf = (c: ChannelKey) => `${c.type}:${c.name}`;
const channelOf = (m: ChatLine) => `${m.channelType}:${m.channelName}`;
const byTime = (a: ChatLine, b: ChatLine) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0);

export class ChatLog {
  private messages: ChatLine[] = [];
  private readonly listeners = new Set<(m: ChatLine) => void>();
  private readonly changeListeners = new Set<() => void>();
  private readonly seen = new Map<string, bigint>();
  /** the channel the chat showed last (the chat opens on it while it is still one of the player's) */
  selected: ChannelKey | undefined;
  /** the chat preview's channel type, once chosen (unset: chosen by the player's club) */
  previewType: ChatChannelType = ChatChannelType.INVALID_CHANNEL;

  /** The history the player fetch brought; messages already pushed and not in it are kept. */
  reset(history: readonly ChatLine[]): void {
    const ids = new Set(history.map((m) => m.messageId));
    this.messages = [...history, ...this.messages.filter((m) => !m.messageId || !ids.has(m.messageId))];
    this.messages.sort(byTime);
    const counts = new Map<string, number>();
    // from the newest: each channel keeps its newest CHANNEL_MAX
    this.messages = this.messages.reduceRight<ChatLine[]>((kept, m) => {
      const k = channelOf(m);
      const n = (counts.get(k) ?? 0) + 1;
      counts.set(k, n);
      if (n <= CHANNEL_MAX) kept.push(m);
      return kept;
    }, []).reverse();
  }

  /** how many messages the log holds (all channels) */
  get held(): number {
    return this.messages.length;
  }

  /** A pushed message (one already held by its id replaces it); listeners hear it. */
  add(m: ChatLine): void {
    const i = m.messageId ? this.messages.findIndex((x) => x.messageId === m.messageId) : -1;
    if (i >= 0) this.messages.splice(i, 1);
    // after the messages sent no later than it (a binary search: the log is in order)
    let lo = 0;
    let hi = this.messages.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.messages[mid]!.timestamp <= m.timestamp) lo = mid + 1;
      else hi = mid;
    }
    this.messages.splice(lo, 0, m);
    const key = channelOf(m);
    let count = 0;
    for (const x of this.messages) if (channelOf(x) === key) count++;
    if (count > CHANNEL_MAX) this.messages.splice(this.messages.findIndex((x) => channelOf(x) === key), 1);
    for (const fn of [...this.listeners]) fn(m);
    this.changed();
  }

  /** Drops the messages of a player (blocked): none of them shows any more; listeners hear the change. */
  removeFrom(playerId: string): void {
    const before = this.messages.length;
    this.messages = this.messages.filter((m) => m.playerId !== playerId);
    if (this.messages.length !== before) this.changed();
  }

  /** The messages of a channel (its type; its name too when given), oldest first, the newest CHANNEL_MAX. */
  channel(type: ChatChannelType, name?: string): ChatLine[] {
    return this.messages.filter((m) => m.channelType === type && (name === undefined || !m.channelName || !name || m.channelName === name)).slice(-CHANNEL_MAX);
  }

  /** The channel's messages are seen up to its newest. */
  markSeen(c: ChannelKey): void {
    const last = this.channel(c.type, c.name).at(-1);
    if (last) this.seen.set(keyOf(c), last.timestamp);
  }

  /** The newest message seen in a channel (its time; 0 when none). */
  seenUpTo(c: ChannelKey): bigint {
    return this.seen.get(keyOf(c)) ?? 0n;
  }

  /** Calls `fn` for each message added from now on, until the returned function is called. */
  onMessage(fn: (m: ChatLine) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Calls `fn` whenever the messages shown change: one added, a player's dropped. */
  onChange(fn: () => void): () => void {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }

  private changed(): void {
    for (const fn of [...this.changeListeners]) fn();
  }
}
