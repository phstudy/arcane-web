// The import worker with a swap that fails part-way (old set removed, new one not moved in), as a closed tab or a
// storage error would leave it.
import { remove } from "../../src/content/layout";
import { runImport } from "../../src/content/importer";
import type { ImportMessage, ImportRequest } from "../../src/content/store";

const post = (msg: ImportMessage) => (self as unknown as { postMessage(m: ImportMessage): void }).postMessage(msg);

self.onmessage = (ev: MessageEvent<ImportRequest>) =>
  runImport(ev.data, post, {
    async swap(root, release) {
      await remove(root, release);
      throw new Error("injected swap failure");
    },
  });
