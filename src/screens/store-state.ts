// The store as the session knows it: the last store the server sent, kept until the server says it is stale (its
// EXPIRE_RPC_CACHE push for "store") or a purchase answers with a fresh one. One per session, listening to the
// session's pushes from the first time a screen asks for it.
import { create, fromBinary } from "@bufbuild/protobuf";
import type { Session } from "../app";
import {
  DynamicMessageType,
  ExpireRpcCacheMessageSchema,
  StoreRequestSchema,
  StoreResponseSchema,
  type DynamicMessage,
  type StoreResponse,
} from "../gen/serverproto_pb";
import { read, type RequestScrim } from "../server-requests";

export class StoreState {
  private store: Promise<StoreResponse> | undefined;
  private readonly storeListeners = new Set<() => void>();

  constructor(private readonly session: Pick<Session, "conn">) {}

  /** The store: the one kept, else asked of the server under `scrim` (a failed ask is not kept). */
  get(scrim: RequestScrim): Promise<StoreResponse> {
    return (this.store ??= read(this.session, "store", create(StoreRequestSchema, {}), StoreResponseSchema, scrim).catch((e: unknown) => {
      this.store = undefined;
      throw e;
    }));
  }

  /** Keeps the store a purchase answered with (the player's limits after it). */
  replace(store: StoreResponse): void {
    this.store = Promise.resolve(store);
    for (const fn of [...this.storeListeners]) fn();
  }

  /** Calls `fn` when a purchase replaced the kept store, until the returned function is called. */
  onStore(fn: () => void): () => void {
    this.storeListeners.add(fn);
    return () => this.storeListeners.delete(fn);
  }

  /** The kept store is stale (the store restocks its shelves): the next `get` asks the server. */
  expire(): void {
    this.store = undefined;
  }

  /** a server push: the kept store is stale */
  push(m: DynamicMessage): void {
    if (m.type === DynamicMessageType.EXPIRE_RPC_CACHE_MESSAGE && fromBinary(ExpireRpcCacheMessageSchema, m.payload).rpcName === "store") {
      this.store = undefined;
    }
  }
}

const states = new WeakMap<Pick<Session, "conn">, StoreState>();

/** The session's store state, made (and listening to its pushes) the first time it is asked for. */
export function storeState(session: Pick<Session, "conn">): StoreState {
  let s = states.get(session);
  if (!s) {
    const made = new StoreState(session);
    if (typeof session.conn.onPush === "function") session.conn.onPush((m) => made.push(m)); // (stand-in connections in tests may have none)
    states.set(session, (s = made));
  }
  return s;
}
