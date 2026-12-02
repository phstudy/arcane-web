// The cards a pack opening deals, as the original makes them from the granted items: one card per granted item (the
// summary lists the same items, in the server's order); an item a conversion produced (a character's shards turned
// into Token Shop tokens because its unit has every star) is dealt as what was converted, the conversion whose result
// equals the item (id and count) taking it, each conversion used once; then the cards are shuffled, so the deal order
// is random and differs from the summary's.

/** an item and how many */
export interface ItemCount {
  itemId: bigint;
  count: bigint;
}

/** a conversion the grant made: `from` became `to` */
export interface Conversion {
  from: ItemCount;
  to: ItemCount;
}

/** a dealt card: the item it shows, and whether it shows what a conversion turned into the granted item */
export interface DealtCard extends ItemCount {
  converted: boolean;
}

/**
 * The cards for `granted` (in deal order): each item, or the `from` of the first unused conversion whose `to` equals it,
 * shuffled with `random` (a uniform draw in [0, 1)).
 */
export function packCards(granted: readonly ItemCount[], conversions: readonly Conversion[], random: () => number): DealtCard[] {
  const left = [...conversions];
  const cards = granted.map((g): DealtCard => {
    const at = left.findIndex((c) => c.to.itemId === g.itemId && c.to.count === g.count);
    if (at < 0) return { itemId: g.itemId, count: g.count, converted: false };
    const [c] = left.splice(at, 1);
    return { itemId: c!.from.itemId, count: c!.from.count, converted: true };
  });
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}
