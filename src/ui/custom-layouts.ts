// Layout components of the game's own classes, whose placement rule the generic layout (layout.ts) cannot read from
// their fields: each is a rule keyed by the component's class, run by the layout when it meets the component — `measure`
// as soon as the node's own size is needed (a layout group that does not control it reads it before placing it; it
// sets the node's size from its content alone), `size` before the node's rect is computed (it may set the node's own
// size and its children's), `arrange` after (it places the children in the node's rect). The rules see the layout's
// driven RectTransforms (`rt`) and text sizes.
//
// The chat feed: a message item sizes its bubble to its text (the message wraps at the item's width less the avatar's
// and the label's margins; the label takes the size it asks for, which holds its margins already, with its margins
// added once more, as the game's item does; the bubble is at least as wide as the sender's text and right margin and
// the time's left margin and text together, and as high as the sender line with its top and bottom margins and the
// message), and puts it beside its avatar: an outgoing message (avatar on the right) ends at the avatar, an
// incoming one (avatar on the left) starts after it, a message without an avatar (the club's system lines) spans the
// item. The feed stacks its items from its bottom up, `_spacing` apart, an outgoing item against the right edge, an
// incoming one against the left, a system line centred; the feed is the viewport's width and as high as its items.
//
// A cost button: its label left of its cost (costButton below). A collapsable section: its elements stacked in its
// content area, its height shown or hidden (collapsableWidget below).
import { refNode, type Padding, type RectData, type UiNode, type UiText } from "./tree";
import type { Size } from "./layout";

export interface LayoutContext {
  /** the node's RectTransform as the layout drives it (changes stick for this layout) */
  rt(n: UiNode): RectData;
  /** the size of the node's text laid out at most `maxWidth` wide (0 × 0 without a text measure) */
  textSize(text: UiText, maxWidth: number): Size;
  /** the width the label asks a layout for (a layout element's preferred width: its text and margins, as a fitter sizes it) */
  preferredWidth(text: UiText): number;
  /** the size the label asks for with its lines wrapped at `wrapWidth` (its text and margins, as the label computes it) */
  preferredSize(text: UiText, wrapWidth: number): Size;
}

export interface CustomLayout {
  measure?(n: UiNode, ctx: LayoutContext): void;
  size?(n: UiNode, parent: Size, ctx: LayoutContext): void;
  arrange?(n: UiNode, size: Size, ctx: LayoutContext): void;
}

const MESSAGE_ITEM = "ChatMessageListItem";

/** a message item's layout style: by its avatar's side (as the screen set it), none for a system line */
export type MessageStyle = "outgoing" | "incoming" | "system";
export function messageStyle(item: UiNode, ctx: LayoutContext): MessageStyle {
  const avatar = item.children.find((c) => c.name === "PlayerAvatar");
  if (!avatar?.active) return "system";
  return ctx.rt(avatar).anchorMin.x >= 0.5 ? "outgoing" : "incoming";
}

const child = (n: UiNode, name: string): UiNode | undefined => n.children.find((c) => c.name === name);
const textOf = (n: UiNode | undefined): UiText | undefined => n?.component("Text");
/** a label's left + right and top + bottom margins */
const hMargin = (t: UiText) => t.margin[0] + t.margin[2];
const vMargin = (t: UiText) => t.margin[1] + t.margin[3];

