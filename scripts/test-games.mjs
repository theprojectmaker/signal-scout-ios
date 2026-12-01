// Tests for the Games tab's phone-side logic (components/gamesStoreCore.js and components/gamesBridge.js) with a fake
// adapter, so no phone and no network are needed:   node scripts/test-games.mjs
import { createStore } from '../components/gamesStoreCore.js';
import { createBridge } from '../components/gamesBridge.js';
import { docPageHtml, SHA256_SRC } from '../components/gamesDocPage.js';
import crypto from 'node:crypto';

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (detail !== undefined ? '  -> ' + JSON.stringify(detail) : '')); } };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// A fake storage: files in a Map; write() "downloads" after a delay and can be told to fail.
function fakeAdapter({ failTimes = {}, delay = 5, sizes = {} } = {}) {
  const files = new Map();
  const log = { writes: [], active: 0, maxActive: 0, removed: [] };
  return {
    files, log,
    async init() {},
    async list() { return [...files.keys()]; },
    async read(id) { if (!files.has(id)) throw new Error('missing ' + id); return files.get(id); },
    async write(id, url, bytes) {
      log.writes.push(id);
      log.active++; log.maxActive = Math.max(log.maxActive, log.active);
      await tick(delay);
      log.active--;
      if ((failTimes[id] || 0) > 0) { failTimes[id]--; throw new Error('Google Drive answered 500.'); }
      if (bytes > 0 && sizes[id] != null && sizes[id] !== bytes) throw new Error('The download was cut short.');
      files.set(id, 'TEXT:' + id + ':' + url);
    },
    async remove(ids) { ids.forEach((id) => { files.delete(id); log.removed.push(id); }); },
    async removeAll() { files.clear(); log.removed.push('ALL'); },
    async free() { return 5e9; },
  };
}
const ID = (n) => 'part' + String(n).padStart(8, '0') + 'abcdef';   // a valid-looking Drive id
const store = (adapter, extra = {}) => createStore({ adapter, urlFor: (id) => 'https://drive/' + id, sleep: () => tick(0), ...extra });

console.log('store');
{
  const a = fakeAdapter(); a.files.set(ID(1), 'ALREADY');
  const s = store(a);
  check('lists what is already saved', JSON.stringify(await s.list()) === JSON.stringify([ID(1)]));
  check('a saved file is read without any download', (await s.get(ID(1))) === 'ALREADY' && a.log.writes.length === 0);
  const text = await s.get(ID(2), 100);
  check('a missing file is downloaded, then read', text === 'TEXT:' + ID(2) + ':https://drive/' + ID(2) && a.log.writes.length === 1, text);
  check('and is listed as saved afterwards', (await s.list()).includes(ID(2)));
}
{
  const a = fakeAdapter({ delay: 20 }); const s = store(a);
  const [x, y, z] = await Promise.all([s.get(ID(3)), s.get(ID(3)), s.get(ID(3))]);
  check('three requests for one file download it once', a.log.writes.length === 1 && x === y && y === z, a.log.writes);
}
{
  const a = fakeAdapter({ failTimes: { [ID(4)]: 2 } }); const s = store(a);
  const text = await s.get(ID(4));
  check('a failing download is retried and then works', !!text && a.log.writes.length === 3, a.log.writes.length);
}
{
  const a = fakeAdapter({ failTimes: { [ID(5)]: 9 } }); const s = store(a);
  let err = null; try { await s.get(ID(5)); } catch (e) { err = e; }
  check('a download that keeps failing reports the error', err && /500/.test(err.message) && a.log.writes.length === 3, err && err.message);
  check('and is not listed as saved', !(await s.list()).includes(ID(5)));
}
{
  const a = fakeAdapter({ sizes: { [ID(6)]: 1000 } }); const s = store(a);
  let err = null; try { await s.get(ID(6), 999); } catch (e) { err = e; }
  check('a file of the wrong size is refused', err && /cut short/.test(err.message), err && err.message);
}
{
  const a = fakeAdapter({ delay: 15 }); const s = store(a);
  const items = Array.from({ length: 10 }, (_, i) => ({ id: ID(10 + i), bytes: 100 * (i + 1) }));
  const progress = [];
  const r = await s.download(items, (p) => progress.push(p));
  check('download-all saves every file', r.failed.length === 0 && a.files.size === 10 && r.done === 10, r);
  check('at most 3 downloads run at once', a.log.maxActive === 3, a.log.maxActive);
  check('progress reaches the total, in files and bytes', progress.at(-1).done === 10 && progress.at(-1).total === 10 && progress.at(-1).bytes === 5500 && progress.at(-1).totalBytes === 5500, progress.at(-1));
  const again = await s.download(items);
  check('running it again downloads nothing more', again.done === 0 && a.log.writes.length === 10, again);
}
{
  const a = fakeAdapter({ delay: 15, failTimes: { [ID(22)]: 99 } }); const s = store(a);
  const items = Array.from({ length: 5 }, (_, i) => ({ id: ID(20 + i), bytes: 10 }));
  const r = await s.download(items);
  check('one bad file does not stop the rest, and it is reported', r.failed.length === 1 && r.failed[0] === ID(22) && a.files.size === 4, r);
}
{
  const a = fakeAdapter({ delay: 30 }); const s = store(a);
  const items = Array.from({ length: 12 }, (_, i) => ({ id: ID(30 + i), bytes: 10 }));
  const running = s.download(items);
  await tick(40);
  s.stop();
  const r = await running;
  check('stop() ends the download early and says so', r.stopped === true && a.files.size < 12 && a.files.size >= 3, { saved: a.files.size, r });
}
{
  const a = fakeAdapter(); const s = store(a);
  await s.get(ID(50)); await s.get(ID(51));
  await s.remove([ID(50)]);
  check('remove deletes just those files', JSON.stringify(await s.list()) === JSON.stringify([ID(51)]) && a.log.removed.join() === ID(50));
  await s.remove('all');
  check('remove all empties the storage', (await s.list()).length === 0 && a.files.size === 0);
}

