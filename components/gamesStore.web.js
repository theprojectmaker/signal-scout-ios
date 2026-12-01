// Games storage in the web preview (and any browser): one IndexedDB entry per game piece. Same job as gamesStore.native.js.
import { createStore } from './gamesStoreCore';

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const open = indexedDB.open('slipstream-games', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('parts');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
  }
  return dbp;
}
const run = async (mode, fn) => {
  const store = (await db()).transaction('parts', mode).objectStore('parts');
  return new Promise((resolve, reject) => {
    const request = fn(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const adapter = {
  init: () => db().then(() => undefined),
  list: () => run('readonly', (s) => s.getAllKeys()).then((keys) => keys.map(String)),
  read: (id) => run('readonly', (s) => s.get(id)),
  async write(id, url, bytes) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Google Drive answered ' + res.status + '.');
    const text = await res.text();
    if (bytes > 0 && new TextEncoder().encode(text).length !== bytes) throw new Error('The download was cut short.');
    await run('readwrite', (s) => s.put(text, id));
  },
  async remove(ids) { for (const id of ids) await run('readwrite', (s) => s.delete(id)); },
  removeAll: () => run('readwrite', (s) => s.clear()).then(() => undefined),
  async free() {
    try {
      const e = await navigator.storage.estimate();
      return e.quota - e.usage;
    } catch (err) { return null; }
  },
};

export function createGamesStore({ key }) {
  return createStore({
    adapter,
    urlFor: (id) => 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&key=' + key,
  });
}
