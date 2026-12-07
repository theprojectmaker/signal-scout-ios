// Builds generated/games-hub.generated.js: the Study tools arcade (279 Pizza Edition games) as ONE page for the Games tab.
//
//   node scripts/build-games-tab.mjs
//
// It starts from the arcade hub in ../arcade-gas (index.html, with its game list and loader) and changes it for the app:
//   - small icons for every game are put inside the page (the originals are 170 KB PNGs),
//   - a game's files are asked for from the phone first (window.__nativePart): the app downloads them from Google Drive once,
//     keeps them in its own storage and hands them over, so a saved game runs with no signal,
//   - an "Offline" sheet to download everything / stop / delete, and a tick on every game that is saved,
//   - Fullscreen and "Full full" buttons, a small floating control while in full screen, and a rotate button.
//
// SECURITY: this repo is PUBLIC. The output holds the Drive key and the Drive file ids of the games, so generated/ is
// git-ignored and the screen loads it with an optional require. Run this before `eas update`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const SRC = path.join(ROOT, '..', 'arcade-gas');
const DOC_SRC = path.join(ROOT, '..', 'arcade-doc');
const ICON_PX = 112;

// Two ways to get the (secret-bearing) inputs, so a CI runner — which never has the sibling
// ../arcade-gas, ../arcade-drive, ../arcade-doc folders this script normally reads from — can
// still produce a REAL generated page instead of the HUB=null stub:
//   - local dev (this machine): read the real sibling folders exactly as before, AND refresh a
//     secret-free MIRROR of them under scripts/arcade-hub-mirror/ (committed — the Drive key is
//     replaced with a placeholder there, swapped back in wherever it's read).
//   - CI: no sibling folders exist, so fall back to that committed mirror + the real key from the
//     ARCADE_DRIVE_KEY GitHub secret (never committed, never logged).
const OUT_DIR = path.join(ROOT, 'generated');
const PLACEHOLDER_KEY = '__ARCADE_DRIVE_KEY__';
const MIRROR_DIR = path.join(ROOT, 'scripts', 'arcade-hub-mirror');
const haveLocalSource = fs.existsSync(path.join(SRC, 'index.html'));

let html, driveIds, PASS_SALT, PASS_HASH, DOC_URL, KEY, REAL_KEY_FOR_SWAP;