console.log('bridge');
const harness = (adapter = fakeAdapter(), options = {}) => {
  const sent = [], fullscreen = [], looks = [], leaves = [];
  let clock = 0;
  const s = store(adapter);
  const bridge = createBridge({ store: s, send: (m) => sent.push(m), onFullscreen: (f) => fullscreen.push(f), onLook: (l) => looks.push(l), onLeave: () => leaves.push(1), now: () => (clock += options.step || 1000) });
  return { bridge, sent, fullscreen, looks, leaves, adapter, store: s };
};
{
  const h = harness(); h.adapter.files.set(ID(1), 'A');
  await h.bridge.handle({ t: 'ready' });
  check('ready answers with the saved files and the free space', JSON.stringify(h.sent[0]) === JSON.stringify({ t: 'saved', ids: [ID(1)], free: 5e9 }), h.sent[0]);
}
{
  const h = harness();
  await h.bridge.handle({ t: 'part', rid: 7, id: ID(2), bytes: 10 });
  check('a part request is answered with its text and the same request number', h.sent[0].t === 'part' && h.sent[0].rid === 7 && /^TEXT:/.test(h.sent[0].text), h.sent[0]);
  await h.bridge.handle({ t: 'part', rid: 8, id: '../../etc/passwd' });
  check('a bad file name is refused (no path tricks)', h.sent[1].rid === 8 && h.sent[1].error && !h.adapter.log.writes.includes('../../etc/passwd'), h.sent[1]);
  const bad = fakeAdapter({ failTimes: { [ID(3)]: 99 } });
  const h2 = harness(bad);
  await h2.bridge.handle({ t: 'part', rid: 9, id: ID(3) });
  check('a failed download comes back as an error for that request', h2.sent[0].rid === 9 && /500/.test(h2.sent[0].error), h2.sent[0]);
}
{
  const h = harness(fakeAdapter({ delay: 2 }), { step: 60 });   // a clock that moves 60 ms per look: the 250 ms limit must bite
  const items = Array.from({ length: 8 }, (_, i) => ({ id: ID(60 + i), bytes: 5 }));
  await h.bridge.handle({ t: 'dl', items });
  const progress = h.sent.filter((m) => m.t === 'dlp'), done = h.sent.find((m) => m.t === 'dld');
  check('download-all reports progress and a final message', progress.length >= 1 && done && done.failed.length === 0 && done.stopped === false, h.sent.map((m) => m.t));
  check('progress messages are limited, not one per file', progress.length < 8, progress.length);
  check('everything ended up saved', h.adapter.files.size === 8);
}
{
  const h = harness(fakeAdapter({ delay: 10 }));
  const items = Array.from({ length: 4 }, (_, i) => ({ id: ID(80 + i), bytes: 5 }));
  const first = h.bridge.handle({ t: 'dl', items });
  await h.bridge.handle({ t: 'dl', items });
  await first;
  check('asking again while a download runs does not start a second one', h.sent.filter((m) => m.t === 'dld').length === 1);
}
{
  const h = harness(fakeAdapter({ delay: 25 }));
  const items = Array.from({ length: 20 }, (_, i) => ({ id: ID(100 + i), bytes: 5 }));
  const running = h.bridge.handle({ t: 'dl', items });
  await tick(35);
  await h.bridge.handle({ t: 'dlstop' });
  await running;
  const done = h.sent.find((m) => m.t === 'dld');
  check('stop ends it and the page is told it was stopped', done && done.stopped === true && h.adapter.files.size < 20, done);
}
{
  const h = harness(); h.adapter.files.set(ID(1), 'A'); h.adapter.files.set(ID(2), 'B');
  await h.store.init();
  await h.bridge.handle({ t: 'del', all: true });
  check('delete all empties it and sends the new state', h.sent.at(-1).t === 'saved' && h.sent.at(-1).ids.length === 0 && h.adapter.files.size === 0, h.sent.at(-1));
}
{
  const h = harness();
  await h.bridge.handle({ t: 'fs', level: 2, rot: 90 });
  await h.bridge.handle({ t: 'fs', level: 1, rot: 270 });
  await h.bridge.handle({ t: 'fs', level: 0, rot: 90 });
  await h.bridge.handle({ t: 'fs', level: 7, rot: 45 });
  check('full screen messages reach the screen with safe values', JSON.stringify(h.fullscreen) === JSON.stringify([{ level: 2, rot: 90 }, { level: 1, rot: 270 }, { level: 0, rot: 0 }, { level: 0, rot: 0 }]), h.fullscreen);
  await h.bridge.handle(null); await h.bridge.handle('nonsense'); await h.bridge.handle({ t: 'unknown' });
  check('junk messages are ignored', h.sent.length === 0);
}

