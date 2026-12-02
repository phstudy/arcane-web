// Whether the player muted the battle emotes: kept in the browser per account (a player muting them on one account
// does not mute another's). A storage that throws (private mode, blocked site data) keeps nothing: not muted.

const key = (account: bigint | string) => `arcane.emotes-muted.${String(account)}`;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readEmotesMuted(account: bigint | string, store: Storage | undefined = storage()): boolean {
  try {
    return store?.getItem(key(account)) === "1";
  } catch {
    return false;
  }
}

export function writeEmotesMuted(account: bigint | string, muted: boolean, store: Storage | undefined = storage()): void {
  try {
    if (muted) store?.setItem(key(account), "1");
    else store?.removeItem(key(account));
  } catch {
    // not kept
  }
}
