// A cost in an item gems do not buy: the item's text in an OK alert, or with GO TO STORE following its "get more" link.
import { describe, expect, test, vi } from "vitest";
import type { ConfirmDialog, Question } from "../../src/screens/confirm-dialog";
import type { Nav } from "../../src/screens/nav";
import { askShortfall } from "../../src/screens/shortfall-dialog";
import { DeepLink, LINK_FEATURES } from "../../src/screens/deep-link";
import { gamedataFeatureId } from "../../src/content/lockable-features";

const loc = { t: (k: string) => `t(${k})` };

function fakes() {
  const asked: { q: Question; then: () => void }[] = [];
  const alerts: string[] = [];
  const dialog: Pick<ConfirmDialog, "ask" | "alert"> = {
    ask: async (q, then) => void asked.push({ q, then }),
    alert: async (text) => void alerts.push(text),
  };
  const did: string[] = [];
  // the player has the store's feature unlocked (deep links check a location's feature first)
  const player = { unlockedFeatures: [BigInt(gamedataFeatureId(LINK_FEATURES[DeepLink.Store]!))], disabledFeatures: [] };
  const session = { player: async () => player, gamedata: async () => ({}), loc };
  const nav = { home: () => did.push("home"), push: () => did.push("push"), log: (e: unknown) => did.push(`log ${String(e)}`), session } as unknown as Nav;
  return { dialog, nav, asked, alerts, did };
}

describe("askShortfall", () => {
  test("without a get more link: the OK alert with the item's text", async () => {
    const f = fakes();
    await askShortfall(f.dialog, f.nav, loc, "NOT ENOUGH", null);
    expect(f.alerts).toEqual(["NOT ENOUGH"]);
    expect(f.asked).toEqual([]);
  });

  test("with one: GO TO STORE, which leaves and follows the link from home", async () => {
    const f = fakes();
    const leaving = vi.fn();
    await askShortfall(f.dialog, f.nav, loc, "NOT ENOUGH", { location: 10, param: "77" }, leaving);
    expect(f.asked.map((a) => a.q)).toEqual([{ text: "NOT ENOUGH", button: "t(INSUFFICIENT_CURRENCY_GO_TO_STORE)" }]);
    f.asked[0]!.then();
    expect(leaving).toHaveBeenCalledOnce();
    for (let i = 0; i < 5; i++) await vi.dynamicImportSettled();
    expect(f.did).toEqual(["home", "push"]);
  });
});
