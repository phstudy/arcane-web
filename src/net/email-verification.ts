// The game server's email verification service (Settings > EMAIL): a PIN is requested for an address, the PIN typed is
// verified, and the account's state is read. The service is HTTP on the game server's origin, on the paths the phone
// client uses; its answers become the client's email connect states as the phone client reads them:
//
// - request: 2xx → REQUESTED; anything else (a bad address, too many requests, the mail not sent) → INVALID;
// - verify: 2xx with state VERIFIED (or AWARDED) → VERIFIED, another known state → that state, else INVALID;
//   HTTP 401 → INCORRECT_PIN, 410 → EXPIRED_PIN, anything else → INVALID;
// - status: a list of verifications, any of them VERIFIED (or AWARDED) → VERIFIED, else (an error too) INVALID.
import { EmailConnectState } from "../gen/serverproto_pb";

/** the app segment of the service's paths (the server does not check it) */
const APP = "web";
const BASE = "/gevs/v1/verifications";

const verifiedState = (s: unknown): boolean => s === "VERIFIED" || s === "AWARDED";

/** a state's name in an answer (REQUESTED, INCORRECT_PIN, …) as the client's state, else INVALID */
export function stateNamed(name: unknown): EmailConnectState {
  if (verifiedState(name)) return EmailConnectState.EMAIL_CONNECT_VERIFIED;
  const known = typeof name === "string" ? (EmailConnectState as unknown as Record<string, number | undefined>)[`EMAIL_CONNECT_${name}`] : undefined;
  return known ?? EmailConnectState.EMAIL_CONNECT_INVALID;
}

/** what a PIN request's answer means: REQUESTED on success, else INVALID */
export const requestAnswer = (status: number): EmailConnectState => (status >= 200 && status < 300 ? EmailConnectState.EMAIL_CONNECT_REQUESTED : EmailConnectState.EMAIL_CONNECT_INVALID);

/** what a PIN verification's answer means (its HTTP status, and its JSON body on success) */
export function verifyAnswer(status: number, body: unknown): EmailConnectState {
  if (status >= 200 && status < 300) return stateNamed(body && typeof body === "object" ? (body as { state?: unknown }).state : undefined);
  if (status === 410) return EmailConnectState.EMAIL_CONNECT_EXPIRED_PIN;
  if (status === 401) return EmailConnectState.EMAIL_CONNECT_INCORRECT_PIN;
  return EmailConnectState.EMAIL_CONNECT_INVALID;
}

/** what a status answer means: VERIFIED when any verification in the list is, else INVALID */
export function statusAnswer(status: number, body: unknown): EmailConnectState {
  const ok = status >= 200 && status < 300 && Array.isArray(body) && body.some((v) => v && typeof v === "object" && verifiedState((v as { state?: unknown }).state));
  return ok ? EmailConnectState.EMAIL_CONNECT_VERIFIED : EmailConnectState.EMAIL_CONNECT_INVALID;
}

/** The service for one player (`player`: the logged-in Player.id) on the game server at `base`. */
export class EmailVerification {
  constructor(
    private readonly base: string,
    private readonly player: string,
    private readonly fetchFn: typeof fetch = (...a) => globalThis.fetch(...a),
  ) {}

  private url(kind: "request" | "verify" | "status", address?: string): string {
    const path = `${this.base}${BASE}/${kind}/${encodeURIComponent(APP)}/${encodeURIComponent(this.player)}`;
    return address === undefined ? path : `${path}/email?address=${encodeURIComponent(address)}`;
  }

  /** an answer's HTTP status and JSON body (null when it has none); a request that fails answers status 0 */
  private async send(url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
    try {
      const r = await this.fetchFn(url, { cache: "no-store", ...init });
      const body: unknown = r.ok ? await r.json().catch(() => null) : null;
      return { status: r.status, body };
    } catch {
      return { status: 0, body: null };
    }
  }

  /** Asks for a PIN for `address` (the service sends it): REQUESTED, or INVALID. */
  async requestPin(address: string): Promise<EmailConnectState> {
    return requestAnswer((await this.send(this.url("request", address), { method: "POST" })).status);
  }

  /** Verifies the PIN typed for `address`: VERIFIED, INCORRECT_PIN, EXPIRED_PIN or INVALID. */
  async verifyPin(pin: string, address: string): Promise<EmailConnectState> {
    const r = await this.send(this.url("verify", address), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verificationPin: pin }) });
    return verifyAnswer(r.status, r.body);
  }

  /** The account's state: VERIFIED once an address was verified, else INVALID. */
  async state(): Promise<EmailConnectState> {
    const r = await this.send(this.url("status"), { method: "GET" });
    return statusAnswer(r.status, r.body);
  }
}
