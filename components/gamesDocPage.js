// The "Google Doc" look of the Games tab: ONE offline page that looks like a Safari tab showing the Study sheet Google Doc,
// and works the same way the real Doc does:
//   Study tools menu > Open (type the pass in a box) > Docs' own prompt box > the right pass opens the games window over the Doc.
// The pass is checked here against the same salted SHA-256 the real Doc's script uses (the pass itself is not in the app), wrong
// tries are counted and lock the box after 5 for 10 minutes, like the Doc.
//
// The games page (the normal hub) runs in an iframe inside the "Docs dialog". The iframe cannot talk to the phone itself, so this
// page relays: the hub posts to its parent, this page forwards to ReactNativeWebView and hands the phone's answers back down.
//
// The page's code is kept as plain strings (not functions turned into text): Hermes cannot turn a function back into source.
// Nothing secret lives in this file: the salt, hash and Doc address come from generated/games-hub.generated.js (git-ignored).

// SHA-256 of an ASCII/Latin-1 string, as hex. (Also run by scripts/test-games.mjs against Node's own crypto.)
export const SHA256_SRC = String.raw`
function sha256Hex(ascii) {
  function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
  var maxWord = Math.pow(2, 32), result = '', words = [], bits = ascii.length * 8, i, j;
  var hash = [], k = [], count = 0, composite = {};
  for (var c = 2; count < 64; c++) {
    if (!composite[c]) {
      for (i = 0; i < 313; i += c) composite[i] = c;
      hash[count] = (Math.pow(c, 0.5) * maxWord) | 0;
      k[count++] = (Math.pow(c, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += String.fromCharCode(128);
  while (ascii.length % 64 - 56) ascii += String.fromCharCode(0);
  for (i = 0; i < ascii.length; i++) {
    j = ascii.charCodeAt(i);
    if (j >> 8) return '';
    words[i >> 2] |= j << ((3 - i) % 4) * 8;
  }
  words[words.length] = (bits / maxWord) | 0;
  words[words.length] = bits;
  for (j = 0; j < words.length;) {
    var w = words.slice(j, j += 16), old = hash;
    hash = hash.slice(0, 8);
    for (i = 0; i < 64; i++) {
      var w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
      var t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i]
        + (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
      var t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(t1 + t2) | 0].concat(hash);
      hash[4] = (hash[4] + t1) | 0;
    }
    for (i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
  }
  for (i = 0; i < 8; i++) for (j = 3; j + 1; j--) { var b = (hash[i] >> (j * 8)) & 255; result += ((b < 16) ? 0 : '') + b.toString(16); }
  return result;
}
`;

