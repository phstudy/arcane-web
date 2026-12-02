// Battle emotes (ui_view_battleemoteview), in modes whose rules allow them: the keyboard toggle opens a list of the
// local player's emotes (its bootstrap player's emote items, each shown by its inventory icon) with a mute toggle
// (kept in the prefs). Tapping an emote sends it and closes the keyboard; while muted it only says so. An emote a
// player sent (the battle server echoes it to everyone, the sender included) plays in that player's bubble — the
// local player's on the left, the other player's on the right — as its frames at the clip's rate, once, for the
// clip's duration; muted, none plays.
import type { Assets } from "../content/assets";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";

/** seconds in which the same emote of the same player counts as one arriving twice */
export const DUPLICATE_WINDOW = 0.5;
export const EMOTE_VIEW = "ui_view_battleemoteview";

const O = "Overlay Canvas";
export const EMOTE = {
  localRoot: `${O}/Local Player Emote`,
  localImage: `${O}/Local Player Emote/Local Player Emote Widget`,
  otherRoot: `${O}/Other Player Emote`,
  otherImage: `${O}/Other Player Emote/Other Player Emote Widget`,
  toggle: `${O}/Keyboard Toggle`,
  openIcon: `${O}/Keyboard Toggle/OPEN EMOTES`,
  closeIcon: `${O}/Keyboard Toggle/CLOSE EMOTES`,
  keyboard: `${O}/Emote Keyboard`,
  mute: `${O}/Emote Keyboard/Mute Toggle`,
  muteIcon: `${O}/Emote Keyboard/Mute Toggle/Icon`,
  muteOnIcon: `${O}/Emote Keyboard/Mute Toggle/Mute On Icon`,
  list: `${O}/Emote Keyboard/Scroll View Canvas/Scroll View/Viewport/Content`,
  item: "Emote List Item",
  itemIcon: "Emote Icon",
} as const;

/** the emote items of a battle: the local player's (the keyboard lists them) and every player's (any of them can play) */
export function emoteViews(players: readonly { emotes: readonly bigint[] }[], mine: { emotes: readonly bigint[] }): { choices: bigint[]; played: bigint[] } {
  return { choices: [...mine.emotes], played: [...new Set(players.flatMap((p) => p.emotes))] };
}

/** the prefab ("bundle/asset") an inventory item's subData names, when it has one */
function subDataPrefab(row: { subData?: unknown } | undefined): string | undefined {
  const prefab = (row?.subData as { prefab?: unknown } | undefined)?.prefab;
  return typeof prefab === "string" && prefab.includes("/") ? prefab : undefined;
}

/** the prefab an inventory item row plays as an emote: its subData's, for an item of the emote subtype */
export function emotePrefabOf(row: { subData_type?: unknown; subData?: unknown } | undefined): string | undefined {
  return row?.subData_type === "EmoteSubData" ? subDataPrefab(row) : undefined;
}

/** the prefab (bundle/asset) each emote item plays, for the items that have one */
export function emotePrefabs(items: ReadonlyMap<number, { subData?: unknown }>, ids: readonly bigint[]): Map<bigint, string> {
  const prefabs = new Map<bigint, string>();
  for (const id of ids) {
    const prefab = subDataPrefab(items.get(Number(id)));
    if (prefab) prefabs.set(id, prefab);
  }
  return prefabs;
}

/** an emote clip: its frames (textures of its bundle), shown at `fps`, for `duration` seconds */
export interface EmoteClip {
  fps: number;
  duration: number;
  frames: readonly ImageRef[];
}

/** the frame a clip shows `t` seconds after it started */
export function emoteFrame(clip: EmoteClip, t: number): number {
  return Math.min(Math.max(Math.trunc(clip.fps * t), 0), clip.frames.length - 1);
}

/** An emote item's clip from its prefab "<bundle>/<asset>" (the item's subData.prefab), through the asset API. */
export async function loadEmoteClip(assets: Pick<Assets, "named" | "read">, prefab: string): Promise<EmoteClip> {
  const slash = prefab.indexOf("/");
  const at = await assets.named(prefab.slice(0, slash), prefab.slice(slash + 1));
  const data = await assets.read(at.bundle, at.pathId);
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const sprites = Array.isArray(data._sprites) ? (data._sprites as { pathId: bigint }[]) : [];
  return { fps: num(data._fps), duration: num(data._durationS), frames: sprites.map((s) => ({ bundle: at.bundle, pathId: s.pathId })) };
}

export interface EmoteChoice {
  id: bigint;
  /** the item's icon ref, when located */
  icon: ImageRef | undefined;
}