const chatMessage: CustomLayout = {
  size(item, _parent, ctx) {
    const r = ctx.rt(item);
    const width = r.sizeDelta.x; // the item is anchored at a point: its width is its own
    const style = messageStyle(item, ctx);
    const avatar = child(item, "PlayerAvatar");
    const avatarW = avatar && style !== "system" ? ctx.rt(avatar).sizeDelta.x * avatar.scale.x : 0;
    const content = child(item, "Content");
    const bubble = child(item, "Bubble");
    if (!content || !bubble) return;
    const contentW = width - avatarW;
    const message = child(content, "Message");
    const msg = textOf(message);
    let w = contentW;
    let h = 0;
    if (message && msg) {
      const maxW = Math.max(0, contentW - hMargin(msg));
      const pref = ctx.preferredSize(msg, maxW);
      const mw = Math.max(0, Math.min(pref.w, maxW));
      const mh = Math.max(0, pref.h);
      w = mw + hMargin(msg);
      h = mh + vMargin(msg);
      ctx.rt(message).sizeDelta = { x: w, y: h };
    }
    const sender = child(content, "Sender");
    const time = child(content, "Timestamp");
    const st = textOf(sender);
    const tt = textOf(time);
    // the sender's text and its right margin, the time's left margin and its text
    const head = (st ? ctx.textSize(st, Infinity).w + st.margin[2] : 0) + (tt ? tt.margin[0] + ctx.textSize(tt, Infinity).w : 0);
    w = style === "system" ? width : Math.max(w, head);
    h += sender ? ctx.rt(sender).sizeDelta.y + (st ? st.margin[1] + st.margin[3] : 0) : 0;
    ctx.rt(bubble).sizeDelta = { x: w, y: h };
    ctx.rt(content).sizeDelta = { x: w, y: h };
    r.sizeDelta = { x: width, y: h };
  },
  arrange(item, size, ctx) {
    const style = messageStyle(item, ctx);
    const avatar = child(item, "PlayerAvatar");
    const avatarW = avatar && style !== "system" ? ctx.rt(avatar).sizeDelta.x * avatar.scale.x : 0;
    for (const name of ["Bubble", "Content"]) {
      const c = child(item, name);
      if (!c) continue;
      const cr = ctx.rt(c);
      // bottom-left anchored: an outgoing bubble ends at the avatar, an incoming one starts after it
      const x = style === "outgoing" ? size.w - cr.sizeDelta.x - avatarW : style === "incoming" ? avatarW : 0;
      cr.anchoredPosition = { x, y: 0 };
    }
  },
};

const chatFeed: CustomLayout = {
  size(feed, parent, ctx) {
    const items = feed.children.filter((c) => c.active && c.rect);
    let total = 0;
    for (const it of items) {
      if (!it.components.some((c) => c.type === MESSAGE_ITEM)) continue;
      chatMessage.size!(it, parent, ctx);
      total += ctx.rt(it).sizeDelta.y + spacingOf(feed);
    }
    const p = paddingOf(feed);
    const height = total === 0 ? 0 : total - spacingOf(feed) + (p?.bottom ?? 0) + (p?.top ?? 0);
    const r = ctx.rt(feed);
    // anchored at a point: its size is its sizeDelta (the viewport's width, its items' height)
    r.sizeDelta = { x: parent.w, y: height };
  },
  arrange(feed, size, ctx) {
    let y = paddingOf(feed)?.bottom ?? 0;
    for (const it of feed.children) {
      if (!it.active || !it.rect || !it.components.some((c) => c.type === MESSAGE_ITEM)) continue;
      const r = ctx.rt(it);
      const style = messageStyle(it, ctx);
      r.anchorMin = { x: 0, y: 0 };
      r.anchorMax = { x: 0, y: 0 };
      r.pivot = style === "outgoing" ? { x: 1, y: 0 } : style === "incoming" ? { x: 0, y: 0 } : { x: 0.5, y: 0 };
      r.anchoredPosition = { x: style === "outgoing" ? size.w : style === "incoming" ? 0 : size.w / 2, y };
      y += r.sizeDelta.y + spacingOf(feed);
    }
  },
};

function paddingOf(feed: UiNode): Padding | undefined {
  const g = feed.components.find((c) => c.type === "ChatFeedLayoutGroup");
  return g?.kind === "Other" ? g.padding : undefined;
}

function spacingOf(feed: UiNode): number {
  return feed.components.find((c) => c.type === "ChatFeedLayoutGroup")?.numberRefs?._spacing ?? 0;
}

/**
 * A cost button (a button with a label and a cost: the cost's number, its coin in the number's left margin): unless it
 * opts out, the cost sits `_buttonMargin` from the right edge, and the label takes the width left of it from the
 * margin on the left, aligned left; without a cost the label spans the button between its margins, centred; without
 * a label the cost is centred. Its label and cost are the children named "Text" and "Cost Text".
 */
