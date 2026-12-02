// Which guide step shows, and when (the guide groups of guide-data.ts). One group is active at a time:
//
// - When a view comes on screen and no group is active, the player's groups (in the order the server lists them) that
//   pass their display condition and whose first message names that view compete: the lowest priority number wins,
//   the earlier one on a tie. Its first message shows at once, unless it waits for a view to leave.
// - A message shows over the first of its views that is on screen; one that waits for a view to leave shows when one
//   of those views leaves.
// - Going on (OK, the pointed-at button tapped) shows the next message; after the last one the group is dismissed on
//   the server (dismiss_contextual_message) and the next group is looked for. A group that starts over until the
//   server completes it begins again instead.
// - When the server's pushes have been applied, an active group the server completed (no longer the player's) ends,
//   and a group is looked for among the views on screen.
import { leadsSomewhere, type GuideGroup, type GuideMessage } from "./guide-data";

/** a message on screen: its group, its index there, and the view it shows over */
export interface GuideStep {
  group: GuideGroup;
  index: number;
  message: GuideMessage;
  view: string;
}

export interface GuideHost {
  groups: ReadonlyMap<bigint, GuideGroup>;
  /** the player's groups, in the server's order */
  unlocked(): readonly bigint[];
  /** the group's display condition holds for the player now */
  passes(group: GuideGroup): boolean;
  /** tells the server the group is done (once; the guide waits for it) */
  dismiss(group: GuideGroup): Promise<void>;
  /** follows a message's deep link */
  deepLink(message: GuideMessage): void;
}

export class Guide {
  private active: { group: GuideGroup; index: number } | null = null;
  private shownStep: GuideStep | null = null;
  private dismissing = false;
  private views: string[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(private readonly host: GuideHost) {}

  /** the message on screen, if any */
  get step(): GuideStep | null {
    return this.shownStep;
  }

  /** the active group's id (0: none) */
  get activeGroup(): bigint {
    return this.active?.group.id ?? 0n;
  }

  /** Calls `fn` when the message on screen changes, until the returned function is called. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The views on screen now (the screen's trees by their root names, bottom first). */
  setViews(views: readonly string[]): void {
    const before = this.views;
    this.views = [...views];
    if (this.shownStep && !this.views.includes(this.shownStep.view)) this.hide();
    for (const v of before) if (!this.views.includes(v)) this.viewHidden(v);
    for (const v of this.views) if (!before.includes(v)) this.viewShown(v);
  }

  /** The server's pushes were applied (groups unlocked or completed): see the file comment. */
  pushesApplied(): void {
    const a = this.active;
    if (a && !this.dismissing && !this.host.unlocked().includes(a.group.id)) {
      this.active = null;
      this.hide();
    }
    if (!this.active) this.pick(null);
  }

  /** The message on screen was followed (OK, or its pointed-at node tapped): the next one, or the group's end. */
  next(): void {
    const a = this.active;
    if (!a || !this.shownStep) return;
    const message = this.shownStep.message;
    // a message bubble's OK follows its deep link first
    if (message.type === "SIMPLE_MESSAGE" && leadsSomewhere(message)) this.host.deepLink(message);
    a.index++;
    this.hide();
    if (a.index >= a.group.messages.length) this.end();
    else this.tryShow(false);
  }

  /** A two-button dialog's cancel: the whole group ends. */
  cancel(): void {
    if (!this.active) return;
    this.hide();
    this.end();
  }

  private viewShown(view: string): void {
    if (!this.active) this.pick(view);
    else if (!this.shownStep) this.tryShow(false);
  }

  private viewHidden(view: string): void {
    const a = this.active;
    if (!a || this.shownStep || this.dismissing) return;
    if (a.group.messages[a.index]?.viewHiddenTriggers.includes(view)) this.tryShow(true);
  }

  /** looks for a group to start: over `view`, or (null) over any view on screen */
  private pick(view: string | null): void {
    if (this.active || this.dismissing) return;
    let best: GuideGroup | null = null;
    for (const id of this.host.unlocked()) {
      const g = this.host.groups.get(id);
      const first = g?.messages[0];
      if (!g || !first || !this.host.passes(g)) continue;
      const on = first.viewTriggers.some((v) => (view === null ? this.views.includes(v) : v === view));
      if (on && (!best || g.priority < best.priority)) best = g;
    }
    if (!best) return;
    this.active = { group: best, index: 0 };
    this.tryShow(false);
  }

  private tryShow(ignoreHiddenTriggers: boolean): void {
    const a = this.active;
    const m = a?.group.messages[a.index];
    if (!a || !m || this.shownStep || this.dismissing) return;
    if (m.viewHiddenTriggers.length && !ignoreHiddenTriggers) return;
    const view = m.viewTriggers.find((v) => this.views.includes(v));
    if (view === undefined) return;
    this.shownStep = { group: a.group, index: a.index, message: m, view };
    this.tell();
  }

  private end(): void {
    const a = this.active;
    if (!a) return;
    if (a.group.resets) {
      a.index = 0;
      this.tryShow(false);
      return;
    }
    this.dismissing = true;
    this.host.dismiss(a.group).then(
      () => {
        this.dismissing = false;
        this.active = null;
        this.pick(null);
      },
      () => {
        // not confirmed: the group stays the player's on the server and starts again when its view shows again
        this.dismissing = false;
        this.active = null;
      },
    );
  }

  private hide(): void {
    if (!this.shownStep) return;
    this.shownStep = null;
    this.tell();
  }

  private tell(): void {
    for (const fn of [...this.listeners]) fn();
  }
}
