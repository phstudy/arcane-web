// The dedicated worker ContentStore.importZip starts (OPFS sync access handles exist only in workers).
import { runImport } from "./importer";
import type { ImportMessage, ImportRequest } from "./store";

const post = (msg: ImportMessage) => (self as unknown as { postMessage(m: ImportMessage): void }).postMessage(msg);

self.onmessage = (ev: MessageEvent<ImportRequest>) => runImport(ev.data, post);
