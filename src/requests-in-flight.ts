// Requests that change the player on the server and must go out once (an upgrade spends currency): kept by the
// session, not by the screen that sent one, so a screen opened again while a request is out sees it out (its buttons
// wait) and hears when it ends (it redraws from the changed player).
export class RequestsInFlight {
  private readonly out = new Set<string>();
  private readonly watchers = new Map<string, Set<(out: boolean) => void>>();

  /** a request under `key` is out */
  has(key: string): boolean {
    return this.out.has(key);
  }

  /** Marks a request under `key` out; false (and nothing changes) when one already is. */
  begin(key: string): boolean {
    if (this.out.has(key)) return false;
    this.out.add(key);
    this.tell(key, true);
    return true;
  }

  end(key: string): void {
    if (!this.out.delete(key)) return;
    this.tell(key, false);
  }

  /** Calls `fn(out)` when a request under `key` starts or ends, until the returned function is called. */
  watch(key: string, fn: (out: boolean) => void): () => void {
    let set = this.watchers.get(key);
    if (!set) this.watchers.set(key, (set = new Set()));
    set.add(fn);
    return () => {
      set.delete(fn);
      if (set.size === 0 && this.watchers.get(key) === set) this.watchers.delete(key);
    };
  }

  private tell(key: string, out: boolean): void {
    for (const fn of [...(this.watchers.get(key) ?? [])]) fn(out);
  }
}
