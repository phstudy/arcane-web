// The forms a battle's visuals turn units into (a hero's second form, a curse's frog): the unit prefabs their
// polymorph actions name (content/plain.ts sequenceForms), and the loading of every effect those forms cast, which
// their own bundles hold.
import { sequenceForms } from "../content/plain";
import type { VisualSequence } from "../content/visuals";

/**
 * The sequences of the effect assets `assets` ("<bundle>/<prefab>"), fetched by `fetch`, and of every effect asset of
 * the bundles of the unit prefabs they turn units into, round by round (a unit in another form casts that form's
 * effects, which may turn units into further forms): with those forms, each once. `bundles`: those whose effects are
 * among `assets` already.
 */
export async function gatherVisuals(
  assets: Iterable<string>,
  bundleAssets: (bundle: string) => readonly string[],
  fetch: (assets: string[]) => Promise<Record<string, VisualSequence | null>>,
  bundles: Set<string> = new Set(),
): Promise<{ sequences: Record<string, VisualSequence | null>; forms: string[] }> {
  const sequences: Record<string, VisualSequence | null> = {};
  const forms: string[] = [];
  let wanted = [...new Set(assets)];
  while (wanted.length) {
    Object.assign(sequences, await fetch(wanted));
    const next = new Set<string>();
    for (const asset of wanted) {
      const seq = sequences[asset];
      for (const form of seq ? sequenceForms(seq) : []) {
        if (forms.includes(form)) continue;
        forms.push(form);
        const bundle = form.slice(0, form.indexOf("/"));
        if (bundles.has(bundle)) continue;
        bundles.add(bundle);
        for (const a of bundleAssets(bundle)) if (!(a in sequences)) next.add(a);
      }
    }
    wanted = [...next];
  }
  return { sequences, forms };
}