const costButton: CustomLayout = {
  arrange(btn, size, ctx) {
    const refs = btn.components.find((c) => c.type === "CostButton")?.numberRefs ?? {};
    if (refs._ignoreAutoLayout) return;
    const cost = child(btn, "Cost Text");
    const label = child(btn, "Text");
    const costText = textOf(cost);
    if (!cost?.rect || !costText) return;
    const m = refs._buttonMargin ?? 0;
    let avail = size.w - 2 * m;
    const shown = cost.active;
    const labelText = label?.active ? textOf(label) : undefined;
    if (shown) {
      const costW = ctx.preferredWidth(costText);
      const cr = ctx.rt(cost);
      if (labelText?.text && !refs._ignoreLabelAutoLayout) {
        cr.anchoredPosition = { x: -m, y: cr.anchoredPosition.y };
        avail -= costW;
      } else {
        cr.anchoredPosition = { x: -(m + (avail - costW) / 2), y: cr.anchoredPosition.y };
        return;
      }
    }
    if (!label?.rect || !labelText || refs._ignoreLabelAutoLayout) return;
    // inset from the left edge by the margin, `avail` wide
    const lr = ctx.rt(label);
    lr.anchorMin = { x: 0, y: lr.anchorMin.y };
    lr.anchorMax = { x: 0, y: lr.anchorMax.y };
    lr.sizeDelta = { x: avail, y: lr.sizeDelta.y };
    lr.anchoredPosition = { x: m + lr.pivot.x * avail, y: lr.anchoredPosition.y };
    labelText.halign = shown ? 1 : 2;
  },
};

export const COLLAPSABLE_WIDGET = "CollapsableWidget";
/** the field of a collapsable section's component holding whether its content shows (1) or is hidden (0) */
export const CONTENT_VISIBLE = "_contentVisible";

/**
 * A collapsable section: a title area over a content area (masked) whose elements are stacked from its top,
 * `_itemSpacing` after each: a text at its preferred height, a highlight (a rich element) as high as its description
 * plus its `_heightPadding`, at least its `_minimumHeight` (whole units). Shown, the section is as high as its elements
 * with their spacing, its title area and its top padding; hidden, as high as its title area less its top padding, the
 * content moved up by the elements' height (out of its mask).
 */
const collapsableWidget: CustomLayout = {
  measure(w, ctx) {
    const comp = w.components.find((c) => c.type === COLLAPSABLE_WIDGET);
    const area = refNode(w, w, "_contentArea");
    if (!comp || !area?.rect) return;
    const f = comp.numberRefs ?? {};
    let height = 0;
    for (const el of area.children) {
      if (!el.active || !el.rect) continue;
      const r = ctx.rt(el);
      const rich = el.components.find((c) => c.type === "CollapsableRichElement");
      let h = r.sizeDelta.y;
      if (rich) {
        const desc = refNode(el, el, "_description");
        const t = desc?.component("Text");
        const width = r.sizeDelta.x + (desc?.rect ? ctx.rt(desc).sizeDelta.x : 0);
        const textH = t ? ctx.textSize(t, Math.max(0, width - hMargin(t))).h + vMargin(t) : 0;
        h = Math.trunc(Math.max(textH + (rich.numberRefs?._heightPadding ?? 0), rich.numberRefs?._minimumHeight ?? 0));
      } else {
        const t = el.component("Text");
        if (t) h = ctx.textSize(t, Math.max(0, r.sizeDelta.x - hMargin(t))).h + vMargin(t);
      }
      r.sizeDelta = { x: r.sizeDelta.x, y: h };
      r.anchoredPosition = { x: 0, y: -height };
      height += (f._itemSpacing ?? 0) + h;
    }
    const shown = (f[CONTENT_VISIBLE] ?? 1) !== 0;
    const title = f._titleAreaHeight ?? 0;
    const pad = f._topPadding ?? 0;
    const ar = ctx.rt(area);
    ar.sizeDelta = { x: ar.sizeDelta.x, y: height };
    ar.anchoredPosition = { x: ar.anchoredPosition.x, y: shown ? 0 : height };
    const wr = ctx.rt(w);
    wr.sizeDelta = { x: wr.sizeDelta.x, y: shown ? height + title + pad : title - pad };
  },
};

/** the game's layout components by class */
export const CUSTOM_LAYOUTS: ReadonlyMap<string, CustomLayout> = new Map([
  ["ChatFeedLayoutGroup", chatFeed],
  [MESSAGE_ITEM, chatMessage],
  ["CostButton", costButton],
  [COLLAPSABLE_WIDGET, collapsableWidget],
]);