{
  const h = harness();
  await h.bridge.handle({ t: 'look', look: 'doc' });
  await h.bridge.handle({ t: 'look', look: 'regular' });
  await h.bridge.handle({ t: 'look', look: 'evil' });
  await h.bridge.handle({ t: 'look' });
  check('look messages carry only regular or doc', JSON.stringify(h.looks) === JSON.stringify(['doc', 'regular']), h.looks);
  await h.bridge.handle({ t: 'leave' });
  check('leave reaches the screen', h.leaves.length === 1);
}

console.log('doc page');
{
  const sha = new Function(SHA256_SRC + ';return sha256Hex')();
  const cases = ['', 'abc', 'a salt:pizza123', 'x'.repeat(200)];
  check('sha256 matches Node crypto', cases.every((c) => sha(c) === crypto.createHash('sha256').update(c, 'latin1').digest('hex')));
  const tricky = '<!DOCTYPE html><html><head></head><body><script>var a="</script>";</script>' + String.fromCharCode(0x2028) + '<!--</body></html>';
  const html = docPageHtml({ hubHtml: tricky, salt: 's', hash: 'h', url: 'https://x', title: 'T' });
  const data = /<script type="application\/json" id="hubdata">([\s\S]*?)<\/script>/.exec(html)[1];
  check('the games page rides inside the doc page unchanged', JSON.parse(data) === tricky);
  check('no raw line separators in the doc page', !new RegExp('[' + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']').test(html));
  const js = /<script>([\s\S]*)<\/script>\s*<\/body>/.exec(html)[1];
  let parses = true; try { new Function(js); } catch (e) { parses = e.message; }
  check('the doc page script parses', parses === true, parses);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
