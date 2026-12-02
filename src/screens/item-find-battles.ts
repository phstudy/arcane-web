// An item find row's campaign battle (in item find and in the gear view's find list): BATTLE opens the battle's node
// details unless the player's collection cannot field a squad the battle lets in (the alert with the negative sound);
// AUTO-WIN takes the tap even greyed out and refuses as BATTLE does, then with the auto-win feature's locked text, then
// below three stars with what auto-win needs; else the auto-win popup opens over the list (instant-battle-popup.ts),
// its REFRESH ATTEMPTS with the battle's attempt refresh popup over it. A battle out of attempts shows the club support
// button beside REFRESH ATTEMPTS (club-support.ts): its request asks the club, an answered one refreshes that battle's
// attempts for free; without a club it offers to join one.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { ClubSupportRequestType, type Player, type PlayerLevelUp } from "../gen/serverproto_pb";
import type { UiNode } from "../ui/tree";
import { AttemptRefreshPopup, buyAttemptRefresh } from "./attempt-refresh-popup";
import { SupportWidget } from "./club-support";
import { ConfirmDialog } from "./confirm-dialog";
import { battleRow, restrictionPasses, type Ident } from "./campaign-data";
import { autoWinTap, entryCost } from "./instant-battle";
import { campaignInstant, InstantBattlePopup } from "./instant-battle-popup";
import { findSupportButtons, type FindRow } from "./item-find";
import { findTargetScreen } from "./item-find-flow";
import type { ScreenFactory } from "./nav";
import { plainText } from "./squad-bindings";
import type { Scene } from "./view-canvas";

/** what the find list's battles need of their screen */
export interface FindBattleHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(i: number, x: number, y: number): UiNode[];
  notice(text: string): void;
  log(e: unknown): void;
  /** the alert with the negative sound */
  refuse(text: string): void;
  /** the alert with the default look and sound */
  refuseDefault(text: string): void;
  push(f: ScreenFactory): void;
  /** a cost in an energy the player is short of: its refresh popup opens and true comes back (header-energy.ts energyShort) */
  energyShort(cost: { itemId: number; count: number } | null): Promise<boolean>;
  /** the attempt refresh popup's VIP heart */
  vipStore(): void;
  levelUp(up: PlayerLevelUp, from: number): void;
  /** what the popups show changed (the end-to-end hooks) */
  changed(): void;
  /** a battle's attempts were refreshed (the club's free refresh): the rows again */
  reload(): void;
  /** the clubs (the join-a-club dialog's button) */
  openClubs(): void;
}

export class FindBattles {
  /** the auto-win popup and its refresh popup while open */
  private instant: InstantBattlePopup | null = null;
  private refresh: AttemptRefreshPopup | null = null;

  /** the rows' club support buttons shown now, with their battles */
  private supportRows: { root: UiNode; ident: Ident }[] = [];
  private supportLoaded = false;
  private readonly support: SupportWidget;
  /** the join-a-club dialog */
  private readonly confirm: ConfirmDialog;

  constructor(
    private readonly session: Session,
    private readonly host: FindBattleHost,
  ) {
    this.confirm = new ConfirmDialog(session.assets, session.loc, {
      get scene() {
        return host.scene;
      },
      invalidate: () => host.invalidate(),
      hitsIn: (i, x, y) => host.hitsIn(i, x, y),
    });
    this.support = new SupportWidget(session, ClubSupportRequestType.CLUB_SUPPORT_REQUEST_CAMPAIGN_ATTEMPT_LIMIT, () => this.supportRows.map((r) => r.root), {
      invalidate: () => host.invalidate(),
      refuse: (t) => host.refuseDefault(t),
      offerClubs: (t, b) => void this.confirm.ask({ text: t, button: b }, () => host.openClubs()).catch((e: unknown) => host.log(e)),
      claim: async (index) => {
        const row = this.supportRows[index];
        if (!row) return;
        if ((await buyAttemptRefresh(session, row.ident, true)) === "busy") throw new Error("a refresh is already out");
        host.reload();
      },
      log: (e) => host.log(e),
    });
  }

