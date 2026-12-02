// The server's admin API for the end-to-end specs: they raise an account's level, give it items, import a player. It
// is open on a loopback-bound server and takes ARCANE_E2E_ADMIN_PASSWORD otherwise. Every spec goes through this one
// helper.

export interface Admin {
  get(path: string): Promise<unknown>;
  post(path: string, body: object): Promise<unknown>;
  upload(path: string, file: Uint8Array, fields: Record<string, string>): Promise<unknown>;
  /** raises the account's level (characters are kept at most at the player's level) */
  level(playerId: string, level: number): Promise<void>;
  /**
   * merges a PlayerResponse over an offline account, its values winning (the import counts it as taken now: a
   * PlayerResponse is otherwise dated by its day end, older than the stored account, whose values would win): the
   * HTTP status (a still-online account is refused: try again)
   */
  merge(playerId: string, bin: Uint8Array): Promise<number>;
}

/** `path` is below /admin/api/ (e.g. `players/<id>/level`); `name` says which spec logged in. */
export async function admin(origin: string, name = "e2e"): Promise<Admin> {
  const password = process.env.ARCANE_E2E_ADMIN_PASSWORD;
  const session = password
    ? await fetch(`${origin}/admin/api/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ password, name }) })
    : await fetch(`${origin}/admin/api/session`, { headers: { Origin: origin } });
  if (!session.ok) throw new Error(`admin session: ${session.status} ${await session.text()}`);
  const cookie = (session.headers.get("set-cookie") ?? "").split(";")[0]!;
  const { csrf } = (await session.json()) as { csrf: string };
  const raw = (path: string, init: RequestInit = {}) => fetch(`${origin}/admin/api/${path}`, { ...init, headers: { ...init.headers, Cookie: cookie, "X-CSRF-Token": csrf, Origin: origin } });
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await raw(path, init);
    if (!r.ok) throw new Error(`admin ${path}: ${r.status} ${await r.text()}`);
    return r.json() as Promise<unknown>;
  };
  const upload = (path: string, file: Uint8Array, fields: Record<string, string>) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(file)]), "player.bin");
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return call(path, { method: "POST", body: form });
  };
  return {
    get: (path) => call(path),
    post: (path, body) => call(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    upload,
    level: async (playerId, level) => void (await call(`players/${playerId}/level`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ level }) })),
    merge: async (playerId, bin) => {
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(bin)]), "player.bin");
      form.set("player_id", playerId);
      form.set("replace", "1");
      form.set("newest", "1");
      return (await raw("import", { method: "POST", body: form })).status;
    },
  };
}
