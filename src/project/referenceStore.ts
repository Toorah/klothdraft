// Keeps imported reference files in IndexedDB. They are too big for the localStorage autosave.
const DB_NAME = 'atelier3d-references';
const STORE = 'files';

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function putReferenceFile(file: Blob): Promise<string> {
  const id = `ref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  await run('readwrite', (store) => store.put(file, id));
  return id;
}

export function getReferenceFile(id: string): Promise<Blob | undefined> {
  return run<Blob | undefined>('readonly', (store) => store.get(id));
}

/** Delete every stored file except those in `keepIds`. */
export async function pruneReferenceFiles(keepIds: ReadonlySet<unknown>): Promise<void> {
  const ids = await run('readonly', (store) => store.getAllKeys());
  for (const id of ids) if (!keepIds.has(id)) await run('readwrite', (store) => store.delete(id));
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function dataUrlToBlob(url: string): Promise<Blob> {
  return (await fetch(url)).blob();
}
