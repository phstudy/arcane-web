// The request/response protocol between the main thread and the asset worker.

export interface Request {
  id: number;
  method: string;
  args: unknown[];
}
export type Response = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };

/** A handler's result together with the buffers to transfer (not copy) to the caller. */
export class Transfer<T = unknown> {
  constructor(
    readonly value: T,
    readonly transfer: Transferable[],
  ) {}
}

export type Handler = (...args: never[]) => unknown;
export type Handlers = Record<string, Handler>;

export interface Port {
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

/** Told how long each request took in the worker (the performance profile). */
export type Observe = (req: Request, ms: number) => void;

/** Answers requests with the named handlers; a thrown error comes back as a rejection. */
export function serve(handlers: Handlers, reply: Port, observe?: { now(): number; done: Observe }) {
  return async (req: Request): Promise<void> => {
    try {
      const handler = handlers[req.method] as ((...args: unknown[]) => unknown) | undefined;
      if (!handler) throw new Error(`unknown asset method ${req.method}`);
      const started = observe?.now();
      const out = await handler(...req.args);
      if (observe && started !== undefined) observe.done(req, observe.now() - started);
      if (out instanceof Transfer) reply.postMessage({ id: req.id, ok: true, result: out.value } satisfies Response, out.transfer);
      else reply.postMessage({ id: req.id, ok: true, result: out } satisfies Response);
    } catch (e) {
      reply.postMessage({ id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies Response);
    }
  };
}