const HEAD = String.raw`<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<title>Study sheet</title>
<style>
:root{--sbg:rgba(246,246,246,.96);--sline:rgba(60,60,67,.29);--pillbg:rgba(118,118,128,.12);--stext:#000;--sblue:#007aff;--sdim:rgba(0,122,255,.3);--menubg:rgba(250,250,250,.97)}
@media (prefers-color-scheme:dark){:root{--sbg:rgba(28,28,30,.96);--sline:rgba(84,84,88,.6);--pillbg:rgba(118,118,128,.24);--stext:#fff;--sblue:#0a84ff;--sdim:rgba(10,132,255,.35);--menubg:rgba(44,44,46,.97)}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;height:100%;background:#fff;overflow:hidden;-webkit-text-size-adjust:100%;font-family:Roboto,-apple-system,"Helvetica Neue",Arial,sans-serif;color:#1f1f1f}
button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;cursor:pointer}
svg{display:block}
#app{position:fixed;left:0;top:0;right:0;bottom:0;display:flex;flex-direction:column;background:#fff}
#view{flex:1;min-height:0;position:relative;display:flex;flex-direction:column;overflow:hidden}

/* ---- the Doc ---- */
#dh{flex:none;display:flex;align-items:center;gap:10px;padding:8px 12px 2px;background:#f9fbfd}
#logo{flex:none}
#ttl{flex:1;min-width:0;display:flex;align-items:center;gap:10px;font:400 18px/24px "Google Sans",Roboto,Arial,sans-serif;color:#1f1f1f}
#title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#ttl svg{flex:none;fill:none;stroke:#444746;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
#share{flex:none;display:flex;align-items:center;gap:6px;height:36px;padding:0 16px;border-radius:18px;background:#c2e7ff;color:#001d35;font:500 14px "Google Sans",Roboto,Arial,sans-serif}
#share svg{fill:none;stroke:#001d35;stroke-width:2}
#av{flex:none;width:32px;height:32px;border-radius:50%;background:#b5428a;color:#fff;display:flex;align-items:center;justify-content:center;font:500 15px "Google Sans",Roboto,sans-serif}
#menus{flex:none;display:flex;overflow-x:auto;white-space:nowrap;padding:0 6px 2px;background:#f9fbfd;scrollbar-width:none}
#menus::-webkit-scrollbar,#tools::-webkit-scrollbar{display:none}
#menus button{flex:none;padding:7px 8px;border-radius:4px;font:400 14px "Google Sans",Roboto,Arial,sans-serif;color:#1f1f1f}
#menus button.on,#menus button:active{background:#ededed}
#tw{flex:none;padding:4px 12px 8px;background:#f9fbfd}
#tools{height:40px;border-radius:22px;background:#edf2fa;display:flex;align-items:center;gap:16px;padding:0 14px;overflow-x:auto;white-space:nowrap;font:400 13px "Google Sans",Roboto,Arial,sans-serif;color:#1f1f1f;scrollbar-width:none}
#tools>*{flex:none}
#tools svg{width:20px;height:20px;fill:#444746}
#tools .sel{display:flex;align-items:center;gap:6px}
#tools .sel:after{content:"";border:4px solid transparent;border-top-color:#444746;border-bottom:0}
#tools .num{border:1px solid #747775;border-radius:4px;padding:2px 8px}
#page{flex:1;min-height:0;overflow:auto;background:#fff;-webkit-overflow-scrolling:touch}
#sheet{min-height:100%;padding:36px 22px 120px;outline:none;font:11pt/1.5 Arial,Helvetica,sans-serif;color:#000;caret-color:#1f1f1f;-webkit-user-select:text;user-select:text}

#dd{display:none;position:absolute;z-index:10;min-width:230px;max-width:calc(100% - 16px);background:#fff;border-radius:4px;padding:6px 0;box-shadow:0 2px 6px 2px rgba(60,64,67,.15),0 1px 2px rgba(60,64,67,.3)}
#dd div{padding:10px 24px 10px 16px;font:400 14px "Google Sans",Roboto,Arial,sans-serif;color:#1f1f1f;white-space:nowrap}
#dd div:active{background:#f1f3f4}
#scrim{display:none;position:absolute;left:0;top:0;right:0;bottom:0;z-index:20;background:rgba(32,33,36,.38)}
#box{display:none;position:absolute;z-index:21;left:50%;top:22%;transform:translateX(-50%);width:min(430px,calc(100% - 32px));background:#fff;border-radius:8px;padding:24px 24px 16px;box-shadow:0 8px 28px rgba(0,0,0,.3)}
#box h3{margin:0 0 12px;font:400 20px/26px "Google Sans",Roboto,Arial,sans-serif;color:#1f1f1f}
#box p{margin:0 0 14px;font:400 14px/20px Roboto,Arial,sans-serif;color:#444746}
#bi{display:none;width:100%;height:44px;border:1px solid #747775;border-radius:4px;padding:0 12px;font:400 16px Roboto,Arial,sans-serif;color:#1f1f1f;background:#fff;outline:none;margin-bottom:14px}
#bi:focus{border:2px solid #0b57d0;padding:0 11px}
.bb{display:flex;justify-content:flex-end;gap:8px}
.bb button{height:36px;padding:0 20px;border-radius:18px;font:500 14px "Google Sans",Roboto,Arial,sans-serif;color:#0b57d0}
.bb #bo{background:#0b57d0;color:#fff}

#hubwin{display:none;position:absolute;z-index:15;left:50%;top:50%;transform:translate(-50%,-50%);width:min(1100px,calc(100% - 16px));height:min(650px,calc(100% - 16px));background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 12px 40px rgba(0,0,0,.4)}
.hbar{position:absolute;left:0;top:0;right:0;height:44px;background:#f1f3f4;display:flex;align-items:center;justify-content:space-between;padding:0 6px 0 16px;font:500 14px "Google Sans",Roboto,Arial,sans-serif;color:#202124}
#hx{width:36px;height:36px;border-radius:50%;font-size:24px;line-height:36px;color:#444746}
#hbody{position:absolute;left:0;right:0;top:44px;bottom:0;background:#121214}
#hbody iframe{display:block;width:100%;height:100%;border:0;background:#121214}
body.fs #dh,body.fs #menus,body.fs #tw,body.fs #page,body.fs #saf{display:none}
body.fs #hubwin{left:0;top:0;width:100%;height:100%;transform:none;border-radius:0;box-shadow:none}
body.fs .hbar{display:none}
body.fs #hbody{top:0}

/* ---- Safari ---- */
#saf{flex:none;background:var(--sbg);border-top:.5px solid var(--sline);padding-bottom:var(--sab,0px);font-family:-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif;color:var(--stext);-webkit-user-select:none;user-select:none}
.pill{position:relative;margin:8px 12px 2px;height:40px;border-radius:12px;background:var(--pillbg);display:flex;align-items:center;overflow:hidden}
.pill:before{content:"";position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(0,122,255,.3);pointer-events:none}
.pill.loading:before{animation:load .9s ease-out forwards}
@keyframes load{0%{width:0;opacity:1}85%{width:100%;opacity:1}100%{width:100%;opacity:0}}
.pill>*{position:relative}
#aaBtn{flex:none;height:40px;padding:0 14px;font-size:15px;color:var(--stext)}
#aaBtn small{font-size:11px}
#urlTxt{flex:1;min-width:0;height:40px;display:flex;align-items:center;justify-content:center;gap:4px;font-size:16px;color:var(--stext)}
#urlTxt svg{fill:var(--stext);opacity:.6}
#reload{flex:none;width:44px;height:40px;display:flex;align-items:center;justify-content:center}
#reload svg{fill:none;stroke:var(--stext);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
#urlIn,#urlCancel{display:none}
.pill.edit #aaBtn,.pill.edit #urlTxt,.pill.edit #reload{display:none}
.pill.edit #urlIn{display:block;flex:1;min-width:0;height:40px;border:0;background:none;padding:0 12px;font:16px -apple-system,Arial,sans-serif;color:var(--stext);outline:none}
.pill.edit #urlCancel{display:block;flex:none;padding:0 14px;color:var(--sblue);font-size:16px}
.tb{display:flex;justify-content:space-around;align-items:center;height:44px}
.tb button{padding:8px 20px;color:var(--sblue);display:flex;align-items:center;justify-content:center}
.tb button.dim{color:var(--sdim)}
.tb svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
@media (min-width:700px){#saf{order:-1;display:flex;align-items:center;border-top:0;border-bottom:.5px solid var(--sline);padding:6px 12px}.pill{flex:1;margin:0 16px}.tb{order:-1;gap:4px;height:40px;justify-content:flex-start}.tb button{padding:8px 12px}}
#aa{display:none;position:absolute;z-index:40;left:12px;width:270px;background:var(--menubg);color:var(--stext);border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.28);font-family:-apple-system,"SF Pro Text",Arial,sans-serif;overflow:hidden}
#aa div{padding:13px 16px;font-size:17px;border-bottom:.5px solid var(--sline)}
#aa div:last-child{border-bottom:0}
#aa div:active{background:rgba(120,120,128,.2)}
#aa .dis{opacity:.35}
#aa .zoom{display:flex;justify-content:space-between;align-items:center;font-size:15px}
#aa .zoom b{font-weight:400;font-size:21px}
#aa .gap{padding:0;height:8px;background:rgba(120,120,128,.18)}
</style></head><body>
<div id="app">
<div id="view">
<header id="dh">
<svg id="logo" width="32" height="32" viewBox="0 0 24 24"><path fill="#4285f4" d="M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path fill="#a1c2fa" d="M14 2l6 6h-6z"/><path fill="#fff" d="M7 12h10v1.6H7zM7 15.4h10V17H7zM7 8.6h5v1.6H7z"/></svg>
<div id="ttl"><span id="title">Study sheet</span>
<svg width="20" height="20" viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9-4.3-4.1 5.9-.8z"/></svg>
<svg width="20" height="20" viewBox="0 0 24 24"><path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2h8a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z"/></svg>
</div>
<button id="share"><svg width="16" height="16" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>Share</button>
<span id="av">S</span>
</header>
<nav id="menus"></nav>
<div id="tw"><div id="tools">
<svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
<svg viewBox="0 0 24 24"><path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/></svg>
<svg viewBox="0 0 24 24"><path d="M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z"/></svg>
<svg viewBox="0 0 24 24"><path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z"/></svg>
<span class="sel">100%</span><span class="sel">Normal text</span><span class="sel">Arial</span><span>&minus;</span><span class="num">11</span><span>+</span><b>B</b><i>I</i><u>U</u>
</div></div>
<main id="page"><div id="sheet" contenteditable="true" spellcheck="false" autocapitalize="off"></div></main>
<div id="dd"></div>
<div id="scrim"></div>
<div id="box"><h3 id="bt"></h3><p id="bm"></p><input id="bi" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"><div class="bb"><button id="bc">Cancel</button><button id="bo">OK</button></div></div>
<section id="hubwin"><div class="hbar"><span>Study tools</span><button id="hx" aria-label="Close">&times;</button></div><div id="hbody"></div></section>
</div>
<footer id="saf">
<div class="pill" id="pill">
<button id="aaBtn"><small>A</small>A</button>
<button id="urlTxt"><svg width="11" height="13" viewBox="0 0 11 13"><path d="M2 5.5V4a3.5 3.5 0 0 1 7 0v1.5h.3c.9 0 1.7.8 1.7 1.7v3.6c0 .9-.8 1.7-1.7 1.7H1.7C.8 12.5 0 11.7 0 10.8V7.2c0-.9.8-1.7 1.7-1.7zm1.4 0h4.2V4a2.1 2.1 0 0 0-4.2 0z"/></svg><span>docs.google.com</span></button>
<input id="urlIn" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false">
<button id="urlCancel">Cancel</button>
<button id="reload" aria-label="Reload"><svg width="20" height="20" viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg></button>
</div>
<div class="tb">
<button class="dim" aria-label="Back"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
<button class="dim" aria-label="Forward"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
<button aria-label="Share"><svg viewBox="0 0 24 24"><path d="M12 15V3M8 7l4-4 4 4M7 10H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2h-1"/></svg></button>
<button aria-label="Bookmarks"><svg viewBox="0 0 24 24"><path d="M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2zM12 6v14"/></svg></button>
<button id="tabsBtn" aria-label="Tabs"><svg viewBox="0 0 24 24"><rect x="3" y="7" width="14" height="14" rx="2"/><path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2"/></svg></button>
</div>
</footer>
<div id="aa"></div>
</div>
`;

