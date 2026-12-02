// The upgrade requests of the unit screens (level up, promote / unlock, gear, crafting, abilities, skins, sorcerer
// stones, gems converted to a currency the unit's upgrade is short of): one at a time per unit, however often a button
// is tapped and however often the screen is left and opened again (the request out is the session's, RequestsInFlight:
// its buttons do nothing while one is out, until the screen that sent it has redrawn what it changed); what the server
// changed comes back as the response's inventory delta and goes to the session's player (Session.applyPlayer), then
// the screen redraws. Every other open screen of the unit hears when the request ends and redraws from the changed
// player too. A failed request changes nothing: the screen shows why, and the button works again.
import { clone, create, type DescMessage, type Message } from "@bufbuild/protobuf";
import {
  AbilityUpgradeRequestSchema,
  AbilityUpgradeResponseSchema,
  BuyAndEquipAllGearRequestSchema,
  BuyAndEquipAllGearResponseSchema,
  BuyAndEquipGearRequestSchema,
  BuyAndEquipGearResponseSchema,
  ConvertGemsToCurrencyRequestSchema,
  ConvertGemsToCurrencyResponseSchema,
  CraftInventoryItemRequestSchema,
  CraftInventoryItemResponseSchema,
  EquipAllGearRequestSchema,
  EquipAllGearResponseSchema,
  EquipGearRequestSchema,
  EquipGearResponseSchema,
  EquipSorcererStoneRequestSchema,
  EquipSorcererStoneResponseSchema,
  EquipUnitSkinRequestSchema,
  EquipUnitSkinResponseSchema,
  GearTierUpRequestSchema,
  GearTierUpResponseSchema,
  PromoteUnitRequestSchema,
  SpellUpgradeRequestSchema,
  SpellUpgradeResponseSchema,
  PromoteUnitResponseSchema,
  SwapSorcererStoneRequestSchema,
  SwapSorcererStoneResponseSchema,
  UnequipSorcererStoneRequestSchema,
  UnequipSorcererStoneResponseSchema,
  TrainUnitRequestSchema,
  TrainUnitResponseSchema,
  InventoryDeltaSchema,
  UnitSchema,
  type InventoryDelta,
  type Player,
  type Unit,
} from "../gen/serverproto_pb";
import type { PlayerChange } from "../player-change";
import { LIGHT_SCRIM, sendOnce, type RequestOwner } from "../server-requests";

/** A request that went through: the unit as the server sent it back (none when the response carried no unit). */
export interface Upgraded {
  unit: Unit | undefined;
}

export type Outcome = Upgraded | "busy";

export interface UnitRequestsHooks {
  /** called when a request for the unit starts and when it ends (the screen redraws its buttons) */
  changed: () => void;
  /** redraws the screen from the changed player; the screen's own request counts as out until it is done */
  redraw: () => Promise<void>;
  /** a redraw after another screen's request failed (the screen shows why) */
  failed: (e: unknown) => void;
}

export class UnitRequests {
  private readonly key: string;
  private readonly hooks: UnitRequestsHooks;
  /** this screen sent the request out (it redraws before the request counts as done) */
  private sending = false;
  private readonly unwatch: () => void;

  constructor(
    /** the session (its player: a skin's empty response stands for the unit as the player holds it, wearing it) */
    private readonly owner: RequestOwner & { applyPlayer(change: PlayerChange): Promise<void>; player(): Promise<Player> },
    private readonly id: bigint,
    hooks: Partial<UnitRequestsHooks> = {},
    /** whose upgrades these are: a unit's (`id` its definition) or a spell's (`id` the spell's definition) */
    kind: "unit" | "spell" = "unit",
  ) {
    this.key = `${kind} ${id}`;
    this.hooks = { changed: () => {}, redraw: async () => {}, failed: () => {}, ...hooks };
    this.unwatch = owner.requests.watch(this.key, (out) => {
      if (!out && !this.sending) this.hooks.redraw().catch((e: unknown) => this.hooks.failed(e));
      this.hooks.changed();
    });
  }

  /** a request for the unit is out (from this screen or one that left): the upgrade buttons do nothing */
  get busy(): boolean {
    return this.owner.requests.has(this.key);
  }

  /** the screen left: it hears no more of requests ending */
  dispose(): void {
    this.unwatch();
  }

  /** Levels the unit up to `level` (a target level, not a step). */
  train(level: number): Promise<Outcome> {
    return this.send("train_unit", create(TrainUnitRequestSchema, { unitId: this.id, level: BigInt(level) }), TrainUnitResponseSchema);
  }

  /** One star up, or unlocks a unit the player does not own yet. */
  promote(): Promise<Outcome> {
    return this.send("promote_unit", create(PromoteUnitRequestSchema, { unitId: this.id }), PromoteUnitResponseSchema);
  }

  equip(slot: number): Promise<Outcome> {
    return this.send("equip_gear", create(EquipGearRequestSchema, { unitId: this.id, slot: BigInt(slot) }), EquipGearResponseSchema);
  }

