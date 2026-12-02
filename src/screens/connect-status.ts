// The connect screen's content status lines, shared with the tests that read them (tests/support/content.ts).

export const CONTENT_STATUS = {
  /** while the screen looks for an imported set */
  checking: "Checking…",
  /** a set the client can play is imported for this origin */
  imported: "Imported.",
  /** the set the page's own server imported, read from it (store.ts linkServed: the desktop program) */
  served: "Read from this server (its imported content set).",
  /** no set imported for this origin (the browser keeps one per origin: scheme, host and port) */
  none: "None yet: import the content set first.",
  /** an import that did not take: the problems follow */
  notImported: "Not imported: ",
} as const;
