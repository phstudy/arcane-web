// Typing into a view's input field (a search, a name, a code): the canvas draws the field, so while the player types a
// page text box lies over the field's place, with the field's text; Enter keeps the text; Escape or leaving the box
// (blur) cancels: the field keeps its previous text. Only one box at a time: opening another closes the first (as left).
import type { LaidOut } from "../ui/layout";
import type { UiNode } from "../ui/tree";

export interface TextEntry {
  /** the text the field shows now */
  value: string;
  /** characters at most, when the game's code sets the field's limit itself (otherwise the field's own limit) */
  maxLength?: number;
  /** what the box says while empty */
  placeholder?: string;
  /** what the field keeps of each change typed (the game's field drops characters it does not take as they are typed) */
  filter?: (typed: string) => string;
}

/** where a drawn node lies on the page, in CSS pixels relative to the canvas */
export function boxOf(laid: readonly LaidOut[], node: UiNode, canvas: { width: number; clientWidth: number }): { left: number; top: number; width: number; height: number } | null {
  const l = laid.find((x) => x.node === node);
  if (!l) return null;
  const px = canvas.width / (canvas.clientWidth || 1);
  return { left: l.rect.x / px, top: l.rect.y / px, width: l.rect.w / px, height: l.rect.h / px };
}

/** the most characters the input field at `node` takes as the prefab sets it (its input component's limit); none: no limit */
export function fieldLimit(node: UiNode): number | undefined {
  for (const c of node.components) if (c.kind === "Other" && c.characterLimit) return c.characterLimit;
  return undefined;
}

let open: { input: HTMLInputElement; done: (v: string | null) => void } | undefined;

/**
 * Opens a text box over `node` (as last drawn in `laid`) in `host` (the screen's element); resolves with the text
 * entered, or null when the player left it without Enter.
 */
export function editText(host: HTMLElement, canvas: HTMLCanvasElement, laid: readonly LaidOut[], node: UiNode, entry: TextEntry): Promise<string | null> {
  open?.done(null);
  const box = boxOf(laid, node, canvas);
  const input = document.createElement("input");
  input.className = "view-input";
  input.type = "text";
  input.value = entry.value;
  input.placeholder = entry.placeholder ?? "";
  const max = entry.maxLength ?? fieldLimit(node);
  if (max) input.maxLength = max;
  input.autocomplete = "off";
  input.spellcheck = false;
  if (box) Object.assign(input.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  host.append(input);
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: string | null) => {
      if (settled) return;
      settled = true;
      if (open?.input === input) open = undefined;
      input.remove();
      resolve(v);
    };
    open = { input, done };
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") done(input.value);
      else if (ev.key === "Escape") done(null);
    });
    if (entry.filter) {
      const keep = entry.filter;
      input.addEventListener("input", () => {
        const kept = keep(input.value);
        if (kept !== input.value) input.value = kept;
      });
    }
    input.addEventListener("blur", () => done(null));
    input.focus();
    input.select();
  });
}

/** Closes the open text box, if any, as left without Enter (a screen going away). */
export function closeTextEntry(): void {
  open?.done(null);
}