  equipAll(): Promise<Outcome> {
    return this.send("equip_all_gear", create(EquipAllGearRequestSchema, { unitId: this.id }), EquipAllGearResponseSchema);
  }

  tierUp(): Promise<Outcome> {
    return this.send("gear_tier_up", create(GearTierUpRequestSchema, { unitId: this.id }), GearTierUpResponseSchema);
  }

  buyAndEquip(slot: number): Promise<Outcome> {
    return this.send("buy_and_equip_gear", create(BuyAndEquipGearRequestSchema, { unitId: this.id, slot: BigInt(slot) }), BuyAndEquipGearResponseSchema);
  }

  buyAndEquipAll(): Promise<Outcome> {
    return this.send("buy_and_equip_all_gear", create(BuyAndEquipAllGearRequestSchema, { unitId: this.id }), BuyAndEquipAllGearResponseSchema);
  }

  /** One of an item crafted from its recipe (the unit's gear view sends it). */
  craft(itemId: number): Promise<Outcome> {
    return this.send("craft_item", create(CraftInventoryItemRequestSchema, { itemId: BigInt(itemId) }), CraftInventoryItemResponseSchema);
  }

  /** Gems for a currency the unit's upgrade costs: `cost` is the whole cost (the server makes up what is missing). */
  convertGems(item: number, cost: number): Promise<Outcome> {
    return this.send("convert_gems_to_currency", create(ConvertGemsToCurrencyRequestSchema, { currencyItemId: BigInt(item), currencyCost: cost }), ConvertGemsToCurrencyResponseSchema);
  }

  /**
   * Wears a skin (0: the unit's own look). The response carries nothing: once it went through, the unit wears the skin
   * (the original sets it itself).
   */
  equipSkin(skinItemId: number): Promise<Outcome> {
    return this.send("equip_unit_skin", create(EquipUnitSkinRequestSchema, { unitId: this.id, unitSkinItemId: BigInt(skinItemId) }), EquipUnitSkinResponseSchema, async () => {
      const unit = (await this.owner.player()).unitInventory.find((u) => u.definitionId === this.id);
      if (!unit) return undefined;
      const worn = clone(UnitSchema, unit);
      worn.skinItemId = BigInt(skinItemId);
      return create(InventoryDeltaSchema, { units: [worn] });
    });
  }

  /** Puts a sorcerer stone the player owns on the unit (it wears none). */
  equipStone(stoneId: number): Promise<Outcome> {
    return this.send("equip_sorcerer_stone", create(EquipSorcererStoneRequestSchema, { unitId: this.id, sorcererStoneId: BigInt(stoneId) }), EquipSorcererStoneResponseSchema);
  }

  /** Takes the unit's sorcerer stone off (back to the player, for the stone's unequip cost). */
  unequipStone(): Promise<Outcome> {
    return this.send("unequip_sorcerer_stone", create(UnequipSorcererStoneRequestSchema, { unitId: this.id }), UnequipSorcererStoneResponseSchema);
  }

  /** Takes the unit's sorcerer stone off and puts another on (the unequip cost of the one taken off). */
  swapStone(stoneId: number): Promise<Outcome> {
    return this.send("swap_sorcerer_stone", create(SwapSorcererStoneRequestSchema, { unitId: this.id, newSorcererStoneId: BigInt(stoneId) }), SwapSorcererStoneResponseSchema);
  }

  /** The ability's next level (`ability`: the id the unit keeps its levels under). */
  upgradeAbility(ability: number): Promise<Outcome> {
    return this.send("ability_upgrade", create(AbilityUpgradeRequestSchema, { unitId: this.id, ability: BigInt(ability) }), AbilityUpgradeResponseSchema);
  }

  /** Levels the spell up, or unlocks a spell the player does not own yet (a spell's requests only). */
  upgradeSpell(): Promise<Outcome> {
    return this.send("spell_upgrade", create(SpellUpgradeRequestSchema, { spellId: this.id }), SpellUpgradeResponseSchema);
  }

  /** `change`: the delta a response without one stands for (built once the request went through) */
  private async send<S extends DescMessage>(rpc: string, req: Message, schema: S, change?: () => Promise<InventoryDelta | undefined>): Promise<Outcome> {
    if (this.busy) return "busy";
    this.sending = true;
    try {
      return await sendOnce(this.owner, this.key, LIGHT_SCRIM, async (send) => {
        const res = (await send.call(rpc, req, schema)) as { inventoryDelta?: InventoryDelta; delta?: InventoryDelta };
        const delta = res.inventoryDelta ?? res.delta ?? (await change?.());
        if (delta) await this.owner.applyPlayer({ delta });
        await this.hooks.redraw();
        return { unit: delta?.units.find((u) => u.definitionId === this.id) };
      });
    } finally {
      this.sending = false;
    }
  }
}
