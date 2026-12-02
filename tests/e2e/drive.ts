// How an end-to-end spec drives the client the way a player does: taps on prefab nodes where they are drawn, waits for
// screens.
import { expect, type Page } from "@playwright/test";
import { TABS as LOGIN_TABS } from "../../src/screens/daily-login-bindings";
import { passTitle } from "../support/title";

/** the most 2D trees a screen stacks (view, HUD, popups) */
const MAX_TREES = 10;

export interface Driver {
  page: Page;
  /** taps node `path` where it is drawn: in tree `tree`, or the topmost tree that has it on screen */
  tap(path: string, tree?: number): Promise<void>;
  /** whether node `path` is drawn on screen in any tree */
  shown(path: string): Promise<boolean>;
  /** waits for `.screen.<name>[data-ready]` of one of `screen` (or a "Could not" status, which throws) */
  ready(screen: string | string[]): Promise<void>;
  /** waits for the home screen and its 3D world; closes the daily login home opens by itself */
  home(): Promise<void>;
  /** reads a test hook the screens publish (window.__arcane<name>) */
  hook<T = unknown>(name: string): Promise<T>;
  /** drags from (x0, y0) to (x1, y1), in CSS pixels */
  drag(x0: number, y0: number, x1: number, y1: number): Promise<void>;
}

async function findTree(page: Page, path: string, tree?: number): Promise<{ x: number; y: number } | null> {
  return page.evaluate(
    ([p, t, max]) => {
      const trees = t === null ? Array.from({ length: max }, (_, i) => max - 1 - i) : [t];
      for (const i of trees) {
        const at = window.__arcaneLocate?.(i, p);
        if (at?.onScreen) return { x: at.x, y: at.y };
      }
      return null;
    },
    [path, tree ?? null, MAX_TREES] as const,
  );
}

export function driver(page: Page): Driver {
  const d: Driver = {
    page,
    async tap(path, tree) {
      await expect.poll(async () => (await findTree(page, path, tree)) !== null, { message: `${path} on screen`, timeout: 30_000 }).toBe(true);
      const at = (await findTree(page, path, tree))!;
      await page.mouse.click(at.x, at.y);
    },
    async shown(path) {
      return (await findTree(page, path)) !== null;
    },
    async ready(screen) {
      const shown = page.locator([screen].flat().map((s) => `.screen.${s}[data-ready="true"]`).join(", "));
      const failed = page.locator(".screen .status", { hasText: /^Could not/ });
      await expect(shown.or(failed)).toBeVisible({ timeout: 120_000 });
      if (await failed.count()) throw new Error(await failed.innerText());
    },
    async home() {
      await d.ready("home");
      await passTitle(page);
      await page.waitForFunction(() => window.__arcaneHome?.world?.shown === true && window.__arcaneHomePopup !== undefined, null, { timeout: 120_000 });
      if (await page.locator(".screen.daily-login").count()) {
        await d.ready("daily-login");
        await d.tap(LOGIN_TABS.close);
        await expect(page.locator(".screen.daily-login")).toHaveCount(0);
      }
    },
    hook: (name) => page.evaluate((n) => (window as unknown as Record<string, unknown>)[`__arcane${n}`], name) as never,
    async drag(x0, y0, x1, y1) {
      await page.mouse.move(x0, y0);
      await page.mouse.down();
      await page.mouse.move(x1, y1, { steps: 12 });
      await page.mouse.up();
    },
  };
  return d;
}
