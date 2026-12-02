// Local first: each device keeps the last data it saw, so Trail opens instantly and stays readable
// offline. It's a cache, not a second source of truth: the server's answer always replaces it.
//
// Everything lives in IndexedDB (browsers and the desktop app alike), under the signed-in person's
// id, so two people on one browser never see each other's data.
const DB_NAME = "trail";
const STORE = "kv";
let opened: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opened;
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = op(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Storage can be unavailable (private windows, blocked site data): then Trail just works online.
const get = <T>(key: string) => run<T | undefined>("readonly", (s) => s.get(key) as IDBRequest<T | undefined>).catch(() => undefined);
const put = (key: string, value: unknown) =>
  run("readwrite", (s) => s.put(value, key)).then(
    () => undefined,
    () => undefined,
  );

/** Who was signed in last on this device; everything else is kept under their id. */
const ME = "me";

export const local = {
  /** The last signed-in person (their /me), so the app can show their data before the server answers. */
  lastMe: <T>() => get<T & { id: string }>(ME),
  setMe: (me: { id: string }) => put(ME, me),
  /** Someone signed in: don't show anyone's data until the server says who they are. What's kept stays under each person's id. */
  forgetMe: () => put(ME, undefined),

  read: <T>(meId: string, key: string) => get<T>(`${meId}:${key}`),
  write: (meId: string, key: string, value: unknown) => put(`${meId}:${key}`, value),

  /** Signing out forgets everything this device kept. */
  clear: () =>
    run("readwrite", (s) => s.clear()).then(
      () => undefined,
      () => undefined,
    ),
};

/** True when a call failed because the server couldn't be reached, not because it said no. */
export function isOffline(e: unknown): boolean {
  const err = e as { code?: string; status?: number } | null;
  return !!err && (err.code === "offline" || err.code === "server_unreachable" || err.status === 502 || err.status === 503 || err.status === 504);
}
