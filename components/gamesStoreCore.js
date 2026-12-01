// The phone-side half of the Games tab: which game files are saved, fetching a missing one from Google Drive, reading one.
// Where the files physically live is an "adapter" (files on the phone, or IndexedDB in the web preview), so this logic is
// the same everywhere and can be tested with a fake adapter (scripts/test-games.mjs).
//
// adapter = {
//   init(): Promise<void>,
//   list(): Promise<string[]>                 ids that are saved,
//   read(id): Promise<string>                 the text of a saved file,
//   write(id, url, bytes): Promise<void>      download url into storage under id, all or nothing; when bytes > 0 the
//                                             size must match, else throw,
//   remove(ids): Promise<void>, removeAll(): Promise<void>,
//   free(): Promise<number | null>            free space in bytes, if known
// }

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createStore({ adapter, urlFor, concurrency = 3, retries = 3, sleep = wait }) {
  let ready = null;
  let saved = null;
  const inflight = new Map();
  let stopped = false;

  const init = () => ready || (ready = (async () => {
    await adapter.init();
    saved = new Set(await adapter.list());
  })());

  async function fetchOne(id, bytes) {
    await init();
    if (saved.has(id)) return;
    if (inflight.has(id)) return inflight.get(id);
    const job = (async () => {
      let last;
      for (let attempt = 1; attempt <= retries; attempt++) {
        try {
          await adapter.write(id, urlFor(id), bytes || 0);
          saved.add(id);
          return;
        } catch (err) {
          last = err;
          if (attempt < retries) await sleep(700 * attempt * attempt);
        }
      }
      throw last || new Error('The download failed.');
    })().finally(() => inflight.delete(id));
    inflight.set(id, job);
    return job;
  }

  return {
    init,
    async list() { await init(); return [...saved]; },
    free: () => Promise.resolve(adapter.free ? adapter.free() : null).catch(() => null),

    /** The text of one game file; a file that is not saved yet is downloaded first. */
    async get(id, bytes) {
      await fetchOne(id, bytes);
      return adapter.read(id);
    },

    /**
     * Download many files, a few at a time. items = [{ id, bytes }]. onProgress({ done, total, bytes, totalBytes }) after each
     * file. Resolves with { done, failed: [ids], stopped } once everything is finished or stop() was called.
     */
    async download(items, onProgress) {
      await init();
      stopped = false;
      const todo = items.filter((item) => !saved.has(item.id));
      const state = { done: 0, total: todo.length, bytes: 0, totalBytes: todo.reduce((n, item) => n + (item.bytes || 0), 0) };
      const failed = [];
      let next = 0;
      async function worker() {
        while (!stopped && next < todo.length) {
          const item = todo[next++];
          try { await fetchOne(item.id, item.bytes); } catch (err) { failed.push(item.id); }
          state.done++;
          state.bytes += item.bytes || 0;
          if (onProgress) onProgress({ ...state });
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
      return { done: state.done, failed, stopped };
    },

    stop() { stopped = true; },

    async remove(what) {
      await init();
      if (what === 'all') {
        await adapter.removeAll();
        saved.clear();
      } else {
        const ids = (what || []).filter((id) => saved.has(id));
        await adapter.remove(ids);
        ids.forEach((id) => saved.delete(id));
      }
    },
  };
}
