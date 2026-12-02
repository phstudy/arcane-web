// Session stand-ins for tests: their `conn` is bound as the connection their requests go out on (bindConnection), as a
// real Session binds its own.
import { bindConnection, type Sender } from "../../src/server-requests";

/** `s`, with `s.conn` bound as its connection (read / sendOnce send through it) */
export function fakeSession<T extends { conn: object }>(s: T): T {
  bindConnection(s as never, s.conn as Sender);
  return s;
}

/** the stand-in's connection as a sender (what sendOnce hands its work) */
export const senderOf = (s: { conn: object }): Sender => s.conn as Sender;
