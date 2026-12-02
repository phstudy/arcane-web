// Baking a raw content set in the background: a few workers (bake.worker.ts) bake every bundle's calls ahead
// (plan.ts) into the set's baked results while the player plays, so screens not visited yet open as fast as with a
// web pack. One tab at a time bakes (a Web Lock); a bundle baked is marked, so baking resumes where it stopped. A set
// imported from a web pack has nothing to bake.

/** worker → main: a bundle (or "" for the gamedata) baked, or failed */
export type BakeDone = { done: string; error?: string };

export interface BackgroundBake {
  stop(): void;
}

export interface BakeSource {
  /** the bundles still to bake ("" first for the gamedata), or null when the set needs no baking (a web pack) */
  todo(): Promise<string[] | null>;
  /** a worker baking into the set */
  worker(): Worker;
}

/** Starts baking what is left of the set unless another tab is; `workers`: how many at once. */
export function bakeInBackground(source: BakeSource, workers: number, lockName: string): BackgroundBake {
  let stopped = false;
  let running: Worker[] = [];
  let release: () => void = () => {};
  void navigator.locks
    .request(lockName, { ifAvailable: true }, async (lock) => {
      if (!lock || stopped) return;
      const queue = await source.todo();
      if (!queue?.length || stopped) return;
      await new Promise<void>((resolve) => {
        release = resolve;
        let live = 0;
        running = Array.from({ length: Math.min(workers, queue.length) }, () => {
          const w = source.worker();
          live++;
          const next = () => {
            const job = queue.shift();
            if (job === undefined || stopped) {
              w.terminate();
              if (--live === 0) resolve();
            } else w.postMessage(job);
          };
          w.onmessage = (ev: MessageEvent<BakeDone>) => {
            if (ev.data.error) console.warn(`baking ${ev.data.done || "the gamedata"}: ${ev.data.error}`);
            next();
          };
          w.onerror = () => {
            w.terminate();
            if (--live === 0) resolve();
          };
          next();
          return w;
        });
      });
    })
    .catch((e: unknown) => console.warn("background baking:", e));
  return {
    stop() {
      stopped = true;
      for (const w of running) w.terminate();
      running = [];
      release();
    },
  };
}
