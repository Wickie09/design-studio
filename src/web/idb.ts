// Tiny IndexedDB helper: the web version keeps designs, images and thumbnails in the browser.
const DB_NAME = 'design-studio';
const STORES = ['designs', 'assets', 'thumbs'];
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return db().then((d) => new Promise<T>((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Storage was refused (is the disk full?)'));
  }));
}

export const idb = {
  get: <T = any>(store: string, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key)),
  put: (store: string, key: string, value: unknown) => run<void>(store, 'readwrite', (s) => s.put(value, key)),
  del: (store: string, key: string) => run<void>(store, 'readwrite', (s) => s.delete(key)),
  async entries<T = any>(store: string): Promise<[string, T][]> {
    const [keys, values] = await Promise.all([
      run<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()),
      run<T[]>(store, 'readonly', (s) => s.getAll()),
    ]);
    return keys.map((k, i) => [String(k), values[i]]);
  },
};
