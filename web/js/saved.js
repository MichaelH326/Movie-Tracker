// Catalog answers kept on this device (IndexedDB), so pages you've seen open at once on the next visit and still open
// without a connection. Kept apart from the library, which has localStorage's few megabytes to itself.
// Everything here is optional: if the browser refuses or is slow to answer, the app simply asks the server.

const STORE = 'answers';
const LIMIT = 400;        // pages; the oldest go first
const PATIENCE_MS = 400;  // a stuck database must never hold up a page

const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const within = (promise) => Promise.race([promise, new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, null))]).catch(() => null);

let opening;
function open() {
  opening ||= (async () => {
    if (!globalThis.indexedDB) return null;
    const req = indexedDB.open('kinora-catalog', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE).createIndex('at', 'at');
    const db = await done(req);
    db.onclose = db.onversionchange = () => { db.close(); opening = undefined; };
    return db;
  })().catch(() => null);
  return opening;
}

/** { at, data } for an address, or null. */
export const readSaved = (url) => within(open().then((db) => db && done(db.transaction(STORE).objectStore(STORE).get(url))).then((hit) => hit || null));

let writes = 0;
export async function writeSaved(url, data) {
  try {
    const store = (await open())?.transaction(STORE, 'readwrite').objectStore(STORE);
    if (!store) return;
    store.put({ at: Date.now(), data }, url);
    if (writes++ % 20) return; // tidy up now and then
    let extra = (await done(store.count())) - LIMIT;
    if (extra <= 0) return;
    const oldest = store.index('at').openCursor();
    oldest.onsuccess = () => { const c = oldest.result; if (c && extra-- > 0) { c.delete(); c.continue(); } };
  } catch { /* storage full or blocked */ }
}

export async function clearSaved() {
  try { (await open())?.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch { /* nothing saved, then */ }
}
