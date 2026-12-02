// The campaign's two information popups. Entry requirements (ui_view_campaignentryrequirementspopupview): a locked
// campaign card opens it, one line per requirement (campaign-requirements.ts). Campaign info
// (ui_view_campaigninfopopupview): the map's info button opens it: "<campaign> INFO", the campaign's info texts one
// per line, and up to three pictures with their labels (or none). Paths start below each view's root and were read
// from the v29 prefabs.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { campaignRow } from "./campaign-data";

export const REQUIREMENTS_VIEW = "ui_view_campaignentryrequirementspopupview";
export const INFO_VIEW = "ui_view_campaigninfopopupview";

export const REQUIREMENTS = {
  panel: "Overlay Canvas/Locked Reasons Popup",
  text: "Overlay Canvas/Locked Reasons Popup/Area/Text",
} as const;

const L = "Overlay Canvas/Area/Scroll Canvas/Scroller/Viewport/Layout Group";
export const INFO = {
  panel: "Overlay Canvas/Area",
  title: "Overlay Canvas/Area/Banner/Title",
  text: `${L}/Text`,
  icons: `${L}/Icons Area`,
  noIcons: `${L}/No Icons`,
  /** the picture widgets, in order */
  icon: [`${L}/Icons Area/IconWidget`, `${L}/Icons Area/IconWidget (1)`, `${L}/Icons Area/IconWidget (2)`],
} as const;
/** below each picture widget */
const ICON = { image: "BG/Image", label: "Title" } as const;

export function applyRequirementsBindings(view: UiTree, text: string): void {
  setText(view.root.find(REQUIREMENTS.text), text);
}

export interface CampaignInfo {
  title: string;
  text: string;
  icons: { image: string; label: string }[];
}

export function campaignInfo(gd: Gamedata, loc: Pick<Loc, "t">, campaignId: number): CampaignInfo {
  const c = campaignRow(gd, campaignId);
  const info = (c.info as Row | undefined) ?? {};
  const strings = Array.isArray(info.infoString) ? (info.infoString as unknown[]) : [];
  const icons = Array.isArray(info.icons) ? (info.icons as Row[]) : [];
  return {
    title: loc.t("CAMPAIGN_INFO", loc.t(String(c.nameKey ?? ""))),
    text: strings.map((k) => loc.t(String(k))).join("\n"),
    icons: icons.map((i) => ({ image: String(i.iconPath ?? ""), label: i.label ? loc.t(String(i.label)) : "" })),
  };
}

export function applyInfoBindings(view: UiTree, d: CampaignInfo, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(INFO.title), d.title);
  setText(root.find(INFO.text), d.text);
  setActive(root.find(INFO.icons), d.icons.length > 0);
  setActive(root.find(INFO.noIcons), d.icons.length === 0);
  INFO.icon.forEach((path, i) => {
    const w = root.find(path);
    const icon = d.icons[i];
    setActive(w, !!icon);
    if (!icon) return;
    const img = w.find(ICON.image);
    setActive(img, setTexture(img, icons.get(icon.image)));
    setText(w.find(ICON.label), icon.label);
  });
}

/** What the info popup shows (tests and the end-to-end hook). */
export function infoTexts(view: UiTree): { title: string; text: string; icons: number } {
  const root = view.root;
  return { title: textOf(root.find(INFO.title)), text: textOf(root.find(INFO.text)), icons: INFO.icon.filter((p) => root.find(p).active).length };
}