if (haveLocalSource) {
  KEY = fs.readFileSync(path.join(ROOT, '..', 'arcade-drive', 'api-key.txt'), 'utf8').trim();
  html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  driveIds = JSON.parse(fs.readFileSync(path.join(SRC, 'drive-ids.json'), 'utf8'));
  // The "Google Doc" look checks the pass the way the real Doc's script does: the same salted hash
  // (never the pass itself) from ../arcade-doc/Code.gs. The Doc's address is shown when you tap the
  // Safari address bar (../arcade-doc/doc-url.txt, optional).
  const docCode = fs.readFileSync(path.join(DOC_SRC, 'Code.gs'), 'utf8');
  PASS_SALT = (/var SALT = '([0-9a-f]+)'/.exec(docCode) || [])[1];
  PASS_HASH = (/var DEFAULT_HASH = '([0-9a-f]{64})'/.exec(docCode) || [])[1];
  if (!PASS_SALT || !PASS_HASH) throw new Error('could not read SALT / DEFAULT_HASH from ../arcade-doc/Code.gs');
  DOC_URL = fs.existsSync(path.join(DOC_SRC, 'doc-url.txt')) ? fs.readFileSync(path.join(DOC_SRC, 'doc-url.txt'), 'utf8').trim() : '';
  if (!html.includes(KEY)) throw new Error('the Drive key from arcade-drive/api-key.txt was not found in arcade-gas/index.html — mirror refresh would commit the real key, refusing');
  REAL_KEY_FOR_SWAP = KEY;

  // Refresh the secret-free mirror for CI's benefit — written every local run so it can never drift
  // far from the real source, and the real key is replaced before anything touches disk.
  fs.mkdirSync(MIRROR_DIR, { recursive: true });
  fs.writeFileSync(path.join(MIRROR_DIR, 'index.html'), html.split(KEY).join(PLACEHOLDER_KEY));
  fs.writeFileSync(path.join(MIRROR_DIR, 'drive-ids.json'), JSON.stringify(driveIds));
  fs.writeFileSync(path.join(MIRROR_DIR, 'doc-meta.json'), JSON.stringify({ passSalt: PASS_SALT, passHash: PASS_HASH, docUrl: DOC_URL }));
} else {
  KEY = process.env.ARCADE_DRIVE_KEY || '';
  if (!KEY) { console.log('No ../arcade-gas and no ARCADE_DRIVE_KEY — writing the null stub.'); fs.mkdirSync(path.join(ROOT, 'generated'), { recursive: true }); fs.writeFileSync(path.join(ROOT, 'generated', 'games-hub.generated.js'), 'module.exports = null;\n'); process.exit(0); }
  html = fs.readFileSync(path.join(MIRROR_DIR, 'index.html'), 'utf8').split(PLACEHOLDER_KEY).join(KEY);
  driveIds = JSON.parse(fs.readFileSync(path.join(MIRROR_DIR, 'drive-ids.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(MIRROR_DIR, 'doc-meta.json'), 'utf8'));
  PASS_SALT = meta.passSalt; PASS_HASH = meta.passHash; DOC_URL = meta.docUrl;
  REAL_KEY_FOR_SWAP = KEY;
}

// --- the hub's own list of games ---------------------------------------------------------------------------------
const gStart = html.indexOf('const GAMES=');
const gEnd = html.indexOf('], ICON_PARTS=', gStart);
const iconEnd = html.indexOf('];', gEnd + 14);
if (gStart < 0 || gEnd < 0 || iconEnd < 0) throw new Error('could not find the games list in the hub page');
const GAMES = JSON.parse(html.slice(gStart + 'const GAMES='.length, gEnd + 1));
const nameOfId = Object.fromEntries(Object.entries(driveIds).map(([name, id]) => [id, name]));

// --- every file is checked against Drive with the app's own key: the size Drive reports is what the phone will check its
//     download against, and a file the key cannot see (not shared) means that game cannot be downloaded --------------------
const ids = [...new Set(GAMES.flatMap((g) => g.parts || []))];
const partBytes = {};
const unreadable = new Set();
async function driveSize(id) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=size&key=${KEY}`);
      if (res.ok) return Number((await res.json()).size);
      if (res.status === 404 || res.status === 403 && attempt === 4) return null;
    } catch (err) { /* network blip: try again */ }
    await new Promise((r) => setTimeout(r, 600 * attempt));
  }
  return null;
}
let next = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (next < ids.length) {
    const id = ids[next++];
    const size = await driveSize(id);
    if (size == null || !(size > 0)) unreadable.add(id); else partBytes[id] = size;
  }
}));
const dropped = GAMES.filter((g) => (g.parts || []).some((id) => unreadable.has(id)));
if (dropped.length) {
  console.log('LEFT OUT (a file of the game is not readable with the public key, so the app could not download it): ' + dropped.map((g) => g.slug).join(', '));
  for (const g of dropped) GAMES.splice(GAMES.indexOf(g), 1);
}
for (const id of Object.keys(partBytes)) if (!GAMES.some((g) => (g.parts || []).includes(id))) delete partBytes[id];
const totalBytes = Object.values(partBytes).reduce((a, b) => a + b, 0);

// --- small icons -----------------------------------------------------------------------------------------------------
// The raw icon images (data URIs, many MB, arguably game box art) only live in ../arcade-gas/parts — not mirrored
// into the public repo (unlike the hub page/game list/ids, which are just logic and identifiers). A CI build with
// no local source skips icons entirely: every game still plays, lists, downloads and fullscreens, just without a
// thumbnail — a much better outcome than the whole tab being missing.
const icons = {};
let missingIcons = GAMES.length;
if (haveLocalSource) {
  const iconSource = {};
  for (const file of fs.readdirSync(path.join(SRC, 'parts')).filter((f) => /^icons-\d+\.json$/.test(f))) {
    Object.assign(iconSource, JSON.parse(fs.readFileSync(path.join(SRC, 'parts', file), 'utf8')));
  }
  const vexIcons = path.join(SRC, 'parts-vex', 'icons-vex.json');
  if (fs.existsSync(vexIcons)) Object.assign(iconSource, JSON.parse(fs.readFileSync(vexIcons, 'utf8')));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'games-icons-'));
  missingIcons = 0;
  for (const game of GAMES) {
    const uri = iconSource[game.slug];
    if (!uri || !/^data:image\//.test(uri)) { if (!game.external) missingIcons++; continue; }
    const input = path.join(tmp, game.slug + '.in');
    const output = path.join(tmp, game.slug + '.webp');
    fs.writeFileSync(input, Buffer.from(uri.split(',')[1], 'base64'));
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', input, '-vf', `scale=${ICON_PX}:${ICON_PX}:force_original_aspect_ratio=increase,crop=${ICON_PX}:${ICON_PX}`, '-c:v', 'libwebp', '-quality', '68', output], { stdio: 'pipe' });
      icons[game.slug] = 'data:image/webp;base64,' + fs.readFileSync(output).toString('base64');
    } catch (err) { missingIcons++; }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
}
// an online game keeps the icon it was given as an address (it is a hotlink, not a stored file)
for (const game of GAMES) if (game.external && typeof game.icon === 'string') icons[game.slug] = game.icon;

// --- the page -------------------------------------------------------------------------------------------------------------
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error('anchor not found exactly once: ' + String(from).slice(0, 80));
  html = html.replace(from, () => to);
};

const CSS = `
html{overscroll-behavior:none;-webkit-text-size-adjust:100%}
*{-webkit-tap-highlight-color:transparent;-webkit-touch-callout:none}
body{-webkit-user-select:none;user-select:none}
input{-webkit-user-select:text;user-select:text}
#bar .act{padding:8px 11px;font-size:12px}
#offb{display:none;margin-left:6px}html.app #offb{display:inline-block}
.c{position:relative}
.c.ok::after{content:"\\2713";position:absolute;top:12px;right:12px;width:22px;height:22px;border-radius:50%;background:#22a565;color:#fff;display:grid;place-items:center;font:700 13px system-ui}
html.fs1 #bar,html.fs2 #bar{display:none}
#fsx{display:none;position:fixed;top:max(8px,env(safe-area-inset-top));right:max(8px,env(safe-area-inset-right));z-index:30;flex-direction:column;align-items:flex-end;gap:8px}
html.fs1 #pl.on #fsx,html.fs2 #pl.on #fsx{display:flex}
#fsb{width:44px;height:44px;border-radius:50%;border:1px solid rgba(255,255,255,.35);background:rgba(20,20,26,.45);color:#fff;font:700 17px system-ui;opacity:.55;padding:0}
#fsp{display:none;flex-direction:column;gap:6px;background:rgba(18,18,20,.94);border:1px solid #2f2f37;border-radius:16px;padding:8px}
#fsp.on{display:flex}#fsp .act{white-space:nowrap}
#off{display:none;position:fixed;inset:0;z-index:40;background:rgba(0,0,0,.62);align-items:flex-end;justify-content:center}
#off.on{display:flex}
#off .sheet{width:min(560px,100%);max-height:92vh;overflow:auto;background:var(--panel);border-radius:22px 22px 0 0;padding:20px 18px calc(20px + env(safe-area-inset-bottom))}
#off h3{margin:0 0 4px;font-size:19px}#off p{margin:6px 0;font-size:13px;color:var(--muted);line-height:1.4}
#off .meter{height:10px;border-radius:99px;background:var(--panel2);overflow:hidden;margin:12px 0}
#off .meter i{display:block;height:100%;width:0;background:var(--accent);transition:width .25s}
#off .row{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
#off .act.alt{background:var(--panel2);color:var(--text)}
#off #offMsg{color:var(--accent)}`;

const BRIDGE = `<script>(function(){
  var RN = window.ReactNativeWebView, rid = 0, waiting = {}, listeners = {};
  window.__isApp = !!RN;
  if (RN) document.documentElement.classList.add('app');
  window.__post = function (m) { try { RN.postMessage(JSON.stringify(m)); } catch (e) { /* not in the app */ } };
  window.__on = function (t, fn) { listeners[t] = fn; };
  window.__fromNative = function (m) {
    if (!m) return;
    if (m.t === 'part') { var w = waiting[m.rid]; if (w) { delete waiting[m.rid]; if (m.error) w[1](new Error(m.error)); else w[0](m.text); } return; }
    if (listeners[m.t]) listeners[m.t](m);
  };
  if (RN) window.__nativePart = function (id) {
    return new Promise(function (ok, bad) { var r = ++rid; waiting[r] = [ok, bad]; window.__post({ t: 'part', rid: r, id: id, bytes: (window.__PB || {})[id] || 0 }); });
  };
  window.__PB = ${JSON.stringify(partBytes)};
  window.addEventListener('message', function (e) { if (e && e.data && e.data.__fromNative) window.__fromNative(e.data.__fromNative); });
})();</script>`;

const PANEL_HTML = `<div id="fsx"><button id="fsb" aria-label="Screen options">&#9974;</button><div id="fsp"><button class="act" id="fsExit">Exit full screen</button><button class="act" id="fsSwap">Full full screen</button><button class="act" id="fsRot">Rotate</button></div></div>`;
const OFFLINE_HTML = `<div id="off"><div class="sheet"><h3>Games on this phone</h3><p id="offTxt"></p><div class="meter"><i id="offBar"></i></div><p id="offMsg"></p><p>Opening this tab already saves as many whole games as fit on the phone, so most of them are ready to play with no signal. Tap Download all any time to fetch whatever is still missing. If the phone runs very low on space, iOS can clear saved games; they are easy to download again.</p><p>Look of this tab: Regular.</p><div class="row"><button class="act alt" id="lookDoc">Switch to Google Doc look</button></div><div class="row"><button class="act" id="offAll">Download all</button><button class="act alt" id="offStop">Stop</button><button class="act alt" id="offDel">Delete all</button><button class="act alt" id="offClose">Close</button></div></div></div>`;

const UI = `<script>(function(){
  var fsLevel = 0, rot = 0, panelTimer = 0;
  window.fsLevel = 0;
  function paintFs() {
    var el = document.documentElement;
    el.classList.toggle('fs1', fsLevel === 1); el.classList.toggle('fs2', fsLevel === 2);
    $('fsSwap').textContent = fsLevel === 1 ? 'Full full screen' : 'Back to full screen';
    $('fs').textContent = fsLevel === 1 ? 'Exit' : 'Fullscreen';
    $('fs2').textContent = fsLevel === 2 ? 'Exit' : 'Full full';
  }
  window.fsSet = function (level, r) {
    fsLevel = level; window.fsLevel = level;
    rot = level ? (r == null ? rot : r) : 0;
    $('fsp').classList.remove('on');
    paintFs();
    window.__post({ t: 'fs', level: level, rot: rot });
  };
  function showPanel() { var p = $('fsp'); p.classList.toggle('on'); clearTimeout(panelTimer); if (p.classList.contains('on')) panelTimer = setTimeout(function () { p.classList.remove('on'); }, 4500); }
  $('fsb').onclick = showPanel;
  $('fsExit').onclick = function () { fsSet(0, 0); };
  $('fsSwap').onclick = function () { fsSet(fsLevel === 1 ? 2 : 1); };
  $('fsRot').onclick = function () { rot = rot === 0 ? 90 : rot === 90 ? 270 : 0; fsSet(fsLevel || 1, rot); };
  paintFs();
  if (!window.__isApp) return;

  // ---- what is saved on the phone ----
  var saved = {}, free = null, dl = null, failed = 0, armed = 0, msg = '';
  var ALL_BYTES = 0; GAMES.forEach(function (g) { (g.parts || []).forEach(function (id) { ALL_BYTES += (window.__PB[id] || 0); }); });
  var gb = function (n) { return n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : Math.round(n / 1e6) + ' MB'; };
  function markGames() {
    window.__savedGames = {};
    GAMES.forEach(function (g) { if (g.parts && g.parts.length && g.parts.every(function (id) { return saved[id]; })) window.__savedGames[g.slug] = 1; });
  }
  function usedBytes() { var n = 0; Object.keys(saved).forEach(function (id) { n += (window.__PB[id] || 0); }); return n; }
  function paintOff() {
    var used = usedBytes(), have = Object.keys(window.__savedGames || {}).length;
    $('offTxt').textContent = 'Saved: ' + gb(used) + ' of ' + gb(ALL_BYTES) + ' (' + have + ' of ' + GAMES.filter(function (g) { return g.parts && g.parts.length; }).length + ' games)' + (free != null ? '. Free space on the phone: ' + gb(free) + '.' : '.');
    var pct = dl ? (dl.totalBytes ? dl.bytes / dl.totalBytes : dl.done / Math.max(1, dl.total)) : (ALL_BYTES ? used / ALL_BYTES : 0);
    $('offBar').style.width = Math.min(100, Math.round(pct * 100)) + '%';
    $('offMsg').textContent = dl ? 'Downloading… ' + dl.done + ' of ' + dl.total + ' files (' + gb(dl.bytes) + ')' : (msg || (failed ? failed + ' files did not download. Tap Download all to try them again.' : ''));
    $('offAll').disabled = !!dl; $('offStop').style.display = dl ? '' : 'none';
    $('offDel').textContent = armed ? 'Tap again to delete everything' : 'Delete all';
  }
  // Missing-game ids not yet saved, one entry per game (its whole set of parts), smallest game
  // first — so when everything doesn't fit, as many WHOLE games as possible still get saved
  // instead of refusing outright or leaving games half-downloaded.
  function missingByGame() {
    var out = [];
    GAMES.forEach(function (g) {
      var parts = (g.parts || []).filter(function (id) { return !saved[id]; });
      if (!parts.length) return;
      var bytes = 0; parts.forEach(function (id) { bytes += (window.__PB[id] || 0); });
      out.push({ parts: parts, bytes: bytes });
    });
    out.sort(function (a, b) { return a.bytes - b.bytes; });
    return out;
  }
  // Greedily keeps smallest-first games until the free-space margin would be crossed; returns
  // {items, need, skipped} — skipped = games left out because they didn't fit.
  function fitToFree(games, freeBytes) {
    var items = [], need = 0, skipped = 0;
    for (var i = 0; i < games.length; i++) {
      var g = games[i];
      if (freeBytes != null && need + g.bytes > freeBytes - 300e6) { skipped++; continue; }
      need += g.bytes;
      g.parts.forEach(function (id) { if (!items.some(function (x) { return x.id === id; })) items.push({ id: id, bytes: window.__PB[id] || 0 }); });
    }
    return { items: items, need: need, skipped: skipped };
  }
  var autoStarted = false;
  window.__on('saved', function (m) {
    saved = {}; (m.ids || []).forEach(function (id) { saved[id] = 1; }); free = m.free == null ? null : m.free; markGames(); paintOff(); render();
    // Opening the tab saves as many whole games as fit on the phone automatically — no tap needed.
    if (!autoStarted && !dl) {
      autoStarted = true;
      var fit = fitToFree(missingByGame(), free);
      if (fit.items.length) {
        failed = 0; msg = '';
        dl = { done: 0, total: fit.items.length, bytes: 0, totalBytes: fit.need };
        paintOff();
        window.__post({ t: 'dl', items: fit.items });
      }
    }
  });
  window.__on('dlp', function (m) { dl = m; paintOff(); });
  window.__on('dld', function (m) {
    dl = null; failed = (m.failed || []).length;
    msg = m.stopped ? 'Stopped. What was downloaded is kept.' : (failed ? '' : 'Done. Everything that fits on this phone is saved.');
    window.__post({ t: 'saved' });
  });
  window.__on('blur', function () { stop(); });
  $('offb').onclick = function () { msg = ''; armed = 0; $('off').classList.add('on'); window.__post({ t: 'saved' }); paintOff(); };
  $('offClose').onclick = function () { $('off').classList.remove('on'); };
  $('lookDoc').onclick = function () { window.__post({ t: 'look', look: 'doc' }); };
  $('offAll').onclick = function () {
    var fit = fitToFree(missingByGame(), free);
    if (!fit.items.length) { msg = fit.skipped ? 'Not enough free space on the phone for any more games.' : 'Everything is already saved.'; paintOff(); return; }
    failed = 0;
    msg = fit.skipped ? ('Downloading what fits — ' + fit.skipped + ' larger game(s) skipped for now (not enough free space). Delete something, or clear space, and tap Download all again.') : '';
    dl = { done: 0, total: fit.items.length, bytes: 0, totalBytes: fit.need };
    paintOff();
    window.__post({ t: 'dl', items: fit.items });
  };
  $('offStop').onclick = function () { window.__post({ t: 'dlstop' }); };
  $('offDel').onclick = function () {
    if (!armed) { armed = 1; paintOff(); setTimeout(function () { armed = 0; paintOff(); }, 4000); return; }
    armed = 0; msg = 'Deleted.'; window.__post({ t: 'del', all: true });
  };
  window.__post({ t: 'ready' });
})();</script>`;

html = html.slice(0, gStart) + 'const GAMES=' + JSON.stringify(GAMES) + ', ICON_PARTS=[];' + html.slice(iconEnd + 2);
swap('ICONS={}', 'ICONS=' + JSON.stringify(icons));
swap('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"><title>Games</title>');
swap('</style></head><body>', CSS + '</style></head><body>' + BRIDGE);
swap('<b>Arcade</b>', '<b>Games</b>');
swap(/placeholder="Search \d+ games"/.exec(html)[0], `placeholder="Search ${GAMES.length} games"`);
swap('</label></div><div class="chips" id="chips"></div></header>', '</label><button class="act" id="offb">Offline</button></div><div class="chips" id="chips"></div></header>');
swap('<button class="act" id="fs">Fullscreen</button>', '<button class="act" id="fs">Fullscreen</button><button class="act" id="fs2">Full full</button>');
swap('Jump</button></div></div></div>\n<script>', 'Jump</button></div></div>' + PANEL_HTML + '</div>' + OFFLINE_HTML + '\n<script>');
// the game list marks the games that are saved
swap('return \'<button class="c" data-i="\'+i+\'">', 'return \'<button class="c\'+(window.__savedGames&&window.__savedGames[g.slug]?\' ok\':\'\')+\'" data-i="\'+i+\'">');
// closing a game leaves full screen
swap('function stop(){$(\'pl\').classList.remove(\'on\');', 'function stop(){if(window.fsSet)fsSet(0,0);$(\'pl\').classList.remove(\'on\');');
// full screen is the phone\'s job (the page cannot do it inside a web view)
swap('$(\'fs\').onclick=()=>{const h=$(\'host\');(h.requestFullscreen||h.webkitRequestFullscreen||(()=>{})).call(h)};',
     '$(\'fs\').onclick=()=>fsSet(window.fsLevel===1?0:1);$(\'fs2\').onclick=()=>fsSet(window.fsLevel===2?0:2);');
// a game's files come from the phone first; the old ways (Drive, then the script) are the fallback
swap('async function part(id) {\n    const hit = await cacheGet(id); if (hit) return hit;',
     'async function part(id) {\n    if (window.__nativePart) { try { return await window.__nativePart(id); } catch (e) { /* not saved and no signal: try the other ways */ } }\n    const hit = await cacheGet(id); if (hit) return hit;');
swap('    for (let i = 0; i < 3; i++) { try { const s = await call(\'getPart\', id);',
     '    if (typeof google === \'undefined\') throw new Error(\'This game is not saved on this phone and there is no signal.\');\n    for (let i = 0; i < 3; i++) { try { const s = await call(\'getPart\', id);');
// one game (Tiny Towers) has "?v=2" on its start address while its file is stored without it: find it either way
swap('const entry = raw[game.entry];', 'const entry = raw[game.entry] || raw[game.entry.split(/[?#]/)[0]];');
swap('</body></html>', UI + '</body></html>');

fs.mkdirSync(OUT_DIR, { recursive: true });
const games = GAMES.length;
fs.writeFileSync(path.join(OUT_DIR, 'games-hub.generated.js'),
  '// Generated by scripts/build-games-tab.mjs (not in git: it holds the Drive key and file ids of the games).\nmodule.exports = ' +
  JSON.stringify({ html, games, bytes: totalBytes, key: KEY, passSalt: PASS_SALT, passHash: PASS_HASH, docUrl: DOC_URL, docTitle: 'Study sheet', built: new Date().toISOString() }) + ';\n');
console.log(`games-hub.generated.js: ${(Buffer.byteLength(html) / 1048576).toFixed(2)} MB of page, ${games} games, ${Object.keys(icons).length} icons (${missingIcons} games without one), ${Object.keys(partBytes).length} files = ${(totalBytes / 1e9).toFixed(2)} GB to download everything`);
