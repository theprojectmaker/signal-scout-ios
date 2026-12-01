// Games storage on the phone: one file per game piece in the app's cache folder (not in the iCloud backup; iOS may clear it
// only when the phone is nearly out of space, and the app then simply downloads what it needs again).
// Uses expo-file-system's legacy API, which the installed build already has (the file-share code uses it too).
import * as FS from 'expo-file-system/legacy';
import { createStore } from './gamesStoreCore';

const DIR = FS.cacheDirectory + 'games/';
const file = (id) => DIR + id + '.json';

const adapter = {
  async init() {
    const info = await FS.getInfoAsync(DIR);
    if (!info.exists) await FS.makeDirectoryAsync(DIR, { intermediates: true });
  },
  async list() {
    const names = await FS.readDirectoryAsync(DIR);
    return names.filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  },
  read: (id) => FS.readAsStringAsync(file(id)),
  async write(id, url, bytes) {
    const tmp = DIR + id + '.tmp';
    try {
      const res = await FS.downloadAsync(url, tmp);
      if (res.status !== 200) throw new Error('Google Drive answered ' + res.status + '.');
      if (bytes > 0) {
        const info = await FS.getInfoAsync(tmp, { size: true });
        if (!info.exists || info.size !== bytes) throw new Error('The download was cut short.');
      }
      await FS.moveAsync({ from: tmp, to: file(id) });
    } catch (err) {
      await FS.deleteAsync(tmp, { idempotent: true }).catch(() => {});
      throw err;
    }
  },
  async remove(ids) {
    for (const id of ids) await FS.deleteAsync(file(id), { idempotent: true });
  },
  async removeAll() {
    await FS.deleteAsync(DIR, { idempotent: true });
    await FS.makeDirectoryAsync(DIR, { intermediates: true });
  },
  free: () => FS.getFreeDiskStorageAsync(),
};

/** key = the Google Drive key that can read the (link-shared) game files. */
export function createGamesStore({ key }) {
  return createStore({
    adapter,
    urlFor: (id) => 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&key=' + key,
  });
}