export type EmoteTap = { kind: "send"; emote: bigint } | { kind: "muted" } | { kind: "handled" } | null;

interface Playing {
  clip: EmoteClip;
  t: number;
}

export class EmoteBoard {
  open = false;
  private readonly playing = new Map<"local" | "other", Playing>();
  /** emotes that arrived within the last DUPLICATE_WINDOW seconds, by player and emote, and their age */
  private readonly recent = new Map<string, number>();
  private readonly item: UiNode;
  /** the view's nodes, looked up once (a frame allocates nothing) */
  private readonly n: Record<"toggle" | "keyboard" | "openIcon" | "closeIcon" | "mute" | "muteIcon" | "muteOnIcon" | "list" | "localRoot" | "localImage" | "otherRoot" | "otherImage", UiNode>;

  constructor(
    readonly tree: UiTree,
    private readonly localPlayer: number,
    private readonly emotes: readonly EmoteChoice[],
    public muted: boolean,
  ) {
    const r = tree.root;
    this.n = {
      toggle: r.find(EMOTE.toggle),
      keyboard: r.find(EMOTE.keyboard),
      openIcon: r.find(EMOTE.openIcon),
      closeIcon: r.find(EMOTE.closeIcon),
      mute: r.find(EMOTE.mute),
      muteIcon: r.find(EMOTE.muteIcon),
      muteOnIcon: r.find(EMOTE.muteOnIcon),
      list: r.find(EMOTE.list),
      localRoot: r.find(EMOTE.localRoot),
      localImage: r.find(EMOTE.localImage),
      otherRoot: r.find(EMOTE.otherRoot),
      otherImage: r.find(EMOTE.otherImage),
    };
    this.item = this.n.list.find(EMOTE.item);
    this.n.list.children = emotes.map((e) => {
      const n = this.item.clone();
      const raw = n.find(EMOTE.itemIcon).component("RawImage");
      if (raw && e.icon) raw.texture = { bundle: e.icon.bundle, pathId: e.icon.pathId };
      return n;
    });
  }

  /** what a tap on the view's nodes `on` did */
  tap(on: readonly UiNode[]): EmoteTap {
    if (on.includes(this.n.toggle)) {
      this.open = !this.open;
      return { kind: "handled" };
    }
    if (!this.open) return null;
    if (on.includes(this.n.mute)) {
      this.muted = !this.muted;
      if (this.muted) this.playing.clear();
      return { kind: "handled" };
    }
    const i = this.n.list.children.findIndex((n) => on.includes(n));
    if (i < 0) return null;
    if (this.muted) return { kind: "muted" };
    this.open = false;
    return { kind: "send", emote: this.emotes[i]!.id };
  }

  /**
   * An emote arrived. False when the same player's same emote arrived a moment ago: the battle server's echo and the
   * result list can both deliver one, and it plays once.
   */
  arrive(player: number, emote: bigint): boolean {
    const key = `${player}:${emote}`;
    if (this.recent.has(key)) return false;
    this.recent.set(key, 0);
    return true;
  }

  /** a player's emote arrived (with its clip once loaded); none plays while muted */
  play(player: number, clip: EmoteClip): void {
    if (this.muted || !clip.frames.length) return;
    this.playing.set(player === this.localPlayer ? "local" : "other", { clip, t: 0 });
  }

  /** `dt` seconds passed (real time: emotes do not follow the battle speed) */
  advance(dt: number): void {
    for (const [k, age] of this.recent) {
      if (age + dt >= DUPLICATE_WINDOW) this.recent.delete(k);
      else this.recent.set(k, age + dt);
    }
    for (const [k, p] of this.playing) {
      p.t += dt;
      if (p.t >= p.clip.duration) this.playing.delete(k);
    }
  }

  /** Binds the view: the keyboard, the mute icons and the frame each bubble shows. */
  apply(): void {
    const n = this.n;
    setActive(n.keyboard, this.open);
    setActive(n.openIcon, !this.open);
    setActive(n.closeIcon, this.open);
    setActive(n.muteIcon, !this.muted);
    setActive(n.muteOnIcon, this.muted);
    this.bubble(n.localRoot, n.localImage, this.playing.get("local"));
    this.bubble(n.otherRoot, n.otherImage, this.playing.get("other"));
  }

  private bubble(root: UiNode, image: UiNode, p: Playing | undefined): void {
    setActive(root, !!p);
    const raw = image.component("RawImage");
    if (!p || !raw) return;
    const f = p.clip.frames[emoteFrame(p.clip, p.t)]!;
    if (raw.texture?.pathId !== f.pathId || raw.texture.bundle !== f.bundle) raw.texture = { bundle: f.bundle, pathId: f.pathId };
  }
}
