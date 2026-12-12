// Taps the way a player does on a screen that may still move: a node is tapped once it is drawn (not at scale 0 or
// fully transparent) and stands still, on screen and at the same place two frames apart. A popup scales in as it opens, a home tile slides in, a list still glides: a tap taken
// mid-motion lands where the node was, not where it is (on another tile, or on nothing).
import type { Page } from "@playwright/test";

/** a wait for what a tap needs first (a popup's prefab and images, a screen's first frames): seconds when warm, more on
 *  a busy machine */
export const LOADS = 120_000;

/** how long a page may draw no frame before a wait on its frames gives up: its tab hidden, or its main thread stuck */
export const NO_FRAME_MS = 15_000;

/** where node `path` of tree `tree` stands once it stands still */
export async function stillAt(page: Page, tree: number, path: string): Promise<{ x: number; y: number }> {
  // one look across two frames: where it stands, or why not yet ("noframe": no frame came within a second)
  const look = () =>
    page.evaluate(
      ([t, p]) =>
        new Promise<{ x: number; y: number } | "noframe" | "not drawn" | "off screen" | "moving">((done) => {
          const a = window.__arcaneLocate?.(t as number, p as string);
          const timer = setTimeout(() => done("noframe"), 1000);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer);
              const b = window.__arcaneLocate?.(t as number, p as string);
              // drawn (a button that pops in waits at scale 0 or fully transparent first), on screen and not moving
              if (!a || !b || !(b.w > 0 && b.h > 0 && b.alpha > 0)) return done("not drawn");
              if (!a.onScreen) return done("off screen");
              done(a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h ? { x: b.x, y: b.y } : "moving");
            }),
          );
        }),
      [tree, path] as const,
    );
  const end = Date.now() + LOADS;
  let framesSince = Date.now();
  let why = "";
  for (;;) {
    // a main thread too stuck to run the look at all counts as no frame too
    let timer: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([look(), new Promise<"noframe">((res) => (timer = setTimeout(() => res("noframe"), 5000)))]);
    clearTimeout(timer);
    if (typeof r === "object") return r;
    if (r !== "noframe") framesSince = Date.now();
    else if (Date.now() - framesSince > NO_FRAME_MS)
      throw new Error(`${tree}:${path}: the page drew no frame for ${NO_FRAME_MS / 1000} s (its tab hidden behind another page, or its main thread stuck); a screenshot shows what it last drew`);
    why = r;
    if (Date.now() > end) throw new Error(`${tree}:${path} not on screen and still after ${LOADS / 1000} s (last: ${why})`);
    await new Promise((res) => setTimeout(res, 100));
  }
}

/** Taps node `path` of tree `tree` once it stands still (see stillAt). */
export async function tapStill(page: Page, tree: number, path: string): Promise<void> {
  const at = await stillAt(page, tree, path);
  await page.mouse.click(at.x, at.y);
}

/**
 * Drags a sideways list until node `path` of tree `tree` stands still on screen, as a player does. A drag leaves the list
 * gliding on (its inertia), so after each drag the list is let come to rest before it is looked at; a glide that carried
 * the node past the screen's left edge is dragged back. `at`: where the drags start (on the list), `distance`: how far
 * each one goes.
 */
export async function dragIntoView(page: Page, tree: number, path: string, { at = { x: 900, y: 400 }, distance = 400 } = {}): Promise<void> {
  const locate = () => page.evaluate(([t, p]) => window.__arcaneLocate?.(t as number, p as string) ?? null, [tree, path] as const);
  const rest = async () => {
    const end = Date.now() + 15_000;
    let last = await locate();
    for (;;) {
      await new Promise((res) => setTimeout(res, 250));
      const now = await locate();
      if ((now?.x ?? null) === (last?.x ?? null) || Date.now() > end) return now;
      last = now;
    }
  };
  const end = Date.now() + LOADS;
  for (;;) {
    const l = await rest();
    if (l?.onScreen) return;
    if (Date.now() > end) throw new Error(`${tree}:${path} not dragged on screen after ${LOADS / 1000} s (last: ${l ? `x ${Math.round(l.x)}` : "not drawn"})`);
    const dir = l && l.x < 0 ? 1 : -1; // past the left edge: back to the right
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + dir * distance, at.y, { steps: 8 });
    await page.mouse.up();
  }
}

/**
 * Turns the wheel over a list (its viewport, node `viewport` of tree `tree`) until node `path` of that tree stands inside
 * the viewport, as a player does on a column longer than its view (the daily login's calendar tabs). On screen is not
 * enough: a node below the viewport's edge is clipped, and a tap there lands on whatever is under it.
 */
export async function wheelIntoView(page: Page, tree: number, path: string, viewport: string, { step = 120, turns = 30 } = {}): Promise<void> {
  const locate = (p: string) => page.evaluate(([t, q]) => window.__arcaneLocate?.(t as number, q as string) ?? null, [tree, p] as const);
  const view = await locate(viewport);
  if (!view?.onScreen) throw new Error(`${tree}:${viewport} is not on screen: the wheel has no list to turn`);
  const inside = async () => {
    const at = await locate(path);
    return !!at && Math.abs(at.x - view.x) <= (view.w - at.w) / 2 + 1 && Math.abs(at.y - view.y) <= (view.h - at.h) / 2 + 1;
  };
  await page.mouse.move(view.x, view.y);
  for (let i = 0; i < turns && !(await inside()); i++) {
    await page.mouse.wheel(0, step);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  if (!(await inside())) throw new Error(`${tree}:${path} not inside ${viewport} after ${turns} wheel turns: does the list scroll (wheel) that far?`);
}