  /** binds the shown rows' club support buttons (the rows out of attempts show one) */
  bindSupport(content: UiNode, rows: readonly FindRow[]): void {
    this.supportRows = findSupportButtons(content, rows);
    if (!this.supportRows.length) return;
    const first = !this.supportLoaded;
    this.supportLoaded = true;
    void (first ? this.support.load() : this.support.bind()).catch((e: unknown) => this.host.log(e));
  }

  /** a tap on the list's club support buttons: true when it was on one */
  tapSupport(on: readonly UiNode[]): boolean {
    return this.support.tap(on);
  }

  /** the join-a-club dialog's text while it shows */
  dialogText(): string | null {
    return this.confirm.texts()?.text ?? null;
  }

  dispose(): void {
    this.support.stop();
  }

  /** the auto-win popup's texts (null: closed) */
  instantTexts() {
    return this.instant?.texts() ?? null;
  }

  /** a tap on the popups: true when one was open (it took the tap) */
  tap(x: number, y: number): boolean {
    if (this.confirm.tap(x, y)) return true;
    if (this.refresh?.tap(x, y)) return true;
    return this.instant?.tap(x, y) ?? false;
  }

  /** a row's BATTLE or AUTO-WIN */
  press(gd: Gamedata, row: FindRow, button: "battle" | "instant"): void {
    const b = row.campaign;
    if (!b) return;
    const restriction = Number(battleRow(gd, b.ident).battleRestriction ?? 0);
    void this.session.player().then((player) => {
      if (restriction && !restrictionPasses(gd, player, restriction)) return this.host.refuse(this.session.loc.t("NODE_DETAILS_FAILS_RESTRICTIONS"));
      // BATTLE: its entry energy short, the energy's refresh popup (the cost button checks it first)
      if (button === "battle")
        return void this.host
          .energyShort(entryCost(battleRow(gd, b.ident)))
          .then(async (short) => {
            if (!short) this.host.push(await findTargetScreen({ kind: "battle", ident: b.ident }));
          })
          .catch((e: unknown) => this.host.log(e));
      return this.auto(player, b.ident, b.stars);
    }, (e: unknown) => this.host.log(e));
  }

  private auto(player: Player, ident: Ident, stars: number): void {
    void this.session.gamedata("inventoryItem", "constants", "lockableFeatures", "campaign").then((gd) => {
      const did = autoWinTap(gd, player, stars);
      if (did.kind === "alert") return this.host.refuse(plainText(this.session.loc.t(did.key)));
      const cost = entryCost(battleRow(gd, ident));
      const icon = cost ? String(gd.byId("inventoryItem").get(cost.itemId)?.icon ?? "") : "";
      const host = this.host;
      this.refresh = new AttemptRefreshPopup(this.session, {
        get scene() {
          return host.scene;
        },
        invalidate: () => {
          this.host.invalidate();
          this.host.changed();
        },
        hitsIn: (i, x, y) => this.host.hitsIn(i, x, y),
        notice: (t) => this.host.notice(t),
        log: (e) => this.host.log(e),
        vipStore: () => this.host.vipStore(),
        refreshed: async () => this.instant?.bind(),
      }, ident);
      const refresh = this.refresh;
      this.instant = new InstantBattlePopup(
        this.session,
        {
          get scene() {
            return host.scene;
          },
          invalidate: () => this.host.invalidate(),
          hitsIn: (i, x, y) => this.host.hitsIn(i, x, y),
          notice: (t) => this.host.notice(t),
          log: (e) => this.host.log(e),
          levelUp: (up, from) => this.host.levelUp(up, from),
          changed: () => this.host.changed(),
        },
        campaignInstant(this.session, ident, cost, icon, () => void refresh.open().then(() => this.host.changed(), (e: unknown) => this.host.log(e))),
      );
      return this.instant.open();
    }).catch((e: unknown) => this.host.log(e));
  }
}