const PAGE_JS = String.raw`
(function () {
  var cfg = JSON.parse(document.getElementById('cfg').textContent);
  var HUB = JSON.parse(document.getElementById('hubdata').textContent);
  var $ = function (id) { return document.getElementById(id); };
  var RN = window.ReactNativeWebView;
  var mem = {};
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return mem[k] || null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { mem[k] = v; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { delete mem[k]; } }
  function post(m) { try { RN.postMessage(typeof m === 'string' ? m : JSON.stringify(m)); } catch (e) { /* not in the app */ } }

  if (cfg.title) { $('title').textContent = cfg.title; document.title = cfg.title; }

  /* ---------- the menu bar: the real Doc's menus, and the Study tools one that matters ---------- */
  var MENUS = {
    'File': ['New', 'Open', 'Make a copy', 'Share', 'Download', 'Print'],
    'Edit': ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select all'],
    'View': ['Mode', 'Show ruler', 'Show outline', 'Full screen'],
    'Insert': ['Image', 'Table', 'Drawing', 'Link', 'Page break'],
    'Format': ['Text', 'Paragraph styles', 'Align & indent', 'Line & paragraph spacing'],
    'Tools': ['Spelling and grammar', 'Word count', 'Voice typing', 'Preferences'],
    'Gemini': ['Help me write', 'Summarize this doc'],
    'Extensions': ['Add-ons', 'Apps Script'],
    'Help': ['Search the menus', 'Help', 'Updates'],
    'Study tools': ['Open (type the pass in a box)']
  };
  var menuNames = Object.keys(MENUS), openMenu = null;
  $('menus').innerHTML = menuNames.map(function (n) { return '<button data-m="' + n + '">' + n + '</button>'; }).join('');
  // on a narrow screen the bar scrolls sideways (like the real Doc): start at the end, where Study tools is
  $('menus').scrollLeft = 9999;
  function closeMenu() {
    $('dd').style.display = 'none'; openMenu = null;
    var on = $('menus').querySelector('.on'); if (on) on.className = '';
  }
  $('menus').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    var name = b.getAttribute('data-m');
    var was = openMenu;
    closeMenu();
    if (was === name) return;
    openMenu = name; b.className = 'on';
    var dd = $('dd');
    dd.innerHTML = MENUS[name].map(function (t, i) { return '<div data-i="' + i + '">' + t + '</div>'; }).join('');
    dd.style.display = 'block';
    var r = b.getBoundingClientRect(), vr = $('view').getBoundingClientRect();
    dd.style.left = Math.max(8, Math.min(r.left - vr.left, vr.width - dd.offsetWidth - 8)) + 'px';
    dd.style.top = (r.bottom - vr.top) + 'px';
  });
  $('dd').addEventListener('click', function (e) {
    var item = e.target.closest ? e.target.closest('div[data-i]') : null;
    var name = openMenu;
    closeMenu();
    if (item && name === 'Study tools') showBox('prompt', 'Type the pass:');
  });

  /* ---------- Docs' own prompt / alert box ---------- */
  var boxMode = null;
  function showBox(mode, msg) {
    boxMode = mode;
    $('bt').textContent = 'Study tools'; $('bm').textContent = msg;
    $('bi').style.display = mode === 'prompt' ? 'block' : 'none'; $('bc').style.display = mode === 'prompt' ? '' : 'none';
    $('bi').value = '';
    $('scrim').style.display = 'block'; $('box').style.display = 'block';
    if (mode === 'prompt') setTimeout(function () { $('bi').focus(); }, 80);
  }
  function hideBox() { $('scrim').style.display = 'none'; $('box').style.display = 'none'; $('bi').blur(); boxMode = null; }
  $('bo').onclick = function () { if (boxMode === 'prompt') { var v = $('bi').value; hideBox(); check(v); } else hideBox(); };
  $('bc').onclick = hideBox;
  $('bi').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('bo').onclick(); else if (e.key === 'Escape') hideBox(); });

  /* ---------- the pass: same rules as the real Doc's script (salted SHA-256, 5 wrong tries, 10 minute lock) ---------- */
  function check(code) {
    var now = Date.now(), until = Number(lsGet('docLockUntil') || 0);
    if (until > now) { showBox('alert', 'Too many wrong tries. Try again in ' + Math.ceil((until - now) / 60000) + ' min.'); return; }
    var ok = false;
    try { ok = sha256Hex(cfg.salt + ':' + unescape(encodeURIComponent(String(code)))) === cfg.hash; } catch (e) { ok = false; }
    if (ok) { lsDel('docFails'); lsDel('docLockUntil'); openHub(); return; }
    setTimeout(function () {
      var fails = Number(lsGet('docFails') || 0) + 1;
      if (fails >= 5) { lsSet('docLockUntil', String(Date.now() + 10 * 60000)); lsDel('docFails'); showBox('alert', 'Too many wrong tries. Locked for 10 minutes.'); }
      else { lsSet('docFails', String(fails)); var left = 5 - fails; showBox('alert', 'Wrong pass. ' + left + ' ' + (left === 1 ? 'try' : 'tries') + ' left.'); }
    }, 700);
  }

  /* ---------- the games window (the hub in an iframe) and the relay to the phone ---------- */
  var hubFrame = null;
  var OPEN = '<scr' + 'ipt>', CLOSE = '<' + '/script>';
  var SHIM = OPEN + 'window.ReactNativeWebView={postMessage:function(s){parent.postMessage({__games:s},"*")}};' + CLOSE;
  function sendHub(m) { if (hubFrame && hubFrame.contentWindow) hubFrame.contentWindow.postMessage({ __fromNative: m }, '*'); }
  function openHub() {
    $('hubwin').style.display = 'block';
    if (!hubFrame) {
      hubFrame = document.createElement('iframe');
      hubFrame.setAttribute('allow', 'autoplay; fullscreen');
      hubFrame.srcdoc = HUB.replace('<head>', '<head>' + SHIM);
      $('hbody').appendChild(hubFrame);
    }
  }
  function closeHub() { sendHub({ t: 'blur' }); $('hubwin').style.display = 'none'; }
  $('hx').onclick = closeHub;
  function applyFs(level) { document.body.className = level ? 'fs' : ''; }

  window.__fromNative = function (m) {
    if (!m) return;
    if (m.t === 'insets') { document.documentElement.style.setProperty('--sab', (Number(m.bottom) || 0) + 'px'); return; }
    if (m.t === 'blur') { closeMenu(); }
    sendHub(m);
  };
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.__fromNative) { window.__fromNative(d.__fromNative); return; }
    if (typeof d.__games === 'string' && hubFrame && e.source === hubFrame.contentWindow) {
      try { var m = JSON.parse(d.__games); if (m && m.t === 'fs') applyFs(m.level); } catch (x) { /* not JSON */ }
      post(d.__games);
    }
  });

  /* ---------- Safari ---------- */
  var pill = $('pill');
  $('urlTxt').onclick = function () {
    pill.className = 'pill edit'; $('urlIn').value = cfg.url || 'https://docs.google.com/document';
    setTimeout(function () { $('urlIn').focus(); $('urlIn').select(); }, 40);
  };
  function endEdit() { pill.className = 'pill'; $('urlIn').blur(); }
  $('urlCancel').onclick = endEdit;
  $('urlIn').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === 'Escape') endEdit(); });
  $('reload').onclick = function () {
    hideBox(); closeMenu(); closeAa();
    if ($('hubwin').style.display === 'block') closeHub();
    pill.classList.remove('loading'); void pill.offsetWidth; pill.classList.add('loading');
    setTimeout(function () { pill.classList.remove('loading'); }, 950);
  };
  $('tabsBtn').onclick = function () { post({ t: 'leave' }); };

  var AA = ['<div class="zoom"><b>A</b><span>100%</span><b>A</b></div>', '<div class="gap"></div>', '<div>Hide Toolbar</div>', '<div>Request Desktop Website</div>', '<div>Website Settings</div>', '<div class="dis">Show Reader</div>', '<div class="gap"></div>', '<div id="aaRegular">Switch to regular view</div>'];
  function closeAa() { $('aa').style.display = 'none'; }
  $('aaBtn').onclick = function (e) {
    e.stopPropagation();
    var aa = $('aa');
    if (aa.style.display === 'block') { closeAa(); return; }
    aa.innerHTML = AA.join(''); aa.style.display = 'block';
    var r = $('saf').getBoundingClientRect();
    if (r.top < window.innerHeight / 2) { aa.style.top = (r.bottom + 8) + 'px'; aa.style.bottom = 'auto'; }
    else { aa.style.bottom = (window.innerHeight - r.top + 8) + 'px'; aa.style.top = 'auto'; }
    var reg = $('aaRegular');
    reg.onclick = function () { closeAa(); post({ t: 'look', look: 'regular' }); };
  };
  document.addEventListener('click', function (e) {
    if (!(e.target.closest && (e.target.closest('#dd') || e.target.closest('#menus')))) closeMenu();
    if (!(e.target.closest && e.target.closest('#aa'))) closeAa();
  });
})();
`;

// Values go into the page as JSON in a script tag: "<" and the two line-separator characters are written as escapes so nothing
// in them (not even "</script>" inside the hub page) can end the tag or break a script.
const BS = String.fromCharCode(92);
const embed = (value) => JSON.stringify(value)
  .split('<').join(BS + 'u003c')
  .split(String.fromCharCode(0x2028)).join(BS + 'u2028')
  .split(String.fromCharCode(0x2029)).join(BS + 'u2029');

export function docPageHtml({ hubHtml, salt, hash, url, title }) {
  return HEAD
    + '<script type="application/json" id="cfg">' + embed({ salt, hash, url: url || '', title: title || 'Study sheet' }) + '</script>\n'
    + '<script type="application/json" id="hubdata">' + embed(hubHtml) + '</script>\n'
    + '<script>' + SHA256_SRC + PAGE_JS + '</script>\n</body></html>';
}
