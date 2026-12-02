import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { applyInfoBindings, applyRequirementsBindings, campaignInfo, INFO, infoTexts, REQUIREMENTS } from "../../src/screens/campaign-popups";
import { textOf } from "../../src/ui/tree";
import { build, label, raw, view } from "../support/ui-tree";

const loc = new Loc(new Map([["SIDE", "STITCH"], ["CAMPAIGN_INFO", "{0} INFO"], ["SIDE_DESC", "Help Stitch."], ["SIDE_DESC2", "Win stars."], ["GANTU", "Gantu"]]));
const gamedata = () =>
  Gamedata.load(
    { tables: async () => ({ campaign: [{ id: 2, nameKey: "SIDE", info: { infoString: ["SIDE_DESC", "SIDE_DESC2"], icons: [{ iconPath: "store/gantu", label: "GANTU" }, { iconPath: "store/stitch" }] } }, { id: 3, nameKey: "SIDE", info: { infoString: ["SIDE_DESC"] } }] }) },
    loc,
    ["campaign"],
  );
const infoView = () => {
  const spec: Record<string, ReturnType<typeof label>[]> = { [INFO.title]: [label("*CAMPAIGN INFO")], [INFO.text]: [label("*")], [INFO.icons]: [], [INFO.noIcons]: [] };
  for (const p of INFO.icon) {
    spec[`${p}/BG/Image`] = [raw()];
    spec[`${p}/Title`] = [label("*ICON LABEL")];
  }
  return view("ui_view_campaigninfopopupview", build("CampaignInfoPopupView", spec));
};

describe("campaign popups", () => {
  test("info: the title with the campaign's name, its texts a line each, its pictures with their labels", async () => {
    const gd = await gamedata();
    const d = campaignInfo(gd, loc, 2);
    expect(d).toEqual({ title: "STITCH INFO", text: "Help Stitch.\nWin stars.", icons: [{ image: "store/gantu", label: "Gantu" }, { image: "store/stitch", label: "" }] });
    const v = infoView();
    applyInfoBindings(v, d, new Map([["store/gantu", { bundle: "b", pathId: 1n }]]));
    expect(infoTexts(v)).toEqual({ title: "STITCH INFO", text: "Help Stitch.\nWin stars.", icons: 2 });
    expect(v.root.find(INFO.noIcons).active).toBe(false);
    expect(v.root.find(`${INFO.icon[1]}/BG/Image`).active).toBe(false); // its picture was not located
  });

  test("info without pictures shows the no-pictures layout", async () => {
    const v = infoView();
    applyInfoBindings(v, campaignInfo(await gamedata(), loc, 3), new Map());
    expect([v.root.find(INFO.icons).active, v.root.find(INFO.noIcons).active, infoTexts(v).icons]).toEqual([false, true, 0]);
  });

  test("entry requirements: the text", () => {
    const v = view("x", build("CampaignEntryRequirementsPopupView", { [REQUIREMENTS.text]: [label("*")] }));
    applyRequirementsBindings(v, "• REQUIRES LEVEL 15");
    expect(textOf(v.root.find(REQUIREMENTS.text))).toBe("• REQUIRES LEVEL 15");
  });
});
