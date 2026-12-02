// Battle choices (ui_view_battlechoiceview): the battle offers the player a contract. The popup shows the offer's
// description, what accepting and declining mean (all Loc keys) and the offer's image; ACCEPT or DECLINE answers the
// battle with the choice's id. On auto battle no popup shows: the offer is accepted at once.
import type { Loc } from "../content/loc";
import { setText, type ImageRef, type UiNode, type UiTree } from "../ui/tree";

export const CHOICE_VIEW = "ui_view_battlechoiceview";

const O = "Overlay Canvas";
export const CHOICE = {
  description: `${O}/Label`,
  accept: `${O}/Accept Description`,
  decline: `${O}/Decline Description`,
  image: `${O}/RawImage`,
  acceptButton: `${O}/StandardButton`,
  declineButton: `${O}/NegativeButton`,
} as const;

export interface ChoiceOffer {
  id: bigint;
  description: string;
  image: string;
  accept: string;
  decline: string;
}

/** the answer to an offer as the battle server takes it (a player message) */
export const choiceDecided = (id: bigint, accepted: boolean) => ({ battleChoiceDecided: { id, accepted } });

export class ChoicePopup {
  /** the offer shown, null while closed */
  offer: ChoiceOffer | null = null;
  private readonly n: Record<keyof typeof CHOICE, UiNode>;

  constructor(
    readonly tree: UiTree,
    private readonly loc: Pick<Loc, "t">,
  ) {
    const r = tree.root;
    this.n = {
      description: r.find(CHOICE.description),
      accept: r.find(CHOICE.accept),
      decline: r.find(CHOICE.decline),
      image: r.find(CHOICE.image),
      acceptButton: r.find(CHOICE.acceptButton),
      declineButton: r.find(CHOICE.declineButton),
    };
  }

  /** Shows an offer; `image` is its picture located (undefined: none drawn). */
  show(offer: ChoiceOffer, image: ImageRef | undefined): void {
    this.offer = offer;
    setText(this.n.description, this.loc.t(offer.description));
    setText(this.n.accept, this.loc.t(offer.accept));
    setText(this.n.decline, this.loc.t(offer.decline));
    const raw = this.n.image.component("RawImage");
    this.n.image.active = !!image;
    if (raw && image) raw.texture = { bundle: image.bundle, pathId: image.pathId };
  }

  /** a tap on the view's nodes `on`: the answer (and the popup closes), or null when it hit neither button */
  tap(on: readonly UiNode[]): { id: bigint; accepted: boolean } | null {
    if (!this.offer) return null;
    const accepted = on.includes(this.n.acceptButton) ? true : on.includes(this.n.declineButton) ? false : null;
    if (accepted === null) return null;
    const id = this.offer.id;
    this.offer = null;
    return { id, accepted };
  }
}
