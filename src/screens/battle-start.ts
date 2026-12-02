// Starting a battle from a squad select: the start RPC goes out once however often BATTLE is tapped; what the server
// changed (the cost in the response's inventory delta, the squad it saved from the request) is applied to the session's
// player, and the started battle is handed on once. A start that fails (too little energy, the battle server down) can
// be tried again; one that lands after its screen is gone (cancel) opens nothing.
import type { BattleTicket } from "../net/connection";
import { squadSaveOf, type PlayerChange, type SquadRequest } from "../player-change";
import { sendOnce, type RequestOwner, type RequestScrim, type Sender } from "../server-requests";
import type { BattleStart, BattleStartResponse } from "./nav";

/** the request key of a battle start */
export const BATTLE_START = "battle start";

/** `Req`: the mode's start request (pve_battle_start's, event_battle_start's, …) */
export class BattleStarter<Req extends SquadRequest = SquadRequest> {
  private state: "idle" | "starting" | "started" = "idle";
  private cancelled = false;

  constructor(
    /** the session: the start goes out once through sendOnce (one battle start at a time, whichever screen sends it) */
    private readonly owner: RequestOwner,
    private readonly send: (req: Req, send: Sender) => Promise<{ response: BattleStartResponse; ticket: BattleTicket }>,
    private readonly apply: (change: PlayerChange) => Promise<void>,
    private readonly started: (start: BattleStart) => void,
  ) {}

  /** a start is under way or done: BATTLE does nothing */
  get busy(): boolean {
    return this.state !== "idle";
  }

  /** The screen is gone: a start still under way opens no battle when it lands. */
  cancel(): void {
    this.cancelled = true;
  }

  /**
   * "busy" when a start is under way or done (nothing sent); "cancelled" when it landed after cancel(); rejects when it
   * fails. `scrim`: the one the start shows while it is out.
   */
  async start(req: Req, scrim: RequestScrim): Promise<"started" | "busy" | "cancelled"> {
    if (this.state !== "idle") return "busy";
    this.state = "starting";
    let got: { response: BattleStartResponse; ticket: BattleTicket } | "busy";
    try {
      got = await sendOnce(this.owner, BATTLE_START, scrim, (send) => this.send(req, send));
    } catch (e) {
      this.state = "idle";
      throw e;
    }
    if (got === "busy") {
      this.state = "idle";
      return "busy";
    }
    this.state = "started";
    // the server took the cost and saved the squad whether or not the screen is still there
    await this.apply({ ...(got.response.inventoryDelta ? { delta: got.response.inventoryDelta } : {}), ...(req.squadSave ? { squadSave: squadSaveOf(req)! } : {}) });
    if (this.cancelled) return "cancelled";
    this.started({ response: got.response, ticket: got.ticket });
    return "started";
  }
}
