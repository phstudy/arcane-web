// The import worker on an OPFS whose sync access handles answer truncate / flush / close with a Promise, as older iOS
// Safari does (write stays synchronous there). Here the operation runs only once the Promise is awaited, so an
// operation the importer does not await never happens; after the import the worker reports the handles left open.
import { runImport } from "../../src/content/importer";
import type { ImportMessage, ImportRequest } from "../../src/content/store";

interface Handle {
  write(b: Uint8Array, o: { at: number }): number;
  truncate(n: number): void;
  flush(): void;
  close(): void;
}
const proto = FileSystemFileHandle.prototype as unknown as { createSyncAccessHandle(): Promise<Handle> };
const create = proto.createSyncAccessHandle;
let open = 0;
/** a thenable that runs `op` when awaited */
const onAwait = (op: () => void): PromiseLike<void> => ({
  then: (ok, fail) => Promise.resolve().then(op).then(ok, fail),
});
proto.createSyncAccessHandle = async function (this: FileSystemFileHandle) {
  const real = await create.call(this);
  open++;
  return {
    write: (b: Uint8Array, o: { at: number }) => real.write(b, o),
    truncate: (n: number) => onAwait(() => real.truncate(n)),
    flush: () => onAwait(() => real.flush()),
    close: () => onAwait(() => (real.close(), open--)),
  } as unknown as Handle;
};

const post = (msg: ImportMessage | { type: "handles"; open: number }) => (self as unknown as { postMessage(m: unknown): void }).postMessage(msg);
self.onmessage = async (ev: MessageEvent<ImportRequest>) => {
  await runImport(ev.data, post);
  post({ type: "handles", open });
};
