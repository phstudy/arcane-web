import { describe, expect, test } from "vitest";
import type { RectData } from "../../src/ui/tree";
import { expandedViewport, expandViewport } from "../../src/content/prefab";

const r = (p: Partial<RectData>): RectData => ({ anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 }, pivot: { x: 0, y: 1 }, anchoredPosition: { x: 3, y: 4 }, sizeDelta: { x: 0, y: 0 }, ...p });

describe("a scroll rect's expanding viewport", () => {
  const bar = { fileId: 0, pathId: 7n };
  const none = { fileId: 0, pathId: 0n };
  test("only a scroll rect with a scrollbar set and in auto hide and expand mode drives its viewport", () => {
    expect(expandedViewport({ m_Viewport: 1, m_VerticalScrollbar: bar, m_VerticalScrollbarVisibility: 2 })).toEqual({ viewport: 1 });
    expect(expandedViewport({ m_Viewport: 1, m_HorizontalScrollbar: bar, m_HorizontalScrollbarVisibility: 2, m_VerticalScrollbarVisibility: 0 })).toEqual({ viewport: 1 });
    // the expand mode without its scrollbar: nothing driven
    expect(expandedViewport({ m_Viewport: 1, m_VerticalScrollbar: none, m_VerticalScrollbarVisibility: 2 })).toBeNull();
    expect(expandedViewport({ m_Viewport: 1, m_HorizontalScrollbar: bar, m_VerticalScrollbarVisibility: 2 })).toBeNull();
    expect(expandedViewport({ m_Viewport: 1, m_VerticalScrollbar: bar, m_VerticalScrollbarVisibility: 1 })).toBeNull();
    expect(expandedViewport({ m_Viewport: 1, m_VerticalScrollbar: bar, m_VerticalScrollbarVisibility: 2, m_Enabled: 0 })).toBeNull();
    expect(expandedViewport({ m_VerticalScrollbar: bar, m_VerticalScrollbarVisibility: 2 })).toBeNull();
  });

  test("a zero rect stretches over the scroll rect; one saved stretched keeps its size (room for a scrollbar)", () => {
    const zero = r({});
    expandViewport(zero);
    expect(zero).toMatchObject({ anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 0 }, pivot: { x: 0, y: 1 } });
    const saved = r({ anchorMax: { x: 1, y: 1 }, sizeDelta: { x: -17, y: 0 } });
    expandViewport(saved);
    expect(saved.sizeDelta).toEqual({ x: -17, y: 0 });
  });
});
