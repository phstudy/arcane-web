// Before an import: ask the browser to keep the content set (iOS Safari otherwise evicts site storage it has not seen
// used for a while) and check there is room for it.

export interface StorageLike {
  persist?(): Promise<boolean>;
  estimate(): Promise<{ quota?: number; usage?: number }>;
}

const MB = 1 << 20;

/** bytes an import of a zip of `zipBytes` needs: the files written out, plus room for the import's own bookkeeping */
export function importNeeds(zipBytes: number): number {
  return zipBytes + Math.ceil(zipBytes / 10) + 64 * MB;
}

/** Asks for persistent storage, then checks the room left; `problem` says why an import would not fit. */
export async function prepareStorage(zipBytes: number, storage: StorageLike): Promise<{ persisted: boolean; problem?: string }> {
  const persisted = storage.persist ? await storage.persist().catch(() => false) : false;
  const { quota, usage = 0 } = await storage.estimate();
  if (quota === undefined) return { persisted };
  const free = quota - usage;
  const needs = importNeeds(zipBytes);
  if (free >= needs) return { persisted };
  return {
    persisted,
    problem: `not enough storage: the import needs about ${Math.ceil(needs / MB)} MB, the browser offers ${Math.floor(free / MB)} MB more. Free some space on the device and try again.`,
  };
}
