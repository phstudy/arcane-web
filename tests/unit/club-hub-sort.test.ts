import { describe, expect, test } from "vitest";
import { bindSortHeading, HUB } from "../../src/screens/clubs-bindings";
import { textOf } from "../../src/ui/tree";
import { build, label, view } from "../support/ui-tree";

describe("club hub roster sort heading", () => {
  test("hidden for the default (role) order, else the chosen sort's name", () => {
    const v = view("ui_view_clubhubview", build("ClubHubView", { [HUB.sortHeading]: [label()] }));
    const loc = { t: (k: string) => `<${k}>` };
    bindSortHeading(v, 3, loc);
    expect([v.root.find(HUB.sortHeading).active, textOf(v.root.find(HUB.sortHeading))]).toEqual([true, "<CLUB_SORT_JOIN_DATE>"]);
    bindSortHeading(v, -1, loc);
    expect(v.root.find(HUB.sortHeading).active).toBe(false);
  });
});
