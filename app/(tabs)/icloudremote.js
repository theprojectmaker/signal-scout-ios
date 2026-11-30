import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  View, Text, Pressable, TextInput, ScrollView, StyleSheet, Image, PanResponder, Modal,
  KeyboardAvoidingView, Platform, ActivityIndicator, useWindowDimensions, Animated,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import Svg, { Path } from 'react-native-svg';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Updates from 'expo-updates';
import { useTheme } from '../../components/theme';
import { useICloudRemote, newRoom } from '../../components/icloudClient';
import { hasAssetTest, nativeAssetWriteTest, nativeStringWriteTest } from '../../components/icloudNative';
import TurboCanvas from '../../components/TurboCanvas';
import VideoCanvas from '../../components/VideoCanvas';

// Captures the ckWebAuthToken whether CloudKit returns it in the URL or via postMessage.
const CAPTURE_JS = `(function(){
  function grab(h){ var m=(h||'').match(/[?&#]ckWebAuthToken=([^&#]+)/); if(m){ window.ReactNativeWebView.postMessage(JSON.stringify({t:'cwt',v:decodeURIComponent(m[1])})); return true; } return false; }
  grab(location.href);
  window.addEventListener('message', function(ev){ try{ var d=typeof ev.data==='string'?JSON.parse(ev.data):ev.data; if(d&&d.ckWebAuthToken){ window.ReactNativeWebView.postMessage(JSON.stringify({t:'cwt',v:d.ckWebAuthToken})); } }catch(e){} });
}()); true;`;
function tokenFromUrl(u) { const m = (u || '').match(/[?&#]ckWebAuthToken=([^&#]+)/); return m ? decodeURIComponent(m[1]) : null; }

// Keys grouped for the panel: [label, name the PC agent understands]. Combos follow the proven
// CTRL+C / ALTTAB patterns; the bridge upper-cases anything it doesn't alias, so new keys pass through.
const KEY_GROUPS = [
  ['Basics', [['Enter', 'ENTER'], ['Backspace', 'BACKSPACE'], ['Tab', 'TAB'], ['Esc', 'ESC'], ['Delete', 'DELETE'], ['Space', 'SPACE']]],
  ['Arrows & nav', [['↑', 'UP'], ['↓', 'DOWN'], ['←', 'LEFT'], ['→', 'RIGHT'], ['Home', 'HOME'], ['End', 'END'], ['PgUp', 'PAGEUP'], ['PgDn', 'PAGEDOWN']]],
  ['Edit', [['Ctrl+C', 'CTRL+C'], ['Ctrl+V', 'CTRL+V'], ['Ctrl+X', 'CTRL+X'], ['Ctrl+Z', 'CTRL+Z'], ['Ctrl+Y', 'CTRL+Y'], ['Ctrl+A', 'CTRL+A'], ['Ctrl+S', 'CTRL+S'], ['Ctrl+F', 'CTRL+F']]],
  ['Windows', [['Win', 'WIN'], ['Win+D', 'WIN+D'], ['Win+E', 'WIN+E'], ['Win+L', 'WIN+L'], ['Alt+Tab', 'ALTTAB'], ['Alt+F4', 'ALT+F4'], ['Task Mgr', 'TASKMGR'], ['PrtSc', 'PRINTSCREEN']]],
  ['Function', [['F2', 'F2'], ['F3', 'F3'], ['F5', 'F5'], ['F11', 'F11'], ['F12', 'F12']]],
];
const NAMES = { click: 'Click', dblclick: 'Double-click', rightclick: 'Right-click', move: 'Move', up: 'Drag', wheel: 'Scroll', type: 'Typing', key: 'Key', shot: 'Refresh', quality: 'Quality' };
const PIC_LABEL = { fast: 'Fast (fastest)', clear: 'Clear (sharper)', text: 'Text (crisp code)' };
const TQ_LABEL = { 0: 'Best (adapts to the link)', 2: 'Smooth (smaller, steadier)', 4: 'Fastest (smallest)' };
const MARK_COLOR = { sending: '#0A84FF', sent: '#FF9F0A', unconfirmed: '#FF9F0A', done: '#30D158', failed: '#FF453B', timeout: '#FF453B' };

// Clean line icons (24×24, stroke) — replaces every emoji so the UI reads like a real remote-desktop app,
// not a panel of emoji. Each entry is one or more SVG path `d` strings, stroked (not filled).
const ICONS = {
  monitor: ['M3 5h18v11H3z', 'M9 20h6', 'M12 16v4'],
  bolt: ['M13 3 4 14h6l-1 7 9-11h-6z'],
  film: ['M4 4h16v16H4z', 'M4 9h16', 'M4 15h16', 'M9 4v16', 'M15 4v16'],
  globe: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c2.5 2.5 2.5 15 0 18', 'M12 3c-2.5 2.5-2.5 15 0 18'],
  keyboard: ['M3 6h18v12H3z', 'M7 10h.01', 'M11 10h.01', 'M15 10h.01', 'M7 14h10'],
  cursor: ['M5 3l5 16 2-6 6-2z'],
  hand: ['M8 11V5a1.5 1.5 0 0 1 3 0v5', 'M11 10V4a1.5 1.5 0 0 1 3 0v6', 'M14 10V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.5-2L5 15a1.5 1.5 0 0 1 2.3-1.9L8 14'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  dots: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  screens: ['M3 5h12v9H3z', 'M9 18h4', 'M17 9h4v8h-6v-5'],
  refresh: ['M20 11a8 8 0 1 0-1 5', 'M20 5v6h-6'],
  send: ['M4 12l16-7-7 16-2-7z'],
  enter: ['M20 6v5a3 3 0 0 1-3 3H5', 'M9 10l-4 4 4 4'],
  back: ['M11 7l-5 5 5 5', 'M6 12h11a3 3 0 0 0 0-6h-2'],
  backspace: ['M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9L2 12z', 'M17 9l-5 6', 'M12 9l5 6'],
  chevL: ['M15 6l-6 6 6 6'],
  chevR: ['M9 6l6 6-6 6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19 12a7 7 0 0 0-.1-1l2-1.6-2-3.4-2.3 1a7 7 0 0 0-1.7-1L16.5 3h-4l-.4 2.4a7 7 0 0 0-1.7 1l-2.3-1-2 3.4 2 1.6a7 7 0 0 0 0 2l-2 1.6 2 3.4 2.3-1a7 7 0 0 0 1.7 1l.4 2.4h4l.4-2.4a7 7 0 0 0 1.7-1l2.3 1 2-3.4-2-1.6a7 7 0 0 0 .1-1z'],
  check: ['M5 13l4 4 10-11'],
};
function Ico({ name, size = 20, color = '#fff', sw = 2 }) {
  const paths = ICONS[name] || [];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {paths.map((d, i) => <Path key={i} d={d} stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />)}
    </Svg>
  );
}
const MODE_ICON = { computer: 'monitor', turbo: 'bolt', video: 'film', hybrid: 'bolt', super: 'film', web: 'globe' };
const shortErr = (s) => String(s || '').replace(/^CloudKit \d+:\s*/, '').slice(0, 70);
const MAX_ZOOM = 6;

export default function ICloudRemoteScreen() {
  const t = useTheme();
  const s = styles(t);
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const [mode, setMode] = useState('computer');   // 'computer' = your PC (classic) · 'turbo' = your PC (delta-tile engine, beta) · 'web' = the iCloud web browser (room WEB)
  // All three ride CloudKit. Computer and Turbo are the SAME room (your PC) read two different ways; Web is the
  // browser agent's room. Switching Computer <-> Turbo keeps the connection and just swaps the reader.
  const [webVideoOn, setWebVideoOn] = useState(false);   // Web mode: H.264 video player (option) vs default screenshots
  const r = useICloudRemote(mode === 'web' ? 'WEB' : null, true, mode === 'turbo', mode === 'video' || mode === 'hybrid' || (mode === 'web' && webVideoOn), mode === 'hybrid', mode === 'super');
  const isTurbo = mode === 'turbo';
  const isHybrid = mode === 'hybrid';                    // Video (smooth motion) + Turbo sharp stills painted over it
  const isSuper = mode === 'super';                      // a SECOND, isolated CloudKit container dedicated to 1080p/15fps
  const isVideo = mode === 'video' || isHybrid;
  const webVid = mode === 'web' && webVideoOn;           // showing the H.264 player inside Web mode
  const usingVideo = isVideo || webVid || isSuper;
  const [vidPlaying, setVidPlaying] = useState(false);
  const onVidStat = useCallback((m) => {
    if (m.t === 'playing') setVidPlaying(true);
    else if (m.t === 'err' || m.t === 'boot') { if (m.t === 'err' && m.m) r.pushLog && r.pushLog('error', 'video player: ' + m.m); }
  }, [r]);
  const [boxDim, setBoxDim] = useState({ w: 0, h: 0 });   // layout size as STATE so rotating the iPad redraws the Turbo canvas

  const [menuOpen, setMenuOpen] = useState(false);
  const [kbOpen, setKbOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [screenPickOpen, setScreenPickOpen] = useState(false);
  const [barText, setBarText] = useState('');
  const [typed, setTyped] = useState('');
  const [dragMode, setDragMode] = useState(false);
  const [picMode, setPicMode] = useState('fast');   // fast | clear | text (PC picture quality)
  const [precision, setPrecision] = useState(false);   // trackpad-style fine movement (opt-in)
  const precisionRef = useRef(false);
  useEffect(() => { precisionRef.current = precision; }, [precision]);
  const [modePickOpen, setModePickOpen] = useState(false);
  const [webUrl, setWebUrl] = useState('');
  const [topOpen, setTopOpen] = useState(false);   // top bar collapses to a dot; tap to expand

  // ---------- Chrome Remote Desktop-style immersive canvas ----------
  // The picture fills the whole screen; a top status pill and a bottom control pill float over it and
  // fade to a translucent ghost after a few seconds idle (never fully gone, so they're always findable),
  // coming back to full opacity the instant you touch the screen or press anything in them.
  const chromeOpacity = useRef(new Animated.Value(1)).current;
  const hideTimerRef = useRef(null);
  const showChrome = useCallback(() => {
    clearTimeout(hideTimerRef.current);
    Animated.timing(chromeOpacity, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    hideTimerRef.current = setTimeout(() => {
      Animated.timing(chromeOpacity, { toValue: 0.34, duration: 450, useNativeDriver: true }).start();   // stays clearly findable when idle
    }, 3600);
  }, [chromeOpacity]);
  useEffect(() => { showChrome(); return () => clearTimeout(hideTimerRef.current); }, [showChrome]);

  // ---------- zoom / pan ----------
  const box = useRef({ w: 1, h: 1 });
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const offRef = useRef({ x: 0, y: 0 });
  const applyZP = useCallback((z, x, y) => {
    const bw = box.current.w, bh = box.current.h;
    const zz = Math.max(1, Math.min(MAX_ZOOM, z));
    const mx = ((zz - 1) * bw) / 2, my = ((zz - 1) * bh) / 2;   // keep the picture from leaving the view
    const cx = Math.max(-mx, Math.min(mx, x)), cy = Math.max(-my, Math.min(my, y));
    zoomRef.current = zz; offRef.current = { x: cx, y: cy };
    setZoom(zz); setOff({ x: cx, y: cy });
  }, []);
  const zoomBy = useCallback((k) => {
    const z0 = zoomRef.current, z1 = Math.max(1, Math.min(MAX_ZOOM, z0 * k));
    const f = z1 / z0;
    applyZP(z1, offRef.current.x * f, offRef.current.y * f);   // zoom about the centre
  }, [applyZP]);

  // ---------- live refs for the (once-created) PanResponder ----------
  const frameRef = useRef(null);
  const sendRef = useRef(r.sendCmd);
  const dragModeRef = useRef(false);
  useEffect(() => { frameRef.current = r.frame; }, [r.frame]);
  useEffect(() => { sendRef.current = r.sendCmd; }, [r.sendCmd]);
  useEffect(() => { dragModeRef.current = dragMode; }, [dragMode]);
  const webRef = useRef(false);
  useEffect(() => { webRef.current = mode === 'web'; }, [mode]);   // web mode = touch-browser gestures
  // (auto-connect on open is handled inside the useICloudRemote hook)

  // box point → PC pixel, undoing zoom/pan then the letterbox
  const mapPt = useCallback((lx, ly) => {
    const f = frameRef.current;
    if (!f || !f.w || !f.h) return null;
    const bw = box.current.w, bh = box.current.h;
    const z = zoomRef.current, o = offRef.current;
    const cx = bw / 2, cy = bh / 2;
    const ix = cx + (lx - cx - o.x) / z, iy = cy + (ly - cy - o.y) / z;
    const scale = Math.min(bw / f.w, bh / f.h);
    const dw = f.w * scale, dh = f.h * scale;
    const ox = (bw - dw) / 2, oy = (bh - dh) / 2;
    const x = Math.round((ix - ox) / scale), y = Math.round((iy - oy) / scale);
    return { x: Math.max(0, Math.min(f.w, x)), y: Math.max(0, Math.min(f.h, y)) };
  }, []);

  // ---------- "did it go through?" feedback ----------
  // Each action becomes a ticket: sending (writing to iCloud) → sent (in iCloud, PC hasn't run it)
  // → done (the PC's receipt says it ran it) | failed | timeout | unconfirmed (old bridge).
  const [marks, setMarks] = useState([]);
  const marksRef = useRef([]);
  const markId = useRef(0);
  const inflight = useRef(0);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  // where the PC's mouse is headed, in PC pixels. It follows the finger INSTANTLY (no iCloud delay),
  // so you always see where the mouse will go; the real one catches up about a second later.
  const [cursor, setCursor] = useState(null);
  const cursorRef = useRef(null);
  useEffect(() => { cursorRef.current = cursor; }, [cursor]);

  const commit = useCallback(() => setMarks(marksRef.current.slice()), []);
  const showToast = useCallback((text, tone) => {
    setToast({ text, tone });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3600);
  }, []);
  const patchMark = useCallback((id, patch) => {
    marksRef.current = marksRef.current.map((m) => (m.id === id ? { ...m, ...patch } : m));
    commit();
  }, [commit]);

  // fire(kind, extra, at, opts): send a command with feedback. `at` = {x,y} in box coords for the ring.
  const fire = useCallback((kind, extra, at, opts = {}) => {
    const id = ++markId.current;
    const name = opts.label || NAMES[kind] || kind;
    marksRef.current = [...marksRef.current.slice(-9), {
      id, kind, name, x: at ? at.x : null, y: at ? at.y : null,
      state: 'sending', t0: Date.now(), seq: 0, quiet: !!opts.quiet,
    }];
    commit();
    inflight.current++;
    Promise.resolve(sendRef.current(kind, extra)).then((res) => {
      inflight.current = Math.max(0, inflight.current - 1);
      if (res && res.ok) {
        patchMark(id, { state: 'sent', seq: res.seq, tSent: Date.now() });
        if (!opts.quiet) showToast(`${name} sent — waiting for the PC…`, 'wait');
      } else {
        patchMark(id, { state: 'failed', tDone: Date.now() });
        showToast(`✗ ${name} NOT sent${res && res.error ? ': ' + shortErr(res.error) : ''}`, 'bad');
      }
    }).catch(() => { inflight.current = Math.max(0, inflight.current - 1); });
  }, [commit, patchMark, showToast]);

  // fire-and-forget send with no ticket (cursor streaming); still counted for back-pressure
  const rawSend = useCallback((kind, extra) => {
    inflight.current++;
    Promise.resolve(sendRef.current(kind, extra)).finally(() => { inflight.current = Math.max(0, inflight.current - 1); });
  }, []);

  // Network diagnostic (2026-11-28 relay-quality brief, Goal 2): run THIS from the restricted
  // Wi-Fi. It times a CKAsset write against a plain-string-field write of the identical ~2MB
  // payload — CloudKit's own transport, nothing added — so you can tell whether the current
  // ~100-220KB/s ceiling is base64-field overhead (CKAsset noticeably faster → worth migrating
  // frames/video to it) or the network throttling ALL Apple traffic regardless (CKAsset about the
  // same → the ceiling is real and not beatable). Needs a build with the native test functions.
  const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const runNetworkTest = useCallback(async () => {
    if (!hasAssetTest) { showToast('This build is missing the network-test code — rebuild first', 'bad'); return; }
    const BYTES = 2 * 1024 * 1024;
    const chars = Math.ceil(BYTES / 3) * 4;   // base64: 4 chars encode 3 bytes
    let s = '';
    for (let i = 0; i < chars; i++) s += BASE64_CHARS[(Math.random() * 64) | 0];
    while (s.length % 4) s += '=';
    showToast('Running network test (~2MB each way)…', 'wait');
    // fixed names, overwritten every run (same forceReplace-by-name design as everything else here) —
    // this never grows CloudKit storage no matter how many times you run it
    try {
      const assetMs = await nativeAssetWriteTest('nettest-asset', s);
      const strMs = await nativeStringWriteTest('nettest-string', s);
      const kbs = (ms) => Math.round((BYTES / 1024) / (ms / 1000));
      const msg = `CKAsset: ${Math.round(assetMs)}ms (${kbs(assetMs)} KB/s) · String field: ${Math.round(strMs)}ms (${kbs(strMs)} KB/s)`;
      showToast(msg, 'ok');
      r.pushLog && r.pushLog('ok', 'network test — ' + msg);
    } catch (e) {
      showToast('Network test failed: ' + (e.message || e), 'bad');
      r.pushLog && r.pushLog('error', 'network test failed: ' + (e.message || e));
    }
  }, [showToast, r]);

  // settle tickets against the PC's receipts, time out the silent ones, clear the faded ones
  const settle = useCallback(() => {
    const f = frameRef.current;
    const ack = f && f.ack > 0 ? f.ack : 0;
    const now = Date.now();
    let changed = false;
    const next = marksRef.current.map((m) => {
      if (m.state === 'sending' && now - m.t0 > 20000) {
        changed = true; showToast(`✗ ${m.name} timed out before reaching iCloud`, 'bad');
        return { ...m, state: 'failed', tDone: now };
      }
      if (m.state === 'sent') {
        if (ack && m.seq && ack >= m.seq) {
          changed = true;
          if (!m.quiet) showToast(`✓ ${m.name} done on the PC · ${((now - m.t0) / 1000).toFixed(1)}s`, 'ok');
          return { ...m, state: 'done', tDone: now };
        }
        const age = now - (m.tSent || m.t0);
        if (ack && age > 15000) {
          changed = true; showToast(`✗ ${m.name}: no reply from the PC — is the bridge running?`, 'bad');
          return { ...m, state: 'timeout', tDone: now };
        }
        if (!ack && age > 3500) {
          changed = true; if (!m.quiet) showToast(`${m.name} sent — this bridge can’t confirm (update it)`, 'wait');
          return { ...m, state: 'unconfirmed', tDone: now };
        }
      }
      return m;
    }).filter((m) => !m.tDone || now - m.tDone < (m.state === 'done' ? 1300 : 2600));
    if (changed || next.length !== marksRef.current.length) { marksRef.current = next; commit(); }
    else marksRef.current = next;
  }, [commit, showToast]);

  useEffect(() => { settle(); }, [r.frame, settle]);          // a new frame may carry a receipt
  // live fps estimate from frame arrivals over the last ~2s (shown in the status line)
  const fpsRef = useRef([]);
  useEffect(() => {
    if (!r.frame || r.frame.cached) return;
    const now = Date.now();
    fpsRef.current = [...fpsRef.current.filter((x) => now - x < 2000), now];
  }, [r.frame]);
  const fps = fpsRef.current.length >= 3 ? Math.round(fpsRef.current.length / 2) : 0;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!r.connected) return undefined;
    const id = setInterval(() => { setTick((n) => n + 1); settle(); }, 500);
    return () => clearInterval(id);
  }, [r.connected, settle]);

  // ---------- touch: finger follows mouse · tap clicks · hold right-clicks · pinch zooms ----------
  const g = useRef({}).current;
  const dist = (a, b) => Math.hypot(a.locationX - b.locationX, a.locationY - b.locationY) || 1;
  const startPinch = (ts) => {
    clearTimeout(g.longTimer);
    if (g.tracking && dragModeRef.current) rawSend('up', {});   // never leave the button held
    g.tracking = false; g.multi = true;
    const a = ts[0], b = ts[1];
    const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
    const cx = box.current.w / 2, cy = box.current.h / 2;
    const z0 = zoomRef.current, o = offRef.current;
    g.pinch = { d0: dist(a, b), z0, ax: cx + (mx - cx - o.x) / z0, ay: cy + (my - cy - o.y) / z0 };
  };
  const updatePinch = (ts) => {
    const a = ts[0], b = ts[1], p = g.pinch;
    const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
    const cx = box.current.w / 2, cy = box.current.h / 2;
    const z = Math.max(1, Math.min(MAX_ZOOM, (p.z0 * dist(a, b)) / p.d0));
    // keep the picture point under the fingers' midpoint fixed while zooming/panning
    applyZP(z, mx - cx - z * (p.ax - cx), my - cy - z * (p.ay - cy));
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        showChrome();
        const ts = e.nativeEvent.touches;
        g.moved = false; g.tracking = false; g.longFired = false; g.pinch = null; g.multi = false; g.last = null; g.webDragged = false;
        if (ts && ts.length >= 2) { startPinch(ts); return; }
        const { locationX: lx, locationY: ly } = e.nativeEvent;
        g.start = { lx, ly };
        g.longTimer = setTimeout(() => {
          if (g.moved || g.multi) return;
          const p = mapPt(lx, ly);
          if (p) { g.longFired = true; setCursor(p); fire('rightclick', p, { x: lx, y: ly }); }
        }, 450);
      },
      onPanResponderMove: (e, gs) => {
        const ts = e.nativeEvent.touches;
        if (ts && ts.length >= 2) { if (!g.pinch) startPinch(ts); else updatePinch(ts); return; }
        if (g.multi) return;                       // a pinch just ended — wait for a fresh touch
        if (webRef.current) {                       // WEB: a drag scrolls the page; a tap (on release) clicks
          const { locationX: wx, locationY: wy } = e.nativeEvent;
          if (!g.tracking) {
            if (Math.abs(gs.dx) < 12 && Math.abs(gs.dy) < 12) return;   // small jitter stays a tap
            g.tracking = true; g.webDragged = true; clearTimeout(g.longTimer);
            g.lastDragX = g.start.lx; g.lastDragY = g.start.ly;
          }
          const f = frameRef.current; if (!f) return;
          const scale = Math.min(box.current.w / f.w, box.current.h / f.h) || 1;
          const dY = wy - g.lastDragY, dX = wx - g.lastDragX;
          if ((Math.abs(dY) >= 6 || Math.abs(dX) >= 6) && inflight.current <= 3) {
            g.lastDragX = wx; g.lastDragY = wy;
            rawSend('wheel', { dy: Math.round(-(dY / scale)), dx: Math.round(-(dX / scale)) });   // natural scroll
          }
          return;
        }
        const { locationX: lx, locationY: ly } = e.nativeEvent;
        if (!g.tracking) {
          if (Math.abs(gs.dx) < 8 && Math.abs(gs.dy) < 8) return;
          g.moved = true; g.tracking = true; clearTimeout(g.longTimer);
          if (precisionRef.current) {              // trackpad mode: carry the cursor from where it is
            g.precPos = cursorRef.current || mapPt(g.start.lx, g.start.ly);
            g.precPrev = { lx, ly };
          }
          if (dragModeRef.current) {               // drag mode: grab at the start point, then carry it
            const p0 = precisionRef.current ? g.precPos : mapPt(g.start.lx, g.start.ly);
            if (p0) { rawSend('move', p0); rawSend('down', {}); }
          }
        }
        const p = mapPt(lx, ly);
        if (!p) return;
        let target = p;
        if (precisionRef.current && g.precPos && g.precPrev) {
          const pPrev = mapPt(g.precPrev.lx, g.precPrev.ly);
          const f = frameRef.current;
          if (pPrev && f) {
            const GAIN = 2.6;                        // finger travels 2.6× the mouse → fine, steady control
            const nx = Math.max(0, Math.min(f.w, g.precPos.x + (p.x - pPrev.x) / GAIN));
            const ny = Math.max(0, Math.min(f.h, g.precPos.y + (p.y - pPrev.y) / GAIN));
            target = { x: Math.round(nx), y: Math.round(ny) };
            g.precPos = target; g.precPrev = { lx, ly };
          }
        }
        setCursor(target);                           // the on-screen pointer follows with zero lag
        // the real mouse follows too — throttled, because every move is an iCloud write
        const now = Date.now(), L = g.last;
        if (L && (now - L.t < 300 || Math.hypot(lx - L.lx, ly - L.ly) < 4)) return;
        if (inflight.current > 4) return;          // back-pressure: don't pile up behind a slow link
        g.last = { t: now, lx, ly };
        rawSend('move', target);
      },
      onPanResponderRelease: (e) => {
        clearTimeout(g.longTimer);
        const { locationX: lx, locationY: ly } = e.nativeEvent;
        if (g.multi) { g.pinch = null; g.multi = false; return; }
        if (webRef.current) {                       // WEB: a drag was a scroll; anything else is a click
          if (g.longFired) { g.tracking = false; g.webDragged = false; return; }
          if (g.webDragged || g.tracking) { g.tracking = false; g.webDragged = false; return; }
          const p = mapPt(g.start.lx, g.start.ly);
          if (!p) return;
          setCursor(p);
          const now = Date.now(), lt = g.lastTap, at = { x: g.start.lx, y: g.start.ly };
          if (lt && now - lt.t < 320 && Math.hypot(g.start.lx - lt.lx, g.start.ly - lt.ly) < 30) {
            g.lastTap = null; fire('dblclick', p, at, { label: 'Double-click' });
          } else {
            g.lastTap = { t: now, lx: g.start.lx, ly: g.start.ly }; fire('click', p, at);
          }
          return;
        }
        if (g.tracking) {
          const p = (precisionRef.current && g.precPos) ? g.precPos : mapPt(lx, ly);
          if (dragModeRef.current) {
            if (p) rawSend('move', { ...p });
            fire('up', {}, { x: lx, y: ly }, { label: 'Drag' });
          } else if (p) {
            fire('move', { ...p, final: true }, { x: lx, y: ly }, { label: 'Move', quiet: true });
          }
          if (p) setCursor(p);
          g.tracking = false; g.precPos = null; g.precPrev = null;
          return;
        }
        if (g.longFired) return;                   // right-click already sent
        // a tap: in precision mode it clicks where the cursor already sits (trackpad-style); otherwise
        // where you tapped. Two quick taps in the same place = a real double-click (one PC command).
        const p = (precisionRef.current && cursorRef.current) ? cursorRef.current : mapPt(g.start.lx, g.start.ly);
        if (!p) return;
        setCursor(p);
        const now = Date.now(), lt = g.lastTap, at = { x: g.start.lx, y: g.start.ly };
        if (lt && now - lt.t < 320 && Math.hypot(g.start.lx - lt.lx, g.start.ly - lt.ly) < 30) {
          g.lastTap = null;
          fire('dblclick', p, at, { label: 'Double-click' });
        } else {
          g.lastTap = { t: now, lx: g.start.lx, ly: g.start.ly };
          fire('click', p, at);
        }
      },
      onPanResponderTerminate: () => {
        clearTimeout(g.longTimer);
        if (g.tracking && dragModeRef.current) rawSend('up', {});
        g.tracking = false; g.multi = false; g.pinch = null; g.precPos = null; g.precPrev = null; g.webDragged = false;
      },
    })
  ).current;

  // PC pixel → position on screen (through the letterbox, then the current zoom/pan)
  const curScreen = (() => {
    const f = r.frame;
    if (!cursor || !f || !f.w || !f.h) return null;
    const bw = box.current.w, bh = box.current.h;
    const scale = Math.min(bw / f.w, bh / f.h);
    const ix = (bw - f.w * scale) / 2 + cursor.x * scale;
    const iy = (bh - f.h * scale) / 2 + cursor.y * scale;
    const cx = bw / 2, cy = bh / 2;
    return { x: cx + off.x + zoom * (ix - cx), y: cy + off.y + zoom * (iy - cy) };
  })();

  const needsSetup = !r.cfg.container || !r.cfg.room || (!r.native && !r.cfg.token);
  const errish = /error|fail|401|403|AUTHENTICATION|unauthenticated|CloudKit \d/i.test(r.status || '');
  // A cached frame (shown instantly on reopen, before the stream resumes) isn't "stale" — it's the
  // last screen while we reconnect. Only live frames get an age / stale check.
  const turboLive = isTurbo && !!(r.turboView && r.turboView.base);
  const cachedOnly = !!(r.frame && r.frame.cached) && !turboLive && !usingVideo;
  // isSuper reads a fully separate container/channel, so it gets its own sink + info, never the main video's.
  const activeVideoInfo = isSuper ? r.superInfo : r.videoInfo;
  const activeVideoSinkRef = isSuper ? r.superSinkRef : r.videoSinkRef;
  // Turbo/Video are index-driven, so "age" there = how long since the PC's index last answered.
  const frameAgeS = usingVideo
    ? (activeVideoInfo && activeVideoInfo.aliveAt ? Math.max(0, Math.round((Date.now() - activeVideoInfo.aliveAt) / 1000)) : null)
    : isTurbo
    ? (turboLive && r.turboInfo.aliveAt ? Math.max(0, Math.round((Date.now() - r.turboInfo.aliveAt) / 1000)) : null)
    : (r.frame && !cachedOnly ? Math.max(0, Math.round((Date.now() - (r.frame.rxAt || r.frame.ts)) / 1000)) : null);
  const stale = frameAgeS != null && frameAgeS > 40;
  const live = r.connected && !!r.frame && !errish && !stale;
  const dotColor = errish ? t.red : live ? t.green : r.connected ? '#FF9F0A' : t.label3;

  const doMenu = (fn) => () => { setMenuOpen(false); setTimeout(fn, 60); };
  // Super has no 'vr' command (no RCCmd ring on its container at all) — the flag's `restart` counter
  // carries the same meaning: any new number tells the PC agent to force a fresh keyframe + re-sent init.
  const restartSuper = useCallback(() => {
    if (!r.sendSuperFlag) return;
    r.sendSuperFlag(true, r.cfg.superQ || 0, 'full', true);
    showToast('Restarting Super…', 'wait');
  }, [r, showToast]);
  const sendType = (enter) => {
    if (typed) fire('type', { text: typed }, null, { label: 'Typing' });
    if (enter) fire('key', { text: 'ENTER' }, null, { label: 'Enter' });
    setTyped('');
  };

  const videoLive = usingVideo && r.connected && vidPlaying;
  useEffect(() => { if (!usingVideo) setVidPlaying(false); }, [usingVideo]);
  const title = mode === 'web' ? 'Web browser' : isSuper ? 'Super' : isHybrid ? 'Hybrid β' : isVideo ? 'Video β' : isTurbo ? 'Turbo β' : (r.native ? 'iCloud Remote' : 'iCloud Remote · web');
  const sub = usingVideo
    ? (!r.connected ? 'not connected' : videoLive ? (stale ? `no link for ${frameAgeS}s — check the PC bridge` : `Live · video · ${activeVideoInfo.kbs} KB/s`) : (errish ? 'can’t reach CloudKit' : 'starting video…'))
    : cachedOnly
    ? (r.connected ? 'reconnecting…' : 'tap to resume')
    : (isTurbo && turboLive)
    ? (stale ? `no link for ${frameAgeS}s — check the PC bridge` : `Live · ${r.turboInfo.fps} fps · ${r.turboInfo.kbs} KB/s`)
    : r.frame
    ? (stale ? `frozen ${frameAgeS}s — check the PC bridge` : (frameAgeS <= 2 ? (fps >= 2 ? `Live · ${fps} fps` : 'Live') : `Live · ${frameAgeS}s`))
    : r.connected ? (errish ? 'can’t reach CloudKit' : 'waiting for your PC…') : 'not connected';

  const modeLabel = { computer: 'Computer', turbo: 'Turbo', video: 'Video', hybrid: 'Hybrid', super: 'Super', web: 'Web' }[mode];

  return (
    <View style={s.safe}>
      <View
        style={s.screenWrap}
        onLayout={(e) => { const w = e.nativeEvent.layout.width, h = e.nativeEvent.layout.height; box.current = { w, h }; setBoxDim({ w, h }); }}
        {...pan.panHandlers}
      >
        {usingVideo && r.connected ? (
          <>
            <View style={[StyleSheet.absoluteFill, { transform: [{ translateX: off.x }, { translateY: off.y }, { scale: zoom }] }]} pointerEvents="none">
              <VideoCanvas sinkRef={activeVideoSinkRef} onStat={onVidStat} />
              {isHybrid && videoLive && r.turboView && r.turboView.base ? <TurboCanvas view={r.turboView} boxW={boxDim.w} boxH={boxDim.h} /> : null}
            </View>
            {!videoLive ? (
              <View style={s.center} pointerEvents="none">
                <ActivityIndicator color="#8a8a8a" />
                <Text style={s.emptyTitle}>Starting video…</Text>
                <Text style={s.emptyHint}>{isSuper ? 'Trying for 1080p/15fps on its own dedicated channel. First picture takes a moment.' : webVid ? 'Encoding the page as H.264. First picture takes a moment.' : 'Decoding the H.264 stream from your PC. First picture takes a moment.'}</Text>
              </View>
            ) : null}
          </>
        ) : turboLive ? (
          <View style={[StyleSheet.absoluteFill, { transform: [{ translateX: off.x }, { translateY: off.y }, { scale: zoom }] }]} pointerEvents="none">
            <TurboCanvas view={r.turboView} boxW={boxDim.w} boxH={boxDim.h} />
          </View>
        ) : r.frame && r.frame.jpeg ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Image
              source={{ uri: `data:image/jpeg;base64,${r.frame.jpeg}` }}
              style={[s.frame, { transform: [{ translateX: off.x }, { translateY: off.y }, { scale: zoom }] }]}
              resizeMode="contain" fadeDuration={0}
            />
          </View>
        ) : !r.connected ? (
          <View style={[s.center, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            <Text style={s.emptyTitle}>iCloud Remote</Text>
            <Text style={s.emptyHint}>Control your PC over iCloud — works on locked-down Wi-Fi.</Text>
            <Pressable style={[s.bigBtn, needsSetup && { opacity: 0.4 }]} disabled={needsSetup} onPress={r.connect}>
              <Text style={s.bigBtnTxt}>Connect</Text>
            </Pressable>
            {needsSetup ? <Text style={s.emptyMeta}>Open ••• → Settings to finish setup</Text> : null}
          </View>
        ) : (
          <View style={[s.center, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            {!errish && <ActivityIndicator color="#8a8a8a" />}
            <Text style={s.emptyTitle}>{errish ? 'Can’t reach CloudKit' : 'Waiting for your PC…'}</Text>
            {errish ? (
              <Text style={s.emptyErr}>{r.status}</Text>
            ) : (
              <>
                <Text style={s.emptyHint}>{mode === 'web' ? 'No page yet. On your PC, the web browser agent should be running:' : isTurbo ? 'Turbo is asking your PC for a fresh picture. If nothing appears in a few seconds, make sure the bridge is running (and up to date):' : 'No screenshot yet. On your PC, make sure the Remote agent is running, then run:'}</Text>
                <Text style={s.emptyCode}>node {mode === 'web' ? 'browser-agent.js' : 'icloud-agent.js'}</Text>
              </>
            )}
            <Text style={s.emptyMeta}>{`${r.native ? 'native' : 'web'} · env ${r.cfg.env} · room ${mode === 'web' ? 'WEB' : (r.cfg.room || '—')}`}</Text>
            {!r.native ? (
              <Text style={s.emptyWarn}>
                This version signs in through Apple’s web login, whose token expires every few minutes, so it can’t be kept reliable.
                Use the Remote tab (live, no sign-in) — or install the newest TestFlight build, which uses your iCloud account directly.
              </Text>
            ) : null}
          </View>
        )}

        {/* rings where you touched: blue sending → amber waiting for the PC → green done / red failed */}
        {marks.filter((m) => m.x != null).map((m) => (
          <View
            key={m.id} pointerEvents="none"
            style={[s.ring, m.kind === 'move' && s.ringSmall, { left: m.x - (m.kind === 'move' ? 11 : 20), top: m.y - (m.kind === 'move' ? 11 : 20), borderColor: MARK_COLOR[m.state] }]}
          >
            <Text style={[s.ringTxt, { color: MARK_COLOR[m.state] }]}>
              {m.state === 'done' ? '✓' : (m.state === 'failed' || m.state === 'timeout') ? '✕' : ''}
            </Text>
          </View>
        ))}
        {curScreen ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: curScreen.x, top: curScreen.y }}>
            <Svg width={22} height={28} viewBox="0 0 22 28">
              <Path d="M1.5 1.5 L1.5 21 L6.2 16.6 L9.6 24.6 L13 23.1 L9.6 15.2 L16.2 15.2 Z" fill="#ffffff" stroke="#0A84FF" strokeWidth={2} strokeLinejoin="round" />
            </Svg>
          </View>
        ) : null}

        {(dragMode || precision) ? (
          <View style={s.modeBadge} pointerEvents="none">
            <Text style={s.modeBadgeTxt}>{[dragMode && 'DRAG', precision && 'PRECISE'].filter(Boolean).join(' · ')}</Text>
          </View>
        ) : null}
        {zoom > 1.01 ? (
          <Pressable style={s.resetZoom} onPress={() => applyZP(1, 0, 0)}><Text style={s.resetZoomTxt}>{Math.round(zoom * 100)}%  ✕</Text></Pressable>
        ) : null}
        {/* ============ top bar — collapses to a single dot; tap to expand the status + controls ============ */}
        <Animated.View pointerEvents="box-none" style={[s.floatTop, { top: insets.top + 8, opacity: chromeOpacity }]}>
          {!topOpen ? (
            <Pressable onPress={() => { showChrome(); setTopOpen(true); }} style={s.topDot} hitSlop={12}>
              <View style={[s.dot, { backgroundColor: dotColor, width: 10, height: 10, borderRadius: 5 }]} />
              <Ico name={MODE_ICON[mode]} size={15} color="#fff" />
            </Pressable>
          ) : (
            <>
              <View style={s.floatTopInner}>
                <Pressable onPress={() => { showChrome(); setTopOpen(false); }} hitSlop={10} style={s.topCollapse}>
                  <Svg width={14} height={14} viewBox="0 0 24 24" fill="none"><Path d="M18 15l-6-6-6 6" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                </Pressable>
                <Pressable onPress={() => { showChrome(); setModePickOpen(true); }} style={s.modeChip} hitSlop={4}>
                  <Ico name={MODE_ICON[mode]} size={16} color="#fff" />
                  <Text style={s.modeChipTxt} numberOfLines={1}>{modeLabel}</Text>
                  <Svg width={12} height={12} viewBox="0 0 24 24" fill="none"><Path d="M6 9l6 6 6-6" stroke="rgba(255,255,255,0.6)" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                </Pressable>
                <Text
                  style={[s.floatStatusTxt, toast && { color: toast.tone === 'bad' ? t.red : toast.tone === 'ok' ? t.green : t.label, fontWeight: '700' }]}
                  numberOfLines={1}
                >
                  {toast ? toast.text : sub}
                </Text>
                <Pressable onPress={() => { showChrome(); setMenuOpen(true); }} hitSlop={10} style={s.menuBtn}>
                  <Ico name="dots" size={18} color="#fff" />
                </Pressable>
              </View>
              <View style={[s.floatBottomInner, { marginTop: 8, alignSelf: 'center' }]}>
                <FloatBtn s={s} icon="cursor" on={precision} onPress={() => { showChrome(); const n = !precision; setPrecision(n); showToast(n ? 'Precision on — fine control' : 'Precision off', 'wait'); }} />
                <FloatBtn s={s} icon="hand" on={dragMode} onPress={() => { showChrome(); setDragMode((v) => !v); }} />
                <FloatBtn s={s} icon="plus" onPress={() => { showChrome(); zoomBy(1.6); }} />
                <FloatBtn s={s} icon="minus" onPress={() => { showChrome(); zoomBy(1 / 1.6); }} />
                {mode !== 'web' ? <FloatBtn s={s} icon="screens" onPress={() => { showChrome(); setScreenPickOpen(true); }} /> : null}
                {zoom > 1.01 ? (
                  <Pressable style={s.floatZoomChip} onPress={() => { showChrome(); applyZP(1, 0, 0); }}><Text style={s.floatZoomTxt}>{Math.round(zoom * 100)}%</Text></Pressable>
                ) : null}
              </View>
            </>
          )}
        </Animated.View>

        {/* ============ Web mode: address bar + tab rails — only when the top bar is expanded, so the page is clear ====== */}
        {mode === 'web' && r.connected && topOpen ? (
          <>
            <Animated.View pointerEvents="box-none" style={[s.webUrlBar, { top: insets.top + 108, opacity: chromeOpacity }]}>
              <View style={s.webUrlRow}>
                <Ico name="globe" size={15} color="rgba(235,235,245,0.55)" />
                <TextInput
                  style={s.webUrlInput}
                  value={webUrl}
                  onChangeText={setWebUrl}
                  onFocus={showChrome}
                  placeholder={(r.webTabs.tabs[r.webTabs.active] && r.webTabs.tabs[r.webTabs.active].t) || 'Search or type a URL'}
                  placeholderTextColor="rgba(235,235,245,0.45)"
                  autoCapitalize="none" autoCorrect={false} returnKeyType="go" selectTextOnFocus
                  onSubmitEditing={() => { if (webUrl.trim()) { r.webCmd('nav', webUrl.trim()); setWebUrl(''); } }}
                />
                <Pressable style={s.webUrlGo} onPress={() => { if (webUrl.trim()) { r.webCmd('nav', webUrl.trim()); setWebUrl(''); } }}><Ico name="enter" size={18} color="#fff" /></Pressable>
              </View>
            </Animated.View>
            {r.webTabs.tabs.length > 1 ? (
              <Animated.View pointerEvents="box-none" style={[s.webRailL, { opacity: chromeOpacity }]}>
                <Pressable style={s.railBtn} onPress={() => { showChrome(); r.webCmd('tab', 'prev'); }}><Ico name="chevL" size={22} color="#fff" /></Pressable>
                <Text style={s.railCount}>{(r.webTabs.active || 0) + 1}/{r.webTabs.tabs.length}</Text>
              </Animated.View>
            ) : null}
            <Animated.View pointerEvents="box-none" style={[s.webRailR, { opacity: chromeOpacity }]}>
              {r.webTabs.tabs.length > 1 ? <Pressable style={s.railBtn} onPress={() => { showChrome(); r.webCmd('tab', 'next'); }}><Ico name="chevR" size={22} color="#fff" /></Pressable> : null}
              <Pressable style={[s.railBtn, s.railNew]} onPress={() => { showChrome(); r.webCmd('tab', 'new'); }}><Ico name="plus" size={20} color="#fff" /></Pressable>
              {r.webTabs.tabs.length > 1 ? <Pressable style={s.railBtn} onPress={() => { showChrome(); r.webCmd('tab', 'close'); }}><Ico name="close" size={18} color="#fff" /></Pressable> : null}
            </Animated.View>
          </>
        ) : null}

        {/* ============ bottom: ONLY the typing bar — kept clear so typing is unobstructed ============ */}
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[s.bottomDock, { paddingBottom: insets.bottom + 10 }]} pointerEvents="box-none">
          <View style={s.typeBar}>
            <Pressable style={s.typeBack} onPress={() => { showChrome(); fire('key', { text: 'BACKSPACE' }, null, { label: 'Backspace' }); }} hitSlop={8}><Ico name="backspace" size={22} color="#fff" /></Pressable>
            <TextInput
              style={s.typeInput}
              value={barText}
              onChangeText={setBarText}
              onFocus={showChrome}
              placeholder="Type to your PC…"
              placeholderTextColor="rgba(235,235,245,0.4)"
              autoCapitalize="none" autoCorrect={false} returnKeyType="send" blurOnSubmit={false}
              onSubmitEditing={() => { if (barText) fire('type', { text: barText }, null, { label: 'Typing' }); fire('key', { text: 'ENTER' }, null, { label: 'Enter' }); setBarText(''); }}
            />
            <Pressable style={s.typeSend} onPress={() => { if (barText) { fire('type', { text: barText }, null, { label: 'Typing' }); setBarText(''); } }}><Ico name="send" size={20} color="#fff" /></Pressable>
            <Pressable style={s.typeEnter} onPress={() => { if (barText) fire('type', { text: barText }, null, { label: 'Typing' }); fire('key', { text: 'ENTER' }, null, { label: 'Enter' }); setBarText(''); }}><Ico name="enter" size={20} color="#fff" /></Pressable>
          </View>
        </KeyboardAvoidingView>
      </View>

      {/* ============ mode picker ============ */}
      <Modal visible={modePickOpen} transparent animationType="fade" onRequestClose={() => setModePickOpen(false)}>
        <Pressable style={s.keysBackdrop} onPress={() => setModePickOpen(false)}>
          <Pressable style={s.keysCard} onPress={() => {}}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Switch to</Text><Pressable onPress={() => setModePickOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            {[['computer', 'Computer', 'Classic frames'], ['turbo', 'Turbo', 'Delta tiles · sharp'], ['video', 'Video', 'H.264 · smooth'], ['hybrid', 'Hybrid', 'Smooth video + crisp text'], ['super', 'Super', 'Own channel · trying for 1080p/15fps'], ['web', 'Web', 'Browser on the PC']].map(([m, label, hint]) => (
              <Pressable key={m} style={s.modeRow} onPress={() => { setModePickOpen(false); setMode(m); }}>
                <View style={[s.modeRowIcon, mode === m && { backgroundColor: t.blue }]}><Ico name={MODE_ICON[m]} size={18} color={mode === m ? '#fff' : t.label} /></View>
                <View style={s.flex}>
                  <Text style={[s.modeRowTxt, mode === m && { color: t.blue, fontWeight: '700' }]}>{label}</Text>
                  <Text style={s.modeRowHint}>{hint}</Text>
                </View>
                {mode === m ? <Ico name="check" size={18} color={t.blue} /> : null}
              </Pressable>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ============ dropdown menu ============ */}
      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <Pressable style={s.menuBackdrop} onPress={() => setMenuOpen(false)}>
          <View style={[s.menuCard, { top: insets.top + 44, maxHeight: winH - insets.top - 110 }]}>
            <ScrollView bounces={false}>
              <MenuItem s={s} label={isSuper ? 'Restart Super' : isVideo ? 'Restart video' : isTurbo ? 'Repaint screen' : 'Refresh now'} onPress={doMenu(() => (isSuper ? restartSuper() : isVideo ? fire('vr', {}, null, { label: 'Restart video' }) : isTurbo ? fire('tr', {}, null, { label: 'Repaint' }) : fire('shot', {}, null, { label: 'Refresh' })))} />
              <MenuItem s={s} label="Type text…" onPress={doMenu(() => setKbOpen(true))} />
              <MenuItem s={s} label="Scroll up" onPress={doMenu(() => fire('wheel', { dy: -300 }, null, { label: 'Scroll up' }))} />
              <MenuItem s={s} label="Scroll down" onPress={doMenu(() => fire('wheel', { dy: 300 }, null, { label: 'Scroll down' }))} />
              {mode === 'web' ? (
                <>
                  <MenuItem s={s} label={`Picture: ${webVideoOn ? 'Smooth video (H.264)' : 'Screenshots (default)'}`} accent={webVideoOn}
                    onPress={doMenu(() => { setWebVideoOn((v) => !v); showToast(!webVideoOn ? 'Smooth video on — H.264 of the page' : 'Back to screenshots', 'wait'); })} />
                  <MenuItem s={s} label="Back" onPress={doMenu(() => fire('key', { text: 'BrowserBack' }, null, { label: 'Back' }))} />
                  <MenuItem s={s} label="Reload" onPress={doMenu(() => fire('key', { text: 'BrowserReload' }, null, { label: 'Reload' }))} />
                  <MenuItem s={s} label="Home" onPress={doMenu(() => fire('key', { text: 'BrowserHome' }, null, { label: 'Home' }))} />
                </>
              ) : (
                <>
                  <MenuItem s={s} label="Undo" onPress={doMenu(() => fire('key', { text: 'Undo' }, null, { label: 'Undo' }))} />
                  <MenuItem s={s} label="Redo" onPress={doMenu(() => fire('key', { text: 'Redo' }, null, { label: 'Redo' }))} />
                  <MenuItem s={s} label="Copy" onPress={doMenu(() => fire('key', { text: 'Copy' }, null, { label: 'Copy' }))} />
                  <MenuItem s={s} label="Paste" onPress={doMenu(() => fire('key', { text: 'Paste' }, null, { label: 'Paste' }))} />
                  <MenuItem s={s} label="Select all" onPress={doMenu(() => fire('key', { text: 'SelectAll' }, null, { label: 'Select all' }))} />
                  <MenuItem s={s} label="Screens…" onPress={doMenu(() => setScreenPickOpen(true))} />
                  {isSuper
                    ? <MenuItem s={s} label="Restart Super" onPress={doMenu(() => restartSuper())} />
                    : isVideo
                    ? <MenuItem s={s} label="Restart video" onPress={doMenu(() => fire('vr', {}, null, { label: 'Restart video' }))} />
                    : isTurbo
                    ? <MenuItem s={s} label="Repaint screen" onPress={doMenu(() => fire('tr', {}, null, { label: 'Repaint' }))} />
                    : <MenuItem s={s} label="HD boost" onPress={doMenu(() => fire('hd', {}, null, { label: 'HD boost' }))} />}
                </>
              )}
              {zoom > 1.01 ? <MenuItem s={s} label="Reset zoom" onPress={doMenu(() => applyZP(1, 0, 0))} /> : null}
              <MenuItem s={s} label="Gestures help" onPress={doMenu(() => showToast(mode === 'web' ? 'Tap the blue bar to type a URL · tap links · scroll with ▲▼ or a drag · pinch to zoom' : 'Move = mouse · tap = click · double-tap = double-click · hold = right-click · pinch = zoom · 2 fingers = pan', 'wait'))} />
              {isSuper ? (
                <MenuItem s={s} label={`Super quality: ${TQ_LABEL[r.cfg.superQ || 0]}`} accent
                  onPress={doMenu(() => { const order = [0, 2, 4]; const n = order[(order.indexOf(r.cfg.superQ || 0) + 1) % 3]; r.setCfg({ superQ: n }); r.sendSuperFlag(true, n, 'full'); showToast(`Quality: ${TQ_LABEL[n]}`, 'wait'); })} />
              ) : isVideo ? (
                <MenuItem s={s} label={`Video quality: ${TQ_LABEL[r.cfg.videoQ || 0]}`} accent
                  onPress={doMenu(() => { const order = [0, 2, 4]; const n = order[(order.indexOf(r.cfg.videoQ || 0) + 1) % 3]; r.setCfg({ videoQ: n }); fire('vq', { text: String(n) }, null, { label: `Quality: ${TQ_LABEL[n]}` }); })} />
              ) : isTurbo ? (
                <MenuItem s={s} label={`Turbo quality: ${TQ_LABEL[r.cfg.turboQ || 0]}`} accent
                  onPress={doMenu(() => { const order = [0, 2, 4]; const n = order[(order.indexOf(r.cfg.turboQ || 0) + 1) % 3]; r.setCfg({ turboQ: n }); fire('tq', { text: String(n) }, null, { label: `Quality: ${TQ_LABEL[n]}` }); })} />
              ) : (
                <MenuItem s={s} label={`Picture: ${PIC_LABEL[picMode]}`} accent={picMode !== 'fast'}
                  onPress={doMenu(() => { const order = ['fast', 'clear', 'text']; const n = order[(order.indexOf(picMode) + 1) % 3]; setPicMode(n); fire('quality', { text: n }, null, { label: `Picture: ${PIC_LABEL[n]}` }); })} />
              )}
              {mode === 'computer' ? (
                <MenuItem s={s} label={`Frame packing: ${r.cfg.packing ? 'ON · smoother' : 'off'}`} accent={!!r.cfg.packing}
                  onPress={doMenu(() => { const on = !r.cfg.packing; r.setCfg({ packing: on }); fire('pack', { text: on ? 'on' : 'off' }, null, { label: on ? 'Frame packing on' : 'Frame packing off' }); })} />
              ) : null}
              {r.connected && !r.signedIn ? <MenuItem s={s} label="Sign in to control" onPress={doMenu(r.beginSignIn)} /> : null}
              <MenuItem s={s} label="Live Remote (faster, normal Wi-Fi)" onPress={doMenu(() => router.push('/remote'))} />
              <MenuItem s={s} label="Error log" onPress={doMenu(() => setLogOpen(true))} />
              <MenuItem s={s} label="Network test (CKAsset vs string)" onPress={doMenu(runNetworkTest)} />
              <MenuItem s={s} label="Settings" onPress={doMenu(() => setSetupOpen(true))} />
              {r.connected
                ? <MenuItem s={s} label="Disconnect" danger last onPress={doMenu(r.disconnect)} />
                : <MenuItem s={s} label="Connect" accent last disabled={needsSetup} onPress={doMenu(r.connect)} />}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* ============ type text ============ */}
      <Modal visible={kbOpen} transparent animationType="slide" onRequestClose={() => setKbOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.kbWrap}>
          <View style={s.sheet}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Type to PC</Text><Pressable onPress={() => setKbOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            <TextInput style={s.kbInput} value={typed} onChangeText={setTyped} placeholder="Type here, then Send" placeholderTextColor={t.label3} autoFocus multiline autoCapitalize="none" autoCorrect={false} />
            <View style={s.kbBtns}>
              <Pressable style={[s.kbBtn, s.kbGhost]} onPress={() => fire('key', { text: 'BACKSPACE' }, null, { label: 'Backspace' })}><Text style={s.kbGhostTxt}>Backspace</Text></Pressable>
              <Pressable style={[s.kbBtn, s.kbGhost]} onPress={() => sendType(false)}><Text style={s.kbGhostTxt}>Send</Text></Pressable>
              <Pressable style={[s.kbBtn, s.kbBlue]} onPress={() => sendType(true)}><Text style={s.kbBlueTxt}>Send + Enter</Text></Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ============ keys ============ */}
      <Modal visible={keysOpen} transparent animationType="fade" onRequestClose={() => setKeysOpen(false)}>
        <Pressable style={s.keysBackdrop} onPress={() => setKeysOpen(false)}>
          <Pressable style={s.keysCard} onPress={() => {}}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Keys</Text><Pressable onPress={() => setKeysOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            <ScrollView style={{ maxHeight: 440 }} showsVerticalScrollIndicator={false}>
              {KEY_GROUPS.map(([group, ks]) => (
                <View key={group} style={{ marginBottom: 12 }}>
                  <Text style={s.keyGroupLabel}>{group}</Text>
                  <View style={s.keyGrid}>
                    {ks.map(([label, name]) => (
                      <Pressable key={name} style={s.keyBtn} onPress={() => fire('key', { text: name }, null, { label })}><Text style={s.keyTxt}>{label}</Text></Pressable>
                    ))}
                  </View>
                </View>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ============ screen picker (multi-monitor) ============ */}
      <Modal visible={screenPickOpen} transparent animationType="fade" onRequestClose={() => setScreenPickOpen(false)}>
        <Pressable style={s.keysBackdrop} onPress={() => setScreenPickOpen(false)}>
          <Pressable style={s.keysCard} onPress={() => {}}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Screens</Text><Pressable onPress={() => setScreenPickOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            <Text style={s.fieldHint}>Pick a monitor to view, or see them all at once. Options past your monitor count simply do nothing.</Text>
            {[['0', 'monitor', 'Screen 1'], ['1', 'monitor', 'Screen 2'], ['2', 'monitor', 'Screen 3'], ['full', 'screens', 'All screens at once']].map(([v, icon, label]) => (
              <Pressable key={v} style={s.modeRow} onPress={() => { setScreenPickOpen(false); fire('view', { text: v }, null, { label }); }}>
                <View style={s.modeRowIcon}><Ico name={icon} size={18} color={t.label} /></View>
                <Text style={s.modeRowTxt}>{label}</Text>
              </Pressable>
            ))}
            <Pressable style={s.modeRow} onPress={() => { setScreenPickOpen(false); fire('view', {}, null, { label: 'Next screen' }); }}>
              <View style={s.modeRowIcon}><Ico name="refresh" size={18} color={t.blue} /></View>
              <Text style={[s.modeRowTxt, { color: t.blue }]}>Next screen</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ============ settings ============ */}
      <Modal visible={setupOpen} transparent animationType="slide" onRequestClose={() => setSetupOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.kbWrap}>
          <View style={[s.sheet, { maxHeight: '85%' }]}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Settings</Text><Pressable onPress={() => setSetupOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
              <Field s={s} label="CloudKit container" value={r.cfg.container} onChange={(v) => r.setCfg({ container: v.trim() })} placeholder="iCloud.com.solyapps.signalscout" />
              {!r.native ? <Field s={s} label="API token (web path)" value={r.cfg.token} onChange={(v) => r.setCfg({ token: v.trim(), tokenManual: !!v.trim() })} placeholder="paste the ckAPIToken" /> : null}
              <View style={s.roomRow}>
                <View style={s.flex}><Field s={s} label="Room code (must match the PC)" value={r.cfg.room} onChange={(v) => r.setCfg({ room: v.trim().toUpperCase() })} placeholder="SOLYPC" /></View>
                <Pressable onPress={() => r.setCfg({ room: newRoom() })} style={s.genBtn}><Text style={s.genTxt}>New</Text></Pressable>
              </View>
              <View style={{ gap: 6 }}>
                <Text style={s.fieldLabel}>Environment (must match the PC)</Text>
                <View style={s.envBtns}>
                  {['development', 'production'].map((ev) => (
                    <Pressable key={ev} onPress={() => r.setCfg({ env: ev })} style={[s.envBtn, r.cfg.env === ev && s.envBtnOn]}>
                      <Text style={[s.envTxt, r.cfg.env === ev && s.envTxtOn]}>{ev === 'development' ? 'Development' : 'Production'}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={s.fieldHint}>
                {(r.native ? 'Using native iCloud (your device account — no token or sign-in).' : 'Using web iCloud — sending taps needs a one-time Apple sign-in.')}
                {'\nRun icloud-agent.js on your PC with the same room and environment.'}
              </Text>
              <View style={{ gap: 6, marginTop: 6 }}>
                <Text style={s.fieldLabel}>
                  App version: {Updates.createdAt ? new Date(Updates.createdAt).toLocaleString() : (Updates.isEnabled ? 'embedded' : 'dev')}
                </Text>
                <Pressable
                  style={s.genBtn}
                  onPress={async () => {
                    try {
                      const u = await Updates.checkForUpdateAsync();
                      if (u.isAvailable) { await Updates.fetchUpdateAsync(); await Updates.reloadAsync(); }
                      else { r.pushLog && r.pushLog('ok', 'app already up to date'); }
                    } catch (e) { r.pushLog && r.pushLog('error', 'update check: ' + (e && e.message ? e.message : e)); }
                  }}
                ><Text style={s.genTxt}>Check for update now</Text></Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ============ error log ============ */}
      <Modal visible={logOpen} transparent animationType="slide" onRequestClose={() => setLogOpen(false)}>
        <View style={s.kbWrap}>
          <View style={[s.sheet, { maxHeight: '82%' }]}>
            <View style={s.sheetHead}>
              <Text style={s.sheetTitle}>Error log</Text>
              <View style={{ flexDirection: 'row', gap: 18 }}>
                <Pressable onPress={async () => { await Clipboard.setStringAsync((r.log || []).map((e) => `${new Date(e.t).toLocaleTimeString()} ${e.level} ${e.msg}`).join('\n')); }}><Text style={s.sheetDone}>Copy</Text></Pressable>
                <Pressable onPress={r.clearLog}><Text style={[s.sheetDone, { color: t.red }]}>Clear</Text></Pressable>
                <Pressable onPress={() => setLogOpen(false)}><Text style={s.sheetDone}>Done</Text></Pressable>
              </View>
            </View>
            <ScrollView style={{ maxHeight: 440 }}>
              {(r.log || []).length === 0
                ? <Text style={s.fieldHint}>No events yet. Connection, errors and confirmations show up here.</Text>
                : [...r.log].reverse().map((e, i) => (
                  <Text key={i} style={{ color: e.level === 'error' ? t.red : e.level === 'ok' ? t.green : t.label2, fontSize: 12, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', marginBottom: 3 }}>
                    {new Date(e.t).toLocaleTimeString()} · {e.msg}
                  </Text>
                ))}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* ============ Apple sign-in (web path) ============ */}
      <Modal visible={!!r.authUrl} animationType="slide" onRequestClose={() => r.completeSignIn(null)}>
        <SafeAreaView style={s.authSafe} edges={['top']}>
          <View style={s.authHead}>
            <Text style={s.sheetTitle}>Sign in to iCloud</Text>
            <Pressable onPress={() => r.completeSignIn(null)}><Text style={s.sheetDone}>Close</Text></Pressable>
          </View>
          {r.authUrl ? (
            <WebView
              source={{ uri: r.authUrl }}
              injectedJavaScript={CAPTURE_JS}
              onMessage={(e) => { try { const d = JSON.parse(e.nativeEvent.data); if (d.t === 'cwt' && d.v) r.completeSignIn(d.v); } catch (err) {} }}
              onShouldStartLoadWithRequest={(req) => { const tk = tokenFromUrl(req.url); if (tk) { r.completeSignIn(tk); return false; } return true; }}
              onNavigationStateChange={(nav) => { const tk = tokenFromUrl(nav.url); if (tk) r.completeSignIn(tk); }}
            />
          ) : null}
        </SafeAreaView>
      </Modal>
    </View>
  );
}

function MenuItem({ s, label, onPress, danger, accent, last, disabled }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [s.menuItem, !last && s.menuSep, pressed && { opacity: 0.55 }, disabled && { opacity: 0.35 }]}>
      <Text style={[s.menuTxt, danger && { color: s.red }, accent && { color: s.blue, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );
}
function Field({ s, label, value, onChange, placeholder }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput style={s.fieldInput} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#999" autoCapitalize="none" autoCorrect={false} />
    </View>
  );
}
function DockBtn({ s, glyph, label, onPress, on }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.dockBtn, on && s.dockBtnOn, pressed && { opacity: 0.6 }]}>
      <Text style={[s.dockGlyph, on && s.dockOnTxt]}>{glyph}</Text>
      <Text style={[s.dockLabel, on && s.dockOnTxt]}>{label}</Text>
    </Pressable>
  );
}
function FloatBtn({ s, icon, onPress, on, wide }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.floatBtn, wide && s.floatBtnWide, on && s.floatBtnOn, pressed && { opacity: 0.6 }]}>
      <Ico name={icon} size={20} color="#fff" />
    </Pressable>
  );
}

const styles = (t) => {
  const st = StyleSheet.create({
    safe: { flex: 1, backgroundColor: t.bg },
    flex: { flex: 1 },
    center: { alignItems: 'center', justifyContent: 'center', padding: 24, gap: 6 },

    topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 8, gap: 10 },
    dotRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
    dot: { width: 8, height: 8, borderRadius: 4 },
    topTxt: { flex: 1, color: t.label2, fontSize: 11 },
    menuBtn: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 },
    menuDots: { color: '#fff', fontSize: 14, fontWeight: '800', letterSpacing: 1 },
    tabRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 14, paddingBottom: 8 },
    tabBtn: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10, backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.sep },
    tabBtnOn: { backgroundColor: t.blue, borderColor: t.blue },
    tabTxt: { color: t.label2, fontSize: 13.5, fontWeight: '700' },
    tabTxtOn: { color: '#fff' },

    screenWrap: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },

    // Chrome-Remote-Desktop-style floating pills: the canvas fills the whole screen; these float over it
    // and fade to a translucent ghost when idle (see showChrome), so the picture — not the UI — dominates.
    floatTop: { position: 'absolute', left: 10, right: 10 },
    floatTopInner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(10,10,12,0.92)', borderRadius: 999, paddingLeft: 6, paddingRight: 6, paddingVertical: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
    topDot: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'center', backgroundColor: 'rgba(10,10,12,0.92)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
    topCollapse: { width: 30, height: 30, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.1)' },
    modeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
    modeChipTxt: { color: '#fff', fontSize: 13, fontWeight: '700' },
    modeChipCaret: { color: 'rgba(255,255,255,0.55)', fontSize: 10 },
    floatStatusTxt: { flex: 1, color: 'rgba(255,255,255,0.72)', fontSize: 11, textAlign: 'center' },
    bottomDock: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
    floatBottomInner: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(10,10,12,0.9)', borderRadius: 999, padding: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
    floatBtn: { width: 44, height: 44, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
    floatBtnWide: { width: 54 },
    floatBtnOn: { backgroundColor: '#5B6CFF' },
    floatZoomChip: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 999, paddingHorizontal: 12, height: 44, alignItems: 'center', justifyContent: 'center' },
    floatZoomTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },
    // persistent typing bar — solid black, always visible; backspace / type / send / enter all wired to the PC
    typeBar: { flexDirection: 'row', alignItems: 'center', gap: 8, width: '94%', maxWidth: 580, backgroundColor: '#000', borderRadius: 16, paddingHorizontal: 8, paddingVertical: 8, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.28)' },
    typeBack: { width: 44, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.16)' },
    typeInput: { flex: 1, color: '#ffffff', fontSize: 16, fontWeight: '500', paddingHorizontal: 8, paddingVertical: 9 },
    typeSend: { width: 46, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)' },
    typeEnter: { width: 52, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#5B6CFF' },
    // Web mode: address bar (top) + tab switching on side rails (clear of the page content)
    webUrlBar: { position: 'absolute', left: 10, right: 10 },
    webUrlRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#000', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
    webUrlInput: { flex: 1, color: '#fff', fontSize: 14, paddingHorizontal: 2, paddingVertical: 7 },
    webUrlGo: { width: 40, height: 34, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#5B6CFF' },
    webRailL: { position: 'absolute', left: 8, top: '42%', alignItems: 'center', gap: 6 },
    webRailR: { position: 'absolute', right: 8, top: '38%', alignItems: 'center', gap: 8 },
    railBtn: { width: 46, height: 46, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(10,10,12,0.9)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
    railNew: { backgroundColor: '#5B6CFF', borderColor: '#5B6CFF' },
    railCount: { color: '#fff', fontSize: 11, fontWeight: '700', backgroundColor: 'rgba(10,10,12,0.9)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
    // mode picker rows
    modeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
    modeRowIcon: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: t.fill },
    modeRowTxt: { color: t.label, fontSize: 16, fontWeight: '600' },
    modeRowHint: { color: t.label3, fontSize: 12, marginTop: 1 },
    frame: { width: '100%', height: '100%' },
    dock: { backgroundColor: t.bg, flexGrow: 0 },
    dockRow: { paddingHorizontal: 10, paddingVertical: 7, gap: 7, alignItems: 'center' },
    dockBtn: { minWidth: 54, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, backgroundColor: t.card, borderWidth: StyleSheet.hairlineWidth, borderColor: t.sep, alignItems: 'center' },
    dockBtnOn: { backgroundColor: t.blue, borderColor: t.blue },
    dockGlyph: { color: t.label, fontSize: 16, lineHeight: 20 },
    dockLabel: { color: t.label3, fontSize: 9, fontWeight: '600', marginTop: 1 },
    dockOnTxt: { color: '#fff' },

    ring: { position: 'absolute', width: 40, height: 40, borderRadius: 20, borderWidth: 3, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.18)' },
    ringSmall: { width: 22, height: 22, borderRadius: 11, borderWidth: 2 },
    ringTxt: { fontSize: 18, fontWeight: '900', marginTop: -1 },
    ghost: { position: 'absolute', width: 14, height: 14, borderRadius: 7, backgroundColor: '#0A84FF', borderWidth: 2, borderColor: '#fff' },
    modeBadge: { position: 'absolute', top: 10, left: 10, backgroundColor: '#0A84FF', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
    modeBadgeTxt: { color: '#fff', fontSize: 10, fontWeight: '800', letterSpacing: 0.5 },
    resetZoom: { position: 'absolute', right: 12, bottom: 12, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
    resetZoomTxt: { color: '#fff', fontSize: 12, fontWeight: '700' },
    toast: { position: 'absolute', left: 14, right: 14, top: 10, alignSelf: 'center', backgroundColor: 'rgba(40,40,44,0.95)', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
    screenRow: { paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.sep },
    screenRowTxt: { color: t.label, fontSize: 16, fontWeight: '500' },
    toastOk: { backgroundColor: 'rgba(28,120,56,0.94)' },
    toastBad: { backgroundColor: 'rgba(170,40,32,0.95)' },
    toastTxt: { color: '#fff', fontSize: 13, fontWeight: '600', textAlign: 'center' },

    emptyTitle: { color: '#e6e6e6', fontSize: 17, fontWeight: '700', marginTop: 6, textAlign: 'center' },
    emptyHint: { color: '#8a8a8a', fontSize: 12, textAlign: 'center', lineHeight: 17, maxWidth: 280 },
    emptyCode: { color: '#8aa0ff', fontSize: 13, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', marginTop: 2 },
    emptyErr: { color: '#ff6b60', fontSize: 12, textAlign: 'center', lineHeight: 17, maxWidth: 300 },
    emptyMeta: { color: '#6a6a6a', fontSize: 11, marginTop: 10 },
    emptyWarn: { color: '#e0b45a', fontSize: 12, textAlign: 'center', lineHeight: 17, maxWidth: 300, marginTop: 12 },
    bigBtn: { backgroundColor: t.blue, borderRadius: 12, paddingHorizontal: 34, paddingVertical: 13, marginTop: 14 },
    bigBtnTxt: { color: '#fff', fontSize: 16, fontWeight: '700' },

    menuBackdrop: { flex: 1 },
    menuCard: { position: 'absolute', right: 12, minWidth: 210, backgroundColor: t.card, borderRadius: 14, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: t.sep, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
    menuItem: { paddingVertical: 13, paddingHorizontal: 18 },
    menuSep: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.sep },
    menuTxt: { color: t.label, fontSize: 16 },

    kbWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: { backgroundColor: t.card, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, gap: 12 },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sheetTitle: { fontSize: 17, fontWeight: '700', color: t.label },
    sheetDone: { color: t.blue, fontSize: 16, fontWeight: '600' },
    kbInput: { backgroundColor: t.fill, borderRadius: 10, padding: 12, color: t.label, fontSize: 16, minHeight: 48 },
    kbBtns: { flexDirection: 'row', gap: 10 },
    kbBtn: { flex: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
    kbGhost: { backgroundColor: t.fill },
    kbGhostTxt: { color: t.label, fontSize: 15, fontWeight: '600' },
    kbBlue: { backgroundColor: t.blue, flex: 1.4 },
    kbBlueTxt: { color: t.onBlue, fontSize: 15, fontWeight: '700' },

    keysBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 20 },
    keysCard: { backgroundColor: t.card, borderRadius: 18, padding: 16, gap: 12 },
    keyGroupLabel: { color: t.label2, fontSize: 12, fontWeight: '600', marginBottom: 7 },
    keyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    keyBtn: { backgroundColor: t.fill, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 11 },
    keyTxt: { color: t.label, fontSize: 14, fontWeight: '600' },

    fieldLabel: { color: t.label2, fontSize: 12 },
    fieldInput: { backgroundColor: t.fill, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, color: t.label, fontSize: 14 },
    fieldHint: { color: t.label3, fontSize: 11, lineHeight: 16 },
    roomRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    genBtn: { backgroundColor: t.blue, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10 },
    genTxt: { color: '#fff', fontWeight: '600' },
    envBtns: { flexDirection: 'row', gap: 8 },
    envBtn: { flex: 1, backgroundColor: t.fill, borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
    envBtnOn: { backgroundColor: t.blue },
    envTxt: { color: t.label2, fontSize: 13, fontWeight: '600' },
    envTxtOn: { color: '#fff' },

    authSafe: { flex: 1, backgroundColor: t.bg },
    authHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.sep },
  });
  st.red = t.red; st.blue = t.blue; // expose colours to MenuItem
  return st;
};
