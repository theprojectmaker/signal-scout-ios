// iCloud Remote — laid out like a remote-desktop app: a device list ("Remote devices", Online/Offline from the PC
// bridge's heartbeat) → a PIN → a full-screen session with nothing on it but the picture, a floating action button
// (keyboard · trackpad/touch · options) and a right-hand "Session options" drawer whose sections all collapse.
// Every older feature is still here — modes, quality, screens, keys, zoom/pan, precision, drag, web tabs, log,
// network test, settings, Apple sign-in — just moved into the drawer.
import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  View, Text, Pressable, TextInput, ScrollView, StyleSheet, Image, PanResponder, Modal, Keyboard, Switch,
  KeyboardAvoidingView, Platform, ActivityIndicator, useWindowDimensions, Dimensions, Animated, Easing, useColorScheme,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import Svg, { Path } from 'react-native-svg';
import { router, useNavigation, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import * as Updates from 'expo-updates';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTheme } from '../../components/theme';
import { tabBarBase } from '../../components/tabBarStyle';
import { useICloudRemote, newRoom, lookupHosts, backupPath, routeInfo } from '../../components/icloudClient';
import { hasAssetTest, nativeAssetWriteTest, nativeStringWriteTest } from '../../components/icloudNative';
import { sha256Hex, PIN_SALT } from '../../components/sha256';
import { keyboardFit } from '../../components/keyboardFit';
import TurboCanvas from '../../components/TurboCanvas';
import VideoCanvas from '../../components/VideoCanvas';

const RC = (Constants.expoConfig && Constants.expoConfig.extra && Constants.expoConfig.extra.rc) || {};
const BUILT_PIN_HASH = RC.pinHash || '';          // from RC_PIN at build/publish time (only the hash, never the PIN)
const PIN_OK_KEY = 'rc_pin_remembered_v1';         // = the PIN hash when "Remember my PIN" was ticked
const LOCAL_PIN_KEY = 'rc_local_pin_hash_v1';       // a PIN set on this device, used only if the build has none
const LAST_MODE_KEY = 'rc_last_pc_mode_v1';
const ACCENT = '#1A73E8';
const ONLINE_MS = 150000;                           // heartbeat younger than this = Online

// Captures the ckWebAuthToken whether CloudKit returns it in the URL or via postMessage.
const CAPTURE_JS = `(function(){
  function grab(h){ var m=(h||'').match(/[?&#]ckWebAuthToken=([^&#]+)/); if(m){ window.ReactNativeWebView.postMessage(JSON.stringify({t:'cwt',v:decodeURIComponent(m[1])})); return true; } return false; }
  grab(location.href);
  window.addEventListener('message', function(ev){ try{ var d=typeof ev.data==='string'?JSON.parse(ev.data):ev.data; if(d&&d.ckWebAuthToken){ window.ReactNativeWebView.postMessage(JSON.stringify({t:'cwt',v:d.ckWebAuthToken})); } }catch(e){} });
}()); true;`;
function tokenFromUrl(u) { const m = (u || '').match(/[?&#]ckWebAuthToken=([^&#]+)/); return m ? decodeURIComponent(m[1]) : null; }

// Keys grouped for the Keys sheet: [label, name the PC agent understands]. agent.js parses any MOD+KEY combo.
const KEY_GROUPS = [
  ['Basics', [['Enter', 'ENTER'], ['Backspace', 'BACKSPACE'], ['Tab', 'TAB'], ['Esc', 'ESC'], ['Delete', 'DELETE'], ['Space', 'SPACE']]],
  ['Arrows & nav', [['↑', 'UP'], ['↓', 'DOWN'], ['←', 'LEFT'], ['→', 'RIGHT'], ['Home', 'HOME'], ['End', 'END'], ['PgUp', 'PAGEUP'], ['PgDn', 'PAGEDOWN']]],
  ['Edit', [['Ctrl+C', 'CTRL+C'], ['Ctrl+V', 'CTRL+V'], ['Ctrl+X', 'CTRL+X'], ['Ctrl+Z', 'CTRL+Z'], ['Ctrl+Y', 'CTRL+Y'], ['Ctrl+A', 'CTRL+A'], ['Ctrl+S', 'CTRL+S'], ['Ctrl+F', 'CTRL+F']]],
  ['Windows', [['Win', 'WIN'], ['Win+D', 'WIN+D'], ['Win+E', 'WIN+E'], ['Win+L', 'WIN+L'], ['Alt+Tab', 'ALTTAB'], ['Alt+F4', 'ALT+F4'], ['Task Mgr', 'TASKMGR'], ['PrtSc', 'PRINTSCREEN']]],
  ['Browser', [['New tab', 'CTRL+T'], ['Close tab', 'CTRL+W'], ['Reopen tab', 'CTRL+SHIFT+T'], ['Next tab', 'CTRL+TAB'], ['Reload', 'F5'], ['Address', 'CTRL+L'], ['Zoom +', 'CTRL+EQUAL'], ['Zoom −', 'CTRL+MINUS']]],
  ['Function', [['F1', 'F1'], ['F2', 'F2'], ['F3', 'F3'], ['F4', 'F4'], ['F5', 'F5'], ['F11', 'F11'], ['F12', 'F12']]],
];
const NAMES = { click: 'Click', dblclick: 'Double-click', rightclick: 'Right-click', move: 'Move', up: 'Drag', wheel: 'Scroll', type: 'Typing', key: 'Key', shot: 'Refresh', quality: 'Quality' };
const MARK_COLOR = { sending: '#1A73E8', sent: '#FF9F0A', unconfirmed: '#FF9F0A', done: '#30D158', failed: '#FF453B', timeout: '#FF453B' };
const PC_MODES = [
  ['turbo', 'Turbo', 'Sharp text, only changes are sent · best for most things'],
  ['computer', 'Classic', 'Whole screenshots · most compatible'],
  ['video', 'Video', 'H.264 stream · smoothest motion'],
  ['hybrid', 'Hybrid', 'Smooth video with crisp text painted over it'],
  ['super', 'Super', 'Its own channel · aims for 1080p / 15 fps'],
];
const Q_OPTS = [[0, 'Best'], [2, 'Smooth'], [4, 'Fastest']];
const PIC_OPTS = [['fast', 'Fast'], ['clear', 'Clear'], ['text', 'Text']];

// 24×24 stroked line icons.
const ICONS = {
  rotate: ['M4 12a8 8 0 1 1 3 6.2', 'M4 19v-5h5'],
  monitor: ['M3 5h18v11H3z', 'M9 20h6', 'M12 16v4'],
  bolt: ['M13 3 4 14h6l-1 7 9-11h-6z'],
  film: ['M4 4h16v16H4z', 'M4 9h16', 'M4 15h16', 'M9 4v16', 'M15 4v16'],
  globe: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M3 12h18', 'M12 3c2.5 2.5 2.5 15 0 18', 'M12 3c-2.5 2.5-2.5 15 0 18'],
  keyboard: ['M3 6h18v12H3z', 'M7 10h.01', 'M11 10h.01', 'M15 10h.01', 'M7 14h10'],
  kbdown: ['M3 4h18v10H3z', 'M7 8h.01', 'M11 8h.01', 'M15 8h.01', 'M9 18l3 3 3-3'],
  cursor: ['M5 3l5 16 2-6 6-2z'],
  hand: ['M8 11V5a1.5 1.5 0 0 1 3 0v5', 'M11 10V4a1.5 1.5 0 0 1 3 0v6', 'M14 10V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.5-2L5 15a1.5 1.5 0 0 1 2.3-1.9L8 14'],
  trackpad: ['M4 5h16v14H4z', 'M4 15h16', 'M12 15v4'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  dots: ['M12 5h.01', 'M12 12h.01', 'M12 19h.01'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  screens: ['M3 5h12v9H3z', 'M9 18h4', 'M17 9h4v8h-6v-5'],
  refresh: ['M20 11a8 8 0 1 0-1 5', 'M20 5v6h-6'],
  enter: ['M20 6v5a3 3 0 0 1-3 3H5', 'M9 10l-4 4 4 4'],
  backspace: ['M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9L2 12z', 'M17 9l-5 6', 'M12 9l5 6'],
  chevL: ['M15 6l-6 6 6 6'],
  chevR: ['M9 6l6 6-6 6'],
  chevD: ['M6 9l6 6 6-6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  settings: ['M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M19 12a7 7 0 0 0-.1-1l2-1.6-2-3.4-2.3 1a7 7 0 0 0-1.7-1L16.5 3h-4l-.4 2.4a7 7 0 0 0-1.7 1l-2.3-1-2 3.4 2 1.6a7 7 0 0 0 0 2l-2 1.6 2 3.4 2.3-1a7 7 0 0 0 1.7 1l.4 2.4h4l.4-2.4a7 7 0 0 0 1.7-1l2.3 1 2-3.4-2-1.6a7 7 0 0 0 .1-1z'],
  check: ['M5 13l4 4 10-11'],
  power: ['M12 3v9', 'M6.3 6.3a8 8 0 1 0 11.4 0'],
  lock: ['M6 11h12v9H6z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  log: ['M5 4h14v16H5z', 'M8 8h8', 'M8 12h8', 'M8 16h5'],
  gauge: ['M4 15a8 8 0 1 1 16 0', 'M12 15l4-5'],
  info: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 11v5', 'M12 8h.01'],
  expand: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  scrollUp: ['M12 19V5', 'M6 11l6-6 6 6'],
  scrollDown: ['M12 5v14', 'M6 13l6 6 6-6'],
  eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
};
function Ico({ name, size = 20, color = '#fff', sw = 2 }) {
  const paths = ICONS[name] || [];
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {paths.map((d, i) => <Path key={i} d={d} stroke={color} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />)}
    </Svg>
  );
}
const shortErr = (s) => String(s || '').replace(/^CloudKit \d+:\s*/, '').slice(0, 70);
const MAX_ZOOM = 6;
const ago = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};
const tap = () => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => {}); };

// Hidden-input typing: the field always holds one of two equal-length sentinels (they alternate so a reset always
// re-renders); whatever is added is typed on the PC, whatever is deleted is a Backspace.
const SENT_A = '________', SENT_B = '--------';

export default function ICloudRemoteScreen() {
  const t = useTheme();
  const s = styles(t);
  const dark = useColorScheme() === 'dark';
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();

  // ---------- where we are: device list → (PIN) → session ----------
  const [phase, setPhase] = useState('list');        // 'list' | 'session'
  const [device, setDevice] = useState('pc');        // 'pc' | 'web'
  const [mode, setMode] = useState('turbo');         // computer | turbo | video | hybrid | super | web
  const [webVideoOn, setWebVideoOn] = useState(false);
  const inSession = phase === 'session';
  // Super has its own iCloud container that only the phone's own connection can reach. On the signed web route it runs
  // on the normal video channel instead, so picking it always gives a picture.
  const superWeb = mode === 'super' && routeInfo().signed;
  const r = useICloudRemote(mode === 'web' ? 'WEB' : null, inSession, mode === 'turbo', mode === 'video' || superWeb || mode === 'hybrid' || (mode === 'web' && webVideoOn), mode === 'hybrid', mode === 'super' && !superWeb);
  const isTurbo = mode === 'turbo';
  const isHybrid = mode === 'hybrid';
  const isSuper = mode === 'super' && !superWeb;
  const isVideo = mode === 'video' || superWeb || isHybrid;
  const webVid = mode === 'web' && webVideoOn;
  const usingVideo = isVideo || webVid || isSuper;
  const [vidPlaying, setVidPlaying] = useState(false);
  const onVidStat = useCallback((m) => {
    if (m.t === 'playing') setVidPlaying(true);
    else if (m.t === 'err' && m.m) r.pushLog && r.pushLog('error', 'video player: ' + m.m);
  }, [r]);
  const [boxDim, setBoxDim] = useState({ w: 0, h: 0 });

  useEffect(() => { AsyncStorage.getItem(LAST_MODE_KEY).then((v) => { if (v && PC_MODES.some(([m]) => m === v)) setMode((cur) => (cur === 'web' ? cur : v)); }).catch(() => {}); }, []);
  const choosePcMode = useCallback((m) => { setMode(m); AsyncStorage.setItem(LAST_MODE_KEY, m).catch(() => {}); }, []);

  // ---------- full screen while in a session: no tab bar, no status bar ----------
  useEffect(() => {
    navigation.setOptions({ tabBarStyle: inSession ? { display: 'none' } : tabBarBase(dark) });
  }, [navigation, inSession, dark]);
  useFocusEffect(useCallback(() => () => { navigation.setOptions({ tabBarStyle: tabBarBase(dark) }); }, [navigation, dark]));

  // ---------- device list: who is online (the bridge's heartbeat record) ----------
  const [hosts, setHosts] = useState({});
  const [hostsAt, setHostsAt] = useState(0);
  const [hostsErr, setHostsErr] = useState('');
  const [listBusy, setListBusy] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const refreshHosts = useCallback(async () => {
    if (!r.cfg.container || !r.cfg.room) return;
    setListBusy(true);
    try { const h = await lookupHosts(r.cfg, [r.cfg.room]); setHosts(h); setHostsErr(''); setHostsAt(Date.now()); }
    catch (e) { setHostsErr(shortErr(e && e.message ? e.message : e)); }
    finally { setListBusy(false); }
  }, [r.cfg]);
  useEffect(() => {
    if (inSession || !r.loaded || !r.signedIn) return undefined;
    const id = setTimeout(() => { r.sendCmd('shot'); }, 400);   // wakes the PC bridge (it checks every 2s when idle, every ~0.1s once woken)
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inSession, r.loaded, r.signedIn]);
  useEffect(() => {
    if (inSession) return undefined;
    refreshHosts();
    const id = setInterval(refreshHosts, 12000);
    return () => clearInterval(id);
  }, [inSession, refreshHosts]);
  // During a session: read the PC bridge's heartbeat every 5s for the status panel ("which link is down?").
  const [sessHb, setSessHb] = useState(null);
  const hbOkAtRef = useRef(0);
  const [hbErr, setHbErr] = useState('');
  useEffect(() => {
    if (!inSession) return undefined;
    let stop = false;
    hbOkAtRef.current = 0; setHbErr('');
    const tick = async () => {
      try {
        const h = await lookupHosts(r.cfg, [r.cfg.room]);
        if (stop) return;
        hbOkAtRef.current = Date.now(); setHbErr(''); setSessHb(h[r.cfg.room] || null);
      } catch (e) { if (!stop) setHbErr(shortErr(e && e.message ? e.message : e)); }
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => { stop = true; clearInterval(id); };
  }, [inSession, r.cfg]);
  const pcHb = (inSession && sessHb) || hosts[r.cfg.room];
  const pcOnline = !!pcHb && Date.now() - pcHb.at < ONLINE_MS;
  const pcName = (pcHb && pcHb.host) || 'My PC';

  // ---------- PIN ----------
  const [pinHash, setPinHash] = useState(BUILT_PIN_HASH);
  const [remembered, setRemembered] = useState(false);
  const [pinFor, setPinFor] = useState(null);        // the device id the PIN dialog is open for
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [pinErr, setPinErr] = useState('');
  const [rememberPin, setRememberPin] = useState(true);
  const pinFails = useRef({ n: 0, until: 0 });
  useEffect(() => {
    (async () => {
      let h = BUILT_PIN_HASH;
      if (!h) { try { h = (await AsyncStorage.getItem(LOCAL_PIN_KEY)) || ''; } catch (e) { h = ''; } setPinHash(h); }
      try { const ok = await AsyncStorage.getItem(PIN_OK_KEY); setRemembered(!!h && ok === h); } catch (e) {}
    })();
  }, []);
  const startSession = useCallback((dev) => {
    setDevice(dev);
    if (dev === 'web') setMode('web');
    else setMode((cur) => (cur === 'web' ? 'turbo' : cur));
    setPhase('session');
  }, []);
  const openDevice = useCallback((dev) => {
    tap();
    if (pinHash && remembered) { startSession(dev); return; }
    setPin(''); setPin2(''); setPinErr(''); setPinFor(dev);
  }, [pinHash, remembered, startSession]);
  const submitPin = useCallback(async () => {
    const now = Date.now();
    if (now < pinFails.current.until) { setPinErr(`Too many tries. Wait ${Math.ceil((pinFails.current.until - now) / 1000)}s.`); return; }
    const p = pin.trim();
    if (!pinHash) {                                   // this build has no PIN: set one for this device
      if (!/^\d{4,12}$/.test(p)) { setPinErr('Use 4 to 12 digits.'); return; }
      if (p !== pin2.trim()) { setPinErr('The two PINs don’t match.'); return; }
      const h = sha256Hex(PIN_SALT + p);
      await AsyncStorage.setItem(LOCAL_PIN_KEY, h).catch(() => {});
      setPinHash(h);
      if (rememberPin) { await AsyncStorage.setItem(PIN_OK_KEY, h).catch(() => {}); setRemembered(true); }
      const dev = pinFor; setPinFor(null); startSession(dev); return;
    }
    if (sha256Hex(PIN_SALT + p) !== pinHash) {
      pinFails.current.n++;
      if (pinFails.current.n >= 5) { pinFails.current = { n: 0, until: now + 30000 }; setPinErr('Incorrect PIN. Locked for 30 seconds.'); }
      else setPinErr('Incorrect PIN. Try again.');
      setPin('');
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      return;
    }
    pinFails.current = { n: 0, until: 0 };
    if (rememberPin) { await AsyncStorage.setItem(PIN_OK_KEY, pinHash).catch(() => {}); setRemembered(true); }
    const dev = pinFor; setPinFor(null); startSession(dev);
  }, [pin, pin2, pinHash, rememberPin, pinFor, startSession]);
  const forgetPin = useCallback(async () => {
    await AsyncStorage.removeItem(PIN_OK_KEY).catch(() => {});
    setRemembered(false);
  }, []);

  // ---------- session chrome: options drawer, floating action button, sheets ----------
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(drawerAnim, { toValue: drawerOpen ? 1 : 0, duration: drawerOpen ? 240 : 190, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [drawerOpen, drawerAnim]);
  const [fabOpen, setFabOpen] = useState(false);
  const [fabShown, setFabShown] = useState(true);
  const [typeBarOn, setTypeBarOn] = useState(true);   // the always-there typing bar at the bottom of a session
  const [barText, setBarText] = useState('');
  const [barFocused, setBarFocused] = useState(false);
  useEffect(() => { AsyncStorage.getItem('rc_typebar_v1').then((v) => { if (v === 'off') setTypeBarOn(false); }).catch(() => {}); }, []);
  const changeTypeBar = useCallback((on) => { setTypeBarOn(on); AsyncStorage.setItem('rc_typebar_v1', on ? 'on' : 'off').catch(() => {}); }, []);
  const [secOpen, setSecOpen] = useState({ display: true, input: false, displays: false, keys: false, web: true, more: false });
  const toggleSec = (k) => setSecOpen((o) => ({ ...o, [k]: !o[k] }));
  const [kbOpen, setKbOpen] = useState(false);       // "Type text" sheet
  const [keysOpen, setKeysOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [dragMode, setDragMode] = useState(false);
  const [picMode, setPicMode] = useState('fast');
  const [precision, setPrecision] = useState(false); // trackpad mode (relative, fine) vs touch mode (tap where you touch)
  const precisionRef = useRef(false);
  useEffect(() => { precisionRef.current = precision; }, [precision]);
  // Phone held upright: the PC picture is turned on its side so it fills the phone (about 3x bigger targets).
  const [rotPref, setRotPref] = useState(null);       // null = automatic
  const rotRef = useRef(false);
  const outerRef = useRef({ w: 1, h: 1 });
  const [outerDim, setOuterDim] = useState({ w: 0, h: 0 });
  const [webUrl, setWebUrl] = useState('');

  // the floating button fades back when you haven't touched anything for a few seconds
  const chromeOpacity = useRef(new Animated.Value(1)).current;
  const hideTimerRef = useRef(null);
  const showChrome = useCallback(() => {
    clearTimeout(hideTimerRef.current);
    Animated.timing(chromeOpacity, { toValue: 1, duration: 140, useNativeDriver: true }).start();
    hideTimerRef.current = setTimeout(() => {
      Animated.timing(chromeOpacity, { toValue: 0.4, duration: 450, useNativeDriver: true }).start();
    }, 3200);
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
    const mx = ((zz - 1) * bw) / 2, my = ((zz - 1) * bh) / 2;
    const cx = Math.max(-mx, Math.min(mx, x)), cy = Math.max(-my, Math.min(my, y));
    zoomRef.current = zz; offRef.current = { x: cx, y: cy };
    setZoom(zz); setOff({ x: cx, y: cy });
  }, []);
  const zoomBy = useCallback((k) => {
    const z0 = zoomRef.current, z1 = Math.max(1, Math.min(MAX_ZOOM, z0 * k));
    const f = z1 / z0;
    applyZP(z1, offRef.current.x * f, offRef.current.y * f);
  }, [applyZP]);

  // ---------- live refs for the (once-created) PanResponder ----------
  const frameRef = useRef(null);
  const sendRef = useRef(r.sendCmd);
  const dragModeRef = useRef(false);
  useEffect(() => { frameRef.current = r.frame; }, [r.frame]);
  useEffect(() => { sendRef.current = r.sendCmd; }, [r.sendCmd]);
  useEffect(() => { dragModeRef.current = dragMode; }, [dragMode]);
  const webRef = useRef(false);
  useEffect(() => { webRef.current = mode === 'web'; }, [mode]);
  const closeFabRef = useRef(() => {});
  closeFabRef.current = () => { if (fabOpen) setFabOpen(false); };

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
  const [marks, setMarks] = useState([]);
  const marksRef = useRef([]);
  const markId = useRef(0);
  const inflight = useRef(0);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const [cursor, setCursor] = useState(null);
  const cursorRef = useRef(null);
  useEffect(() => { cursorRef.current = cursor; }, [cursor]);

  const commit = useCallback(() => setMarks(marksRef.current.slice()), []);
  const showToast = useCallback((text, tone) => {
    setToast({ text, tone });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), tone === 'bad' ? 4200 : 2600);
  }, []);
  const patchMark = useCallback((id, patch) => {
    marksRef.current = marksRef.current.map((m) => (m.id === id ? { ...m, ...patch } : m));
    commit();
  }, [commit]);

  // fire(kind, extra, at, opts): send a command with feedback. Successes stay quiet (a green ring / nothing);
  // only failures pop a message, so the full-screen picture stays clean.
  const fire = useCallback((kind, extra, at, opts = {}) => {
    const id = ++markId.current;
    const name = opts.label || NAMES[kind] || kind;
    marksRef.current = [...marksRef.current.slice(-9), {
      id, kind, name, x: at ? at.x : null, y: at ? at.y : null,
      state: 'sending', t0: Date.now(), seq: 0, quiet: opts.quiet !== false,
    }];
    commit();
    inflight.current++;
    Promise.resolve(sendRef.current(kind, extra)).then((res) => {
      inflight.current = Math.max(0, inflight.current - 1);
      if (res && res.ok) patchMark(id, { state: 'sent', seq: res.seq, tSent: Date.now() });
      else {
        patchMark(id, { state: 'failed', tDone: Date.now() });
        showToast(`${name} not sent${res && res.error ? ': ' + shortErr(res.error) : ''}`, 'bad');
      }
    }).catch(() => { inflight.current = Math.max(0, inflight.current - 1); });
  }, [commit, patchMark, showToast]);
  const announce = useCallback((kind, extra, label) => { fire(kind, extra, null, { label, quiet: false }); showToast(label, 'wait'); }, [fire, showToast]);

  const rawSend = useCallback((kind, extra) => {
    inflight.current++;
    Promise.resolve(sendRef.current(kind, extra)).finally(() => { inflight.current = Math.max(0, inflight.current - 1); });
  }, []);

  // Network diagnostic: CKAsset write vs a plain string field of the same ~2MB, from whatever Wi-Fi you're on.
  const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const runNetworkTest = useCallback(async () => {
    if (!hasAssetTest) { showToast('This build is missing the network-test code — rebuild first', 'bad'); return; }
    const BYTES = 2 * 1024 * 1024;
    const chars = Math.ceil(BYTES / 3) * 4;
    let str = '';
    for (let i = 0; i < chars; i++) str += BASE64_CHARS[(Math.random() * 64) | 0];
    while (str.length % 4) str += '=';
    showToast('Running network test (~2MB each way)…', 'wait');
    try {
      const assetMs = await nativeAssetWriteTest('nettest-asset', str);
      const strMs = await nativeStringWriteTest('nettest-string', str);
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
        changed = true; showToast(`${m.name} timed out before reaching iCloud`, 'bad');
        return { ...m, state: 'failed', tDone: now };
      }
      if (m.state === 'sent') {
        if (ack && m.seq && ack >= m.seq) { changed = true; return { ...m, state: 'done', tDone: now }; }
        const age = now - (m.tSent || m.t0);
        if (ack && age > 15000) {
          changed = true; showToast(`${m.name}: no reply from the PC — is the bridge running?`, 'bad');
          return { ...m, state: 'timeout', tDone: now };
        }
        if (!ack && age > 3500) { changed = true; return { ...m, state: 'unconfirmed', tDone: now }; }
      }
      return m;
    }).filter((m) => !m.tDone || now - m.tDone < (m.state === 'done' ? 700 : 2400));
    if (changed || next.length !== marksRef.current.length) { marksRef.current = next; commit(); }
    else marksRef.current = next;
  }, [commit, showToast]);

  useEffect(() => { settle(); }, [r.frame, settle]);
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

  // ---------- touch: tap clicks · hold right-clicks · drag moves (or scrolls on Web) · pinch zooms ----------
  const g = useRef({}).current;
  const dist = (a, b) => Math.hypot(a.locationX - b.locationX, a.locationY - b.locationY) || 1;
  // touch position inside the (possibly turned) picture area
  const P = (t) => (rotRef.current
    ? { locationX: t.locationY, locationY: (outerRef.current.w > 1 ? outerRef.current.w : box.current.h) - t.locationX }
    : { locationX: t.locationX, locationY: t.locationY });
  const startPinch = (ts) => {
    clearTimeout(g.longTimer);
    if (g.tracking && dragModeRef.current) rawSend('up', {});
    g.tracking = false; g.multi = true;
    const a = P(ts[0]), b = P(ts[1]);
    const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
    const cx = box.current.w / 2, cy = box.current.h / 2;
    const z0 = zoomRef.current, o = offRef.current;
    // zoomed in: two fingers zoom + pan the picture. Not zoomed: wait to see if it is a pinch or a scroll.
    g.pinch = { d0: dist(a, b), z0, ax: cx + (mx - cx - o.x) / z0, ay: cy + (my - cy - o.y) / z0,
      mode: (z0 > 1.01 || webRef.current) ? 'zoom' : null, mx0: mx, my0: my, sx: mx, sy: my };
  };
  const updatePinch = (ts) => {
    const a = P(ts[0]), b = P(ts[1]), p = g.pinch;
    const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
    const cx = box.current.w / 2, cy = box.current.h / 2;
    if (!p.mode) {
      const ratio = dist(a, b) / p.d0;
      if (Math.abs(ratio - 1) > 0.14) p.mode = 'zoom';
      else if (Math.hypot(mx - p.mx0, my - p.my0) > 14) {
        p.mode = 'scroll';
        // the wheel turns where the PC's pointer is, so park it under the fingers first (trackpad mode keeps its pointer)
        if (!precisionRef.current) { const at = mapPt(p.mx0, p.my0); if (at) { rawSend('move', at); setCursor(at); } }
      } else return;
    }
    if (p.mode === 'scroll') {
      const f = frameRef.current; if (!f) return;
      const scale = Math.min(box.current.w / f.w, box.current.h / f.h) || 1;
      const dYpc = (my - p.sy) / scale;
      if (Math.abs(dYpc) >= 50 && inflight.current <= 3) {
        p.sy = my;
        rawSend('wheel', { dy: Math.round(-dYpc / 6) });
      }
      return;
    }
    const z = Math.max(1, Math.min(MAX_ZOOM, (p.z0 * dist(a, b)) / p.d0));
    applyZP(z, mx - cx - z * (p.ax - cx), my - cy - z * (p.ay - cy));
  };
  // A click is sent the moment the finger lifts (no waiting to see if a second tap follows); a quick second tap in
  // the same spot becomes ONE double-click command on the PC.
  const clickAt = (p, at) => {
    setCursor(p);
    tap();
    const now = Date.now(), lt = g.lastTap;
    if (lt && now - lt.t < 320 && Math.hypot(at.x - lt.lx, at.y - lt.ly) < 30) {
      g.lastTap = null; fire('dblclick', p, at, { label: 'Double-click' });
    } else {
      g.lastTap = { t: now, lx: at.x, ly: at.y }; fire('click', p, at);
    }
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        showChrome(); closeFabRef.current();
        const ts = e.nativeEvent.touches;
        g.moved = false; g.tracking = false; g.longFired = false; g.pinch = null; g.multi = false; g.last = null; g.webDragged = false;
        if (ts && ts.length >= 2) { startPinch(ts); return; }
        const { locationX: lx, locationY: ly } = P(e.nativeEvent);
        g.start = { lx, ly }; g.t0 = Date.now(); g.maxD = 0;
        g.longTimer = setTimeout(() => {
          if (g.moved || g.multi) return;
          const p = (precisionRef.current && cursorRef.current) ? cursorRef.current : mapPt(lx, ly);
          if (p) {
            g.longFired = true; setCursor(p);
            if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
            fire('rightclick', p, { x: lx, y: ly });
          }
        }, 450);
      },
      onPanResponderMove: (e, gs) => {
        const ts = e.nativeEvent.touches;
        if (ts && ts.length >= 2) { if (!g.pinch) startPinch(ts); else updatePinch(ts); return; }
        if (g.multi) return;
        if (webRef.current) {
          const { locationX: wx, locationY: wy } = P(e.nativeEvent);
          if (!g.tracking) {
            if (Math.abs(gs.dx) < 12 && Math.abs(gs.dy) < 12) return;
            g.tracking = true; g.webDragged = true; clearTimeout(g.longTimer);
            g.lastDragX = g.start.lx; g.lastDragY = g.start.ly;
          }
          const f = frameRef.current; if (!f) return;
          const scale = Math.min(box.current.w / f.w, box.current.h / f.h) || 1;
          const dY = wy - g.lastDragY, dX = wx - g.lastDragX;
          if ((Math.abs(dY) >= 6 || Math.abs(dX) >= 6) && inflight.current <= 3) {
            g.lastDragX = wx; g.lastDragY = wy;
            rawSend('wheel', { dy: Math.round(-(dY / scale)), dx: Math.round(-(dX / scale)) });
          }
          return;
        }
        const { locationX: lx, locationY: ly } = P(e.nativeEvent);
        g.maxD = Math.max(g.maxD || 0, Math.hypot(lx - g.start.lx, ly - g.start.ly));
        if (!g.tracking) {
          // a finger always wobbles a little: a short, small slide is still a tap (see release)
          if (Math.abs(gs.dx) < 10 && Math.abs(gs.dy) < 10) return;
          if (!dragModeRef.current && Date.now() - g.t0 < 220 && g.maxD < 20) return;
          g.moved = true; g.tracking = true; clearTimeout(g.longTimer);
          if (precisionRef.current) {
            g.precPos = cursorRef.current || mapPt(g.start.lx, g.start.ly);
            g.precPrev = { lx, ly }; g.precT = Date.now();
          }
          if (dragModeRef.current) {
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
            // slow finger = fine aiming, fast finger = crosses the screen in one swipe
            const tNow = Date.now(), dt = Math.max(8, tNow - (g.precT || tNow));
            const speed = Math.hypot(lx - g.precPrev.lx, ly - g.precPrev.ly) / dt;   // points per ms
            const k = Math.max(0.4, Math.min(2.2, 0.4 + speed * 1.8));
            const nx = Math.max(0, Math.min(f.w, g.precPos.x + (p.x - pPrev.x) * k));
            const ny = Math.max(0, Math.min(f.h, g.precPos.y + (p.y - pPrev.y) * k));
            target = { x: nx, y: ny };
            g.precPos = target; g.precPrev = { lx, ly }; g.precT = tNow;
            target = { x: Math.round(nx), y: Math.round(ny) };
            // zoomed in: the picture follows the pointer so it never leaves the screen
            const z = zoomRef.current;
            if (z > 1.01) {
              const bw = box.current.w, bh = box.current.h, o = offRef.current;
              const sc = Math.min(bw / f.w, bh / f.h);
              const sx = bw / 2 + o.x + z * ((bw - f.w * sc) / 2 + nx * sc - bw / 2);
              const sy = bh / 2 + o.y + z * ((bh - f.h * sc) / 2 + ny * sc - bh / 2);
              const M = 44; let ox = o.x, oy = o.y;
              if (sx < M) ox += M - sx; else if (sx > bw - M) ox -= sx - (bw - M);
              if (sy < M) oy += M - sy; else if (sy > bh - M) oy -= sy - (bh - M);
              if (ox !== o.x || oy !== o.y) applyZP(z, ox, oy);
            }
          }
        }
        setCursor(target);
        const now = Date.now(), L = g.last;
        if (L && (now - L.t < 250 || Math.hypot(lx - L.lx, ly - L.ly) < 4)) return;
        if (inflight.current > 4) return;
        g.last = { t: now, lx, ly };
        rawSend('move', target);
      },
      onPanResponderRelease: (e) => {
        clearTimeout(g.longTimer);
        const { locationX: lx, locationY: ly } = P(e.nativeEvent);
        if (g.multi) { g.pinch = null; g.multi = false; return; }
        if (webRef.current) {
          if (g.longFired) { g.tracking = false; g.webDragged = false; return; }
          if (g.webDragged || g.tracking) { g.tracking = false; g.webDragged = false; return; }
          const p = mapPt(g.start.lx, g.start.ly);
          if (p) clickAt(p, { x: g.start.lx, y: g.start.ly });
          return;
        }
        if (g.tracking) {
          const p = (precisionRef.current && g.precPos) ? g.precPos : mapPt(lx, ly);
          if (dragModeRef.current) {
            if (p) rawSend('move', { ...p });
            fire('up', {}, { x: lx, y: ly }, { label: 'Drag' });
          } else if (p) {
            fire('move', { ...p, final: true }, { x: lx, y: ly }, { label: 'Move' });
          }
          if (p) setCursor(p);
          g.tracking = false; g.precPos = null; g.precPrev = null;
          return;
        }
        if (g.longFired) return;
        const p = (precisionRef.current && cursorRef.current) ? cursorRef.current : mapPt(g.start.lx, g.start.ly);
        if (p) clickAt(p, { x: g.start.lx, y: g.start.ly });
      },
      onPanResponderTerminate: () => {
        clearTimeout(g.longTimer);
        if (g.tracking && dragModeRef.current) rawSend('up', {});
        g.tracking = false; g.multi = false; g.pinch = null; g.precPos = null; g.precPrev = null; g.webDragged = false;
      },
    })
  ).current;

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

  // ---------- on-screen keyboard: type straight into the PC, key by key ----------
  const kbRef = useRef(null);
  const [kbActive, setKbActive] = useState(false);
  const [kbHeight, setKbHeight] = useState(0);
  const floatTold = useRef(false);
  const [kbVal, setKbVal] = useState(SENT_A);
  const sentRef = useRef(SENT_A);
  const typeBuf = useRef('');
  const typeTimer = useRef(null);
  const [mods, setMods] = useState({ ctrl: false, alt: false, shift: false, win: false });
  const modsRef = useRef(mods);
  useEffect(() => { modsRef.current = mods; }, [mods]);
  useEffect(() => {
    const showEv = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEv = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    // Only a docked keyboard (full width, touching the bottom edge) pushes the bars up. The iPad's small floating
    // keyboard covers nothing in particular; lifting by its height left the typing bar stranded mid-screen.
    const onFrame = (e) => {
      const k = e && e.endCoordinates; if (!k) return;
      if (Platform.OS !== 'ios') { setKbHeight(k.height || 0); return; }
      const f = keyboardFit(k, Dimensions.get('window'));
      setKbHeight(f.lift);
      if (f.floating && !floatTold.current) { floatTold.current = true; showToast('Keyboard is floating. Spread two fingers on it to put it back at the bottom', 'wait'); }
    };
    const a = Keyboard.addListener(showEv, onFrame);
    // Floating the iPad keyboard also reports "hide" while you are still typing, so on iOS the key row closes when the
    // typing field loses focus instead.
    const b = Keyboard.addListener(hideEv, () => { setKbHeight(0); if (Platform.OS !== 'ios') setKbActive(false); });
    const c = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillChangeFrame', onFrame) : null;
    return () => { a.remove(); b.remove(); if (c) c.remove(); };
  }, []);
  const resetKb = () => { const n = sentRef.current === SENT_A ? SENT_B : SENT_A; sentRef.current = n; setKbVal(n); };
  const flushTyping = useCallback(() => {
    clearTimeout(typeTimer.current);
    const txt = typeBuf.current; typeBuf.current = '';
    if (txt) fire('type', { text: txt }, null, { label: 'Typing' });
  }, [fire]);
  const comboName = (m, key) => [m.ctrl && 'CTRL', m.alt && 'ALT', m.shift && 'SHIFT', m.win && 'WIN', key].filter(Boolean).join('+');
  const sendKeyNow = useCallback((name, label) => {
    flushTyping();
    const m = modsRef.current;
    const anyMod = m.ctrl || m.alt || m.shift || m.win;
    fire('key', { text: anyMod ? comboName(m, name) : name }, null, { label: label || name });
    if (anyMod) setMods({ ctrl: false, alt: false, shift: false, win: false });
  }, [flushTyping, fire]);
  const onKbText = (v) => {
    const sent = sentRef.current;
    if (v === sent) return;
    showChrome();
    let added = '', removed = 0;
    if (v.startsWith(sent)) added = v.slice(sent.length);
    else if (sent.startsWith(v)) removed = sent.length - v.length;
    else if (v.length >= sent.length) added = v.slice(sent.length);
    else removed = sent.length - v.length;
    resetKb();
    if (removed) { for (let i = 0; i < removed; i++) sendKeyNow('BACKSPACE', 'Backspace'); return; }
    if (!added) return;
    const m = modsRef.current;
    if (m.ctrl || m.alt || m.win) {                        // Ctrl/Alt/Win held from the key row → one shortcut
      const ch = added[0].toUpperCase();
      if (/^[A-Z0-9]$/.test(ch)) { sendKeyNow(ch, comboName(m, ch)); return; }
    }
    if (m.shift) { added = added[0].toUpperCase() + added.slice(1); setMods((x) => ({ ...x, shift: false })); }
    typeBuf.current += added;
    clearTimeout(typeTimer.current);
    typeTimer.current = setTimeout(flushTyping, 140);      // a quick burst of keys goes as one write
  };
  const openKeyboard = () => {
    setFabOpen(false); setKbActive(true); resetKb();
    setTimeout(() => kbRef.current && kbRef.current.focus(), 30);
  };
  const closeKeyboard = () => { flushTyping(); Keyboard.dismiss(); if (kbRef.current) kbRef.current.blur(); setKbActive(false); };

  // ---------- status ----------
  const needsSetup = !r.cfg.container || !r.cfg.room || (!r.native && !r.cfg.token);
  const errish = /error|fail|401|403|AUTHENTICATION|unauthenticated|CloudKit \d|No answer from|iCloud is busy|refused/i.test(r.status || '');
  const turboLive = isTurbo && !!(r.turboView && r.turboView.base);
  const cachedOnly = !!(r.frame && r.frame.cached) && !turboLive && !usingVideo;
  const activeVideoInfo = isSuper ? r.superInfo : r.videoInfo;
  const activeVideoSinkRef = isSuper ? r.superSinkRef : r.videoSinkRef;
  const frameAgeS = usingVideo
    ? (activeVideoInfo && activeVideoInfo.aliveAt ? Math.max(0, Math.round((Date.now() - activeVideoInfo.aliveAt) / 1000)) : null)
    : isTurbo
    ? (turboLive && r.turboInfo.aliveAt ? Math.max(0, Math.round((Date.now() - r.turboInfo.aliveAt) / 1000)) : null)
    : (r.frame && !cachedOnly ? Math.max(0, Math.round((Date.now() - (r.frame.rxAt || r.frame.ts)) / 1000)) : null);
  const stale = frameAgeS != null && frameAgeS > 40;
  const reconnecting = r.connected && (r.stalled || (!isTurbo && !usingVideo && r.frame && !cachedOnly && frameAgeS > 8));
  const videoLive = usingVideo && r.connected && vidPlaying;
  useEffect(() => { if (!usingVideo) setVidPlaying(false); }, [usingVideo]);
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
  const sub = usingVideo
    ? (!r.connected ? 'Not connected' : videoLive ? (stale ? `No picture for ${frameAgeS}s` : `Live · video · ${activeVideoInfo.kbs} KB/s`) : (errish ? 'Can’t reach iCloud' : 'Starting video…'))
    : cachedOnly ? (r.connected ? 'Reconnecting…' : 'Paused')
    : reconnecting ? 'Reconnecting…'
    : (isTurbo && turboLive) ? (stale ? `No picture for ${frameAgeS}s` : `Live · ${r.turboInfo.fps} fps · ${r.turboInfo.kbs} KB/s`)
    : r.frame ? (stale ? `Frozen ${frameAgeS}s` : (frameAgeS <= 2 ? (fps >= 2 ? `Live · ${fps} fps` : 'Live') : `Live · ${frameAgeS}s`))
    : r.connected ? (errish ? 'Can’t reach iCloud' : 'Waiting for the PC…') : 'Not connected';
  const isPhone = Math.min(winW, winH) < 600;
  const kbUp = kbHeight > 0 && (barFocused || kbActive);
  const rot = (rotPref == null ? (isPhone && winH > winW) : rotPref) && !kbUp && mode !== 'web';
  const oW = outerDim.w || winW, oH = outerDim.h || Math.max(1, winH - 60);   // until the first layout pass reports in
  const rotPrev = useRef(rot);
  useEffect(() => {
    rotRef.current = rot;
    const ow = oW, oh = oH;
    const b = rot ? { w: oh, h: ow } : { w: ow, h: oh };
    box.current = b; setBoxDim(b);
    if (rotPrev.current !== rot) { rotPrev.current = rot; applyZP(1, 0, 0); }
  }, [rot, oW, oH, applyZP]);
  const hasPicture = usingVideo ? videoLive : (turboLive || !!(r.frame && r.frame.jpeg));
  const liveDot = errish ? t.red : (hasPicture && !stale) ? '#30D158' : r.connected ? '#FF9F0A' : '#8E8E93';
  const deviceName = device === 'web' ? 'Web browser' : pcName;

  // ---------- status panel: every link between this iPad and the PC, one line each ----------
  const ackAtRef = useRef(0); const ackSeenRef = useRef(0);
  const curAck = r.frame && r.frame.ack > 0 ? r.frame.ack : 0;
  if (curAck && curAck !== ackSeenRef.current) { ackSeenRef.current = curAck; ackAtRef.current = Date.now(); }
  const GREEN = '#30D158', AMBER = '#FF9F0A', RED = '#FF453B', GREY = '#8E8E93';
  const secs = (ms) => { const n = Math.max(0, Math.round(ms / 1000)); return n < 90 ? `${n}s` : n < 5400 ? `${Math.round(n / 60)} min` : `${Math.round(n / 3600)} h`; };
  const health = (() => {
    const now = Date.now(), rows = [];
    const cloudOk = hbOkAtRef.current && now - hbOkAtRef.current < 13000;
    rows.push(!hbOkAtRef.current && !hbErr
      ? { k: 'cloud', c: AMBER, label: isPhone ? 'iCloud from this iPhone' : 'iCloud from this iPad', text: 'Checking…' }
      : cloudOk ? { k: 'cloud', c: GREEN, label: isPhone ? 'iCloud from this iPhone' : 'iCloud from this iPad', text: routeInfo().signed ? (routeInfo().onNative ? 'Connected · phone route (web route failed)' : 'Connected · web route') : backupPath().active ? (r.cfg.webAuthToken ? 'Connected · backup path' : 'Connected · backup path (picture only)') : 'Connected' }
      : { k: 'cloud', c: RED, label: isPhone ? 'iCloud from this iPhone' : 'iCloud from this iPad', text: hbErr ? `Not reachable · ${hbErr}` : 'Not answering' });
    const hb = sessHb, hbAge = hb ? now - hb.at : Infinity;
    const pcUp = !!hb && hbAge < 50000;
    rows.push(!cloudOk && !hb ? { k: 'pc', c: GREY, label: 'PC bridge', text: 'Unknown until iCloud answers' }
      : pcUp ? { k: 'pc', c: GREEN, label: 'PC bridge', text: `Online · checked in ${secs(hbAge)} ago` }
      : hb ? { k: 'pc', c: RED, label: 'PC bridge', text: `Not checking in · last seen ${secs(hbAge)} ago. The PC is off, asleep or has no internet.` }
      : { k: 'pc', c: RED, label: 'PC bridge', text: 'Never seen. Is icloud-agent running on the PC?' });
    if (device === 'pc') {
      const capOk = pcUp && hb.agent && (hb.cap == null || hb.cap < 0 || hb.cap < 20);
      rows.push(!pcUp ? { k: 'cap', c: GREY, label: 'Screen capture on the PC', text: 'Unknown while the PC is unreachable' }
        : capOk ? { k: 'cap', c: GREEN, label: 'Screen capture on the PC', text: hb.mode ? `Running · ${hb.mode} mode${hb.monitors > 1 && hb.view != null ? ` · screen ${hb.view}` : ''}` : 'Running' }
        : { k: 'cap', c: RED, label: 'Screen capture on the PC', text: 'Not running. Start the Remote Control agent on the PC.' });
    }
    rows.push({ k: 'pic', c: liveDot === t.red ? RED : liveDot, label: 'Picture', text: sub });
    const waiting = marksRef.current.find((m) => m.state === 'sent' && now - (m.tSent || m.t0) > 2500);
    rows.push(waiting ? { k: 'cmd', c: AMBER, label: 'Your clicks and keys', text: `Waiting for the PC to confirm · ${secs(now - (waiting.tSent || waiting.t0))}` }
      : ackAtRef.current ? { k: 'cmd', c: GREEN, label: 'Your clicks and keys', text: `PC confirmed ${secs(now - ackAtRef.current)} ago` }
      : { k: 'cmd', c: GREY, label: 'Your clicks and keys', text: 'Nothing confirmed yet' });
    return rows;
  })();
  const firstBad = health.find((h) => h.c === RED);
  const renderHealth = (onDark) => (
    <View style={s.healthList}>
      {health.map((h) => (
        <View key={h.k} style={s.healthRow}>
          <View style={[s.healthDot, { backgroundColor: h.c }]} />
          <View style={s.flex}>
            <Text style={[s.healthLabel, onDark && { color: '#E8EAED' }]}>{h.label}</Text>
            <Text style={[s.healthText, onDark && { color: '#BDC1C6' }]}>{h.text}</Text>
          </View>
        </View>
      ))}
    </View>
  );

  const endSession = useCallback(() => {
    closeKeyboard(); setDrawerOpen(false); setFabOpen(false); applyZP(1, 0, 0); setCursor(null);
    setPhase('list');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyZP]);
  const drawerDo = (fn) => () => { setDrawerOpen(false); setTimeout(fn, 200); };

  const qualityRow = () => {
    if (mode === 'web') return null;
    if (mode === 'computer') {
      return (
        <>
          <Seg s={s} label="Picture" opts={PIC_OPTS} value={picMode} onPick={(v) => { setPicMode(v); announce('quality', { text: v }, `Picture: ${v}`); }} />
          <Row s={s} icon="film" label="Frame packing" hint="Several frames per write · smoother" right={<Switch value={!!r.cfg.packing} onValueChange={(on) => { r.setCfg({ packing: on }); fire('pack', { text: on ? 'on' : 'off' }, null, { label: on ? 'Frame packing on' : 'Frame packing off' }); }} />} />
        </>
      );
    }
    const key = isSuper ? 'superQ' : isVideo ? 'videoQ' : 'turboQ';
    return (
      <Seg s={s} label="Quality" opts={Q_OPTS} value={r.cfg[key] || 0} onPick={(n) => {
        r.setCfg({ [key]: n });
        if (isSuper) { r.sendSuperFlag(true, n, 'full'); showToast('Quality updated', 'wait'); }
        else fire(isVideo ? 'vq' : 'tq', { text: String(n) }, null, { label: 'Quality' });
      }} />
    );
  };

  // =====================================================================================================
  // DEVICE LIST
  // =====================================================================================================
  if (!inSession) {
    const lastSeen = pcHb ? ago(Date.now() - pcHb.at) : null;
    const statusTxt = pcOnline ? 'Online' : pcHb ? `Offline · last online ${lastSeen}` : (hostsErr ? 'Can’t check right now' : hostsAt ? 'Offline (or the bridge needs updating)' : 'Checking…');
    const devices = [
      { id: 'pc', name: pcName, icon: 'monitor', online: pcOnline, status: statusTxt },
      { id: 'web', name: 'Web browser', icon: 'globe', online: pcOnline, status: pcOnline ? `Online · runs on ${pcName}` : 'Offline' },
    ];
    return (
      <View style={[s.listRoot, { paddingTop: insets.top }]}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <View style={s.appBar}>
          <Pressable onPress={() => setNavOpen(true)} hitSlop={10} style={s.appBarBtn}><Ico name="menu" size={22} color={t.label2} /></Pressable>
          <Text style={s.appTitle}>Remote Access</Text>
          <Pressable onPress={refreshHosts} hitSlop={10} style={s.appBarBtn}>{listBusy ? <ActivityIndicator size="small" color={t.label2} /> : <Ico name="refresh" size={21} color={t.label2} />}</Pressable>
          <Pressable onPress={() => setNavOpen(true)} hitSlop={6} style={s.avatar}><Text style={s.avatarTxt}>{(pcName || 'P')[0].toUpperCase()}</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={s.listBody}>
          <Text style={s.sectionHead}>This device</Text>
          <View style={[s.cardGroup, s.thisDevice]}>
            <View style={[s.devIcon, { backgroundColor: t.fill }]}><Ico name="monitor" size={22} color={t.label3} /></View>
            <View style={s.flex}>
              <Text style={[s.devName, { color: t.label2 }]}>{Platform.OS === 'ios' ? 'This iPad' : 'This device'}</Text>
              <Text style={s.devStatus}>Remote access to this device isn’t available. You can still connect to your other devices.</Text>
            </View>
          </View>
          <Text style={[s.sectionHead, { marginTop: 22 }]}>Remote devices</Text>
          <View style={s.tileGrid}>
            {devices.map((d) => (
              <Pressable key={d.id} onPress={() => openDevice(d.id)} disabled={needsSetup}
                style={({ pressed }) => [s.tile, { width: winW >= 700 ? 230 : '100%' }, pressed && { backgroundColor: t.fill }]}>
                <View style={[s.tileArt, { backgroundColor: d.online ? (t.dark ? 'rgba(138,180,248,0.14)' : '#E8F0FE') : t.fill }]}>
                  <Ico name={d.icon} size={40} color={d.online ? (t.dark ? '#8AB4F8' : ACCENT) : t.label3} sw={1.6} />
                </View>
                <View style={s.tileText}>
                  <Text style={[s.devName, !d.online && { color: t.label2 }]} numberOfLines={1}>{d.name}</Text>
                  <Text style={[s.devStatus, d.online && { color: t.dark ? '#81C995' : '#1E8E3E' }]} numberOfLines={1}>{d.status}</Text>
                </View>
              </Pressable>
            ))}
          </View>
          {needsSetup ? <Text style={s.listNote}>Finish setup first: tap the gear, then fill in the container and room.</Text> : null}
          {!pcOnline && hostsAt ? (
            <Text style={s.listNote}>You can still connect while it shows Offline — the status comes from the PC bridge’s heartbeat, which older bridges don’t send.</Text>
          ) : null}
        </ScrollView>

        {/* ---------- left navigation drawer (menu button) ---------- */}
        <Modal visible={navOpen} transparent animationType="fade" onRequestClose={() => setNavOpen(false)}>
          <View style={s.navBackdropRow}>
            <View style={[s.nav, { paddingTop: insets.top + 12 }]}>
              <View style={s.navHead}>
                <View style={[s.avatar, { width: 44, height: 44, borderRadius: 22 }]}><Text style={[s.avatarTxt, { fontSize: 18 }]}>{(pcName || 'P')[0].toUpperCase()}</Text></View>
                <Text style={s.navTitle}>Remote Access</Text>
                <Text style={s.navSub}>Signed in with iCloud{r.native ? '' : ' (web)'}</Text>
              </View>
              <NavItem s={s} t={t} icon="monitor" label="Remote Access" active onPress={() => setNavOpen(false)} />
              <NavItem s={s} t={t} icon="refresh" label="Refresh devices" onPress={() => { setNavOpen(false); refreshHosts(); }} />
              <NavItem s={s} t={t} icon="settings" label="Settings" onPress={() => { setNavOpen(false); setTimeout(() => setSetupOpen(true), 200); }} />
              <NavItem s={s} t={t} icon="log" label="Error log" onPress={() => { setNavOpen(false); setTimeout(() => setLogOpen(true), 200); }} />
              <NavItem s={s} t={t} icon="globe" label="Live Remote (normal Wi-Fi)" onPress={() => { setNavOpen(false); router.push('/remote'); }} />
              {remembered ? <NavItem s={s} t={t} icon="lock" label="Forget my PIN" onPress={() => { setNavOpen(false); forgetPin(); }} /> : null}
              <View style={s.navDivider} />
              <Text style={s.navFoot}>Connections go through iCloud, so they work on Wi-Fi that blocks other remote apps. A PIN protects every session.</Text>
            </View>
            <Pressable style={s.flex} onPress={() => setNavOpen(false)} />
          </View>
        </Modal>

        {/* ---------- PIN dialog ---------- */}
        <Modal visible={!!pinFor} transparent animationType="fade" onRequestClose={() => setPinFor(null)}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.dlgBackdrop}>
            <View style={s.dlg}>
              <View style={s.dlgIcon}><Ico name="lock" size={22} color={ACCENT} /></View>
              <Text style={s.dlgTitle}>{pinHash ? 'Enter PIN' : 'Create a PIN'}</Text>
              <Text style={s.dlgSub}>{pinHash ? `to connect to ${pinFor === 'web' ? 'Web browser' : pcName}` : 'This app has no PIN yet. Pick one for this device.'}</Text>
              <TextInput
                style={[s.pinInput, !pin && s.pinEmpty]} value={pin} onChangeText={(v) => { setPin(v.replace(/\D/g, '')); setPinErr(''); }}
                placeholder="PIN" placeholderTextColor={t.label3} keyboardType="number-pad" secureTextEntry autoFocus maxLength={12}
                returnKeyType="go" onSubmitEditing={submitPin} textContentType="oneTimeCode"
              />
              {!pinHash ? (
                <TextInput style={[s.pinInput, !pin2 && s.pinEmpty]} value={pin2} onChangeText={(v) => { setPin2(v.replace(/\D/g, '')); setPinErr(''); }}
                  placeholder="Type it again" placeholderTextColor={t.label3} keyboardType="number-pad" secureTextEntry maxLength={12} />
              ) : null}
              {pinErr ? <Text style={s.pinErr}>{pinErr}</Text> : null}
              <Pressable style={s.checkRow} onPress={() => setRememberPin((v) => !v)}>
                <View style={[s.checkBox, rememberPin && { backgroundColor: ACCENT, borderColor: ACCENT }]}>{rememberPin ? <Ico name="check" size={14} color="#fff" sw={3} /> : null}</View>
                <Text style={s.checkTxt}>Remember my PIN on this device</Text>
              </Pressable>
              <View style={s.dlgBtns}>
                <Pressable onPress={() => setPinFor(null)} style={s.dlgBtnFlat}><Text style={s.dlgBtnFlatTxt}>Cancel</Text></Pressable>
                <Pressable onPress={submitPin} style={[s.dlgBtn, !pin && { opacity: 0.5 }]} disabled={!pin}><Text style={s.dlgBtnTxt}>Connect</Text></Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
        {renderSettings()}
        {renderLog()}
      </View>
    );
  }

  // =====================================================================================================
  // SESSION (full screen)
  // =====================================================================================================
  const drawerW = Math.min(360, Math.round(winW * 0.86));
  const drawerTx = drawerAnim.interpolate({ inputRange: [0, 1], outputRange: [drawerW + 20, 0] });
  const showOverlay = !hasPicture;

  return (
    <View style={s.sessRoot}>
      <StatusBar hidden />
      <View
        style={s.screenWrap}
        onLayout={(e) => { const w = e.nativeEvent.layout.width, h = e.nativeEvent.layout.height; outerRef.current = { w, h }; setOuterDim({ w, h }); }}
        {...pan.panHandlers}
      >
       <View pointerEvents="none" style={rot
         ? { position: 'absolute', width: oH, height: oW, left: (oW - oH) / 2, top: (oH - oW) / 2, transform: [{ rotate: '90deg' }] }
         : StyleSheet.absoluteFill}>
        {usingVideo && r.connected ? (
          <View style={[StyleSheet.absoluteFill, { transform: [{ translateX: off.x }, { translateY: off.y }, { scale: zoom }] }]} pointerEvents="none">
            <VideoCanvas sinkRef={activeVideoSinkRef} onStat={onVidStat} />
            {isHybrid && videoLive && r.turboView && r.turboView.base ? <TurboCanvas view={r.turboView} boxW={boxDim.w} boxH={boxDim.h} /> : null}
          </View>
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
        ) : null}

        {marks.filter((m) => m.x != null).map((m) => (
          <View key={m.id} pointerEvents="none"
            style={[s.ring, m.kind === 'move' && s.ringSmall, { left: m.x - (m.kind === 'move' ? 9 : 16), top: m.y - (m.kind === 'move' ? 9 : 16), borderColor: MARK_COLOR[m.state] }]} />
        ))}
        {curScreen ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: curScreen.x, top: curScreen.y }}>
            <Svg width={20} height={26} viewBox="0 0 22 28">
              <Path d="M1.5 1.5 L1.5 21 L6.2 16.6 L9.6 24.6 L13 23.1 L9.6 15.2 L16.2 15.2 Z" fill="#ffffff" stroke="#111" strokeWidth={1.6} strokeLinejoin="round" />
            </Svg>
          </View>
        ) : null}
       </View>
      </View>

      {/* ---------- typing bar: always at the bottom, you see what you write before it goes to the PC ---------- */}
      {typeBarOn ? (
        <View style={[s.typeBar, { paddingBottom: barFocused && kbHeight > 0 && Platform.OS === 'ios' ? kbHeight + 6 : insets.bottom + 6, paddingLeft: insets.left + 8, paddingRight: insets.right + 8 }]}>
          <Pressable style={s.typeIconBtn} onPress={() => { tap(); fire('key', { text: 'BACKSPACE' }, null, { label: 'Backspace' }); }} hitSlop={6}>
            <Ico name="backspace" size={21} color="#E8EAED" />
          </Pressable>
          <TextInput
            style={s.typeInput} value={barText} onChangeText={setBarText}
            onFocus={() => { setBarFocused(true); setFabOpen(false); }} onBlur={() => setBarFocused(false)}
            placeholder="Type to your PC…" placeholderTextColor="#9AA0A6"
            autoCapitalize="none" autoCorrect={false} spellCheck={false} returnKeyType="send" blurOnSubmit={false} keyboardAppearance="dark"
            onSubmitEditing={() => { if (barText) fire('type', { text: barText }, null, { label: 'Typing' }); fire('key', { text: 'ENTER' }, null, { label: 'Enter' }); setBarText(''); }}
          />
          <Pressable style={[s.typeSendBtn, !barText && { opacity: 0.45 }]} disabled={!barText}
            onPress={() => { tap(); fire('type', { text: barText }, null, { label: 'Typing' }); setBarText(''); }}>
            <Text style={s.typeSendTxt}>Send</Text>
          </Pressable>
          <Pressable style={s.typeEnterBtn} onPress={() => { tap(); if (barText) fire('type', { text: barText }, null, { label: 'Typing' }); fire('key', { text: 'ENTER' }, null, { label: 'Enter' }); setBarText(''); }}>
            <Ico name="enter" size={20} color="#fff" />
          </Pressable>
        </View>
      ) : null}

      {/* ---------- connecting / no picture ---------- */}
      {showOverlay ? (
        <View style={s.connectOverlay} pointerEvents="box-none">
          <View style={s.connectCard}>
            {!errish && !(cachedOnly && !r.connected) ? <ActivityIndicator color="#fff" /> : <Ico name="info" size={26} color={errish ? '#FF6B60' : '#fff'} />}
            <Text style={s.connectTitle}>{firstBad && firstBad.k === 'pc' ? 'The PC isn’t answering' : firstBad && firstBad.k === 'cap' ? 'The PC’s screen capture is off' : errish || (firstBad && firstBad.k === 'cloud') ? 'Can’t reach iCloud' : usingVideo ? 'Starting video…' : `Connecting to ${deviceName}…`}</Text>
            <Text style={s.connectHint}>
              {errish ? shortErr(r.status)
                : needsSetup ? 'Setup isn’t finished — open Session options → Settings.'
                : mode === 'web' ? 'Waiting for the web browser on the PC (browser-agent.js).'
                : isSuper ? 'Trying for 1080p/15fps on its own channel. The first picture takes a moment.'
                : usingVideo ? 'Decoding the H.264 stream. The first picture takes a moment.'
                : 'This usually takes a couple of seconds. If it doesn’t, check the PC is on.'}
            </Text>
            {renderHealth(true)}
            {!r.native ? <Text style={s.connectWarn}>This copy signs in through Apple’s web login, which expires every few minutes. Install the newest TestFlight build for the reliable path.</Text> : null}
            <View style={s.connectBtns}>
              <Pressable onPress={endSession} style={s.connectBtnGhost}><Text style={s.connectBtnGhostTxt}>Cancel</Text></Pressable>
              <Pressable onPress={() => (r.connected ? r.reconnect() : r.connect())} style={s.connectBtn}><Text style={s.connectBtnTxt}>Retry</Text></Pressable>
              <Pressable onPress={() => setDrawerOpen(true)} style={s.connectBtnGhost}><Text style={s.connectBtnGhostTxt}>Options</Text></Pressable>
            </View>
          </View>
        </View>
      ) : null}

      {/* ---------- toast (failures + things you asked for; plain clicks stay silent) ---------- */}
      {toast ? (
        <View pointerEvents="none" style={[s.toast, { top: insets.top + 10 }, toast.tone === 'bad' && s.toastBad, toast.tone === 'ok' && s.toastOk]}>
          <Text style={s.toastTxt} numberOfLines={2}>{toast.text}</Text>
        </View>
      ) : null}
      {reconnecting && !showOverlay && !toast ? (
        <Pressable style={[s.rePill, { top: insets.top + 10 }]} onPress={() => r.reconnect()}>
          <ActivityIndicator size="small" color="#fff" />
          <Text style={s.rePillTxt}>Reconnecting…</Text>
        </Pressable>
      ) : null}
      {zoom > 1.01 ? (
        <Pressable style={[s.zoomChip, { top: insets.top + 10 }]} onPress={() => applyZP(1, 0, 0)}>
          <Text style={s.zoomChipTxt}>{Math.round(zoom * 100)}%</Text><Ico name="close" size={13} color="#fff" sw={2.4} />
        </Pressable>
      ) : null}

      {/* ---------- right-edge pull tab: always there, opens Session options (also when the button is hidden) ---------- */}
      {!drawerOpen ? (
        <Animated.View style={[s.edgeTabWrap, { opacity: chromeOpacity, top: winH * 0.42 }]}>
          <Pressable onPress={() => { showChrome(); setDrawerOpen(true); }} hitSlop={{ left: 14, top: 10, bottom: 10 }} style={s.edgeTab}>
            <Ico name="chevL" size={16} color="#fff" sw={2.6} />
          </Pressable>
        </Animated.View>
      ) : null}

      {/* ---------- floating action button ---------- */}
      {fabShown && !kbActive && !drawerOpen ? (
        <Animated.View style={[s.fabWrap, { bottom: typeBarOn ? (barFocused && kbHeight > 0 && Platform.OS === 'ios' ? kbHeight : insets.bottom) + 62 : insets.bottom + 18, right: insets.right + 18, opacity: fabOpen ? 1 : chromeOpacity }]} pointerEvents="box-none">
          {fabOpen ? (
            <>
              <MiniFab s={s} icon="settings" label="Session options" onPress={() => { setFabOpen(false); setDrawerOpen(true); }} />
              <MiniFab s={s} icon={precision ? 'hand' : 'trackpad'} label={precision ? 'Touch mode' : 'Trackpad mode'}
                onPress={() => { setFabOpen(false); const n = !precision; setPrecision(n); showToast(n ? 'Trackpad mode — drag to move, tap to click' : 'Touch mode — tap where you want to click', 'wait'); }} />
              <MiniFab s={s} icon="rotate" label={rot ? 'Upright picture' : 'Sideways (bigger)'}
                onPress={() => { setFabOpen(false); setRotPref(!rot); showToast(!rot ? 'Picture turned sideways — turn the phone' : 'Picture upright', 'wait'); }} />
              <MiniFab s={s} icon="keyboard" label="Keyboard" onPress={openKeyboard} />
            </>
          ) : null}
          <Pressable onPress={() => { tap(); showChrome(); setFabOpen((v) => !v); }} style={({ pressed }) => [s.fab, pressed && { transform: [{ scale: 0.94 }] }]}>
            <Ico name={fabOpen ? 'close' : 'menu'} size={24} color="#fff" sw={2.4} />
          </Pressable>
        </Animated.View>
      ) : null}

      {/* ---------- hidden typing field + key row above the keyboard ---------- */}
      <TextInput
        ref={kbRef} value={kbVal} onChangeText={onKbText}
        onSubmitEditing={() => sendKeyNow('ENTER', 'Enter')} blurOnSubmit={false}
        onBlur={() => { if (Platform.OS === 'ios') { flushTyping(); setKbActive(false); } }}
        autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" keyboardAppearance="dark"
        style={s.hiddenInput} caretHidden contextMenuHidden
      />
      {kbActive ? (
        <View style={[s.keyRow, { bottom: Platform.OS === 'ios' ? kbHeight : 0, paddingBottom: Platform.OS === 'ios' && !kbHeight ? insets.bottom + 6 : 6, paddingRight: insets.right + 6, paddingLeft: insets.left + 6 }]}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={s.keyRowInner}>
            <KeyChip s={s} label="Esc" onPress={() => sendKeyNow('ESC', 'Esc')} />
            <KeyChip s={s} label="Tab" onPress={() => sendKeyNow('TAB', 'Tab')} />
            <KeyChip s={s} label="Ctrl" on={mods.ctrl} onPress={() => setMods((m) => ({ ...m, ctrl: !m.ctrl }))} />
            <KeyChip s={s} label="Alt" on={mods.alt} onPress={() => setMods((m) => ({ ...m, alt: !m.alt }))} />
            <KeyChip s={s} label="Shift" on={mods.shift} onPress={() => setMods((m) => ({ ...m, shift: !m.shift }))} />
            <KeyChip s={s} label="Win" on={mods.win} onPress={() => { if (mods.win) { setMods((m) => ({ ...m, win: false })); sendKeyNow('WIN', 'Win'); } else setMods((m) => ({ ...m, win: true })); }} />
            <KeyChip s={s} label="←" onPress={() => sendKeyNow('LEFT', '←')} />
            <KeyChip s={s} label="↑" onPress={() => sendKeyNow('UP', '↑')} />
            <KeyChip s={s} label="↓" onPress={() => sendKeyNow('DOWN', '↓')} />
            <KeyChip s={s} label="→" onPress={() => sendKeyNow('RIGHT', '→')} />
            <KeyChip s={s} label="Del" onPress={() => sendKeyNow('DELETE', 'Delete')} />
            <KeyChip s={s} label="Home" onPress={() => sendKeyNow('HOME', 'Home')} />
            <KeyChip s={s} label="End" onPress={() => sendKeyNow('END', 'End')} />
            <KeyChip s={s} label="More keys" onPress={() => { closeKeyboard(); setKeysOpen(true); }} />
          </ScrollView>
          <Pressable onPress={closeKeyboard} style={s.keyHide} hitSlop={6}><Ico name="kbdown" size={20} color="#fff" /></Pressable>
        </View>
      ) : null}

      {/* ---------- Session options drawer ---------- */}
      {drawerOpen ? <Pressable style={s.drawerBackdrop} onPress={() => setDrawerOpen(false)} /> : null}
      <Animated.View pointerEvents={drawerOpen ? 'auto' : 'none'} style={[s.drawer, { width: drawerW, paddingTop: insets.top + 8, paddingBottom: insets.bottom, transform: [{ translateX: drawerTx }] }]}>
        <View style={s.drawerHead}>
          <Text style={s.drawerTitle}>Session options</Text>
          <Pressable onPress={() => setDrawerOpen(false)} hitSlop={10} style={s.drawerClose}><Ico name="chevR" size={20} color={t.label} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={s.statusCard}>
            <View style={[s.devIcon, { backgroundColor: ACCENT, width: 38, height: 38 }]}><Ico name={device === 'web' ? 'globe' : 'monitor'} size={19} color="#fff" /></View>
            <View style={s.flex}>
              <Text style={s.statusName} numberOfLines={1}>{deviceName}</Text>
              <View style={s.devStatusRow}><View style={[s.devDot, { backgroundColor: liveDot }]} /><Text style={s.devStatus} numberOfLines={1}>{sub}</Text></View>
            </View>
          </View>
          <View style={s.healthCard}>
            <Text style={s.healthHead}>Connection status</Text>
            {renderHealth(false)}
          </View>
          <View style={s.sessBtnRow}>
            <Pressable onPress={() => { r.connected ? r.reconnect() : r.connect(); showToast('Reconnecting…', 'wait'); }} style={({ pressed }) => [s.disconnectBtn, s.sessBtnHalf, pressed && { opacity: 0.7 }]}>
              <Ico name="refresh" size={17} color={ACCENT} /><Text style={[s.disconnectTxt, { color: ACCENT }]}>Reconnect</Text>
            </Pressable>
            <Pressable onPress={endSession} style={({ pressed }) => [s.disconnectBtn, s.sessBtnHalf, pressed && { opacity: 0.7 }]}>
              <Ico name="power" size={17} color="#D93025" /><Text style={s.disconnectTxt}>Disconnect</Text>
            </Pressable>
          </View>

          {device === 'pc' ? (
            <Section s={s} t={t} title="Session options" open={secOpen.display} onToggle={() => toggleSec('display')}>
              <View style={s.segWrap}>
                <Pressable style={[s.segBtn, zoom <= 1.01 && s.segOn]} onPress={() => applyZP(1, 0, 0)}><Text style={[s.segTxt, zoom <= 1.01 && { color: '#fff' }]}>Scale to fit</Text></Pressable>
                <Pressable style={[s.segBtn, zoom > 1.01 && s.segOn]} onPress={() => {
                  const f = frameRef.current; const bw = box.current.w, bh = box.current.h;
                  const sc = f && f.w ? Math.min(bw / f.w, bh / f.h) : 0.5;
                  applyZP(Math.min(MAX_ZOOM, Math.max(1.01, 1 / sc)), 0, 0);
                }}><Text style={[s.segTxt, zoom > 1.01 && { color: '#fff' }]}>Original size</Text></Pressable>
              </View>
              <Text style={s.miniHead}>Display mode</Text>
              {PC_MODES.map(([m, label, hint]) => (
                <Pressable key={m} style={s.radioRow} onPress={() => { choosePcMode(m); showToast(`${label} mode`, 'wait'); }}>
                  <View style={[s.radio, mode === m && s.radioOn]}>{mode === m ? <View style={s.radioDot} /> : null}</View>
                  <View style={s.flex}>
                    <Text style={[s.rowLabel, mode === m && { color: ACCENT, fontWeight: '700' }]}>{label}</Text>
                    <Text style={s.rowHint}>{hint}</Text>
                  </View>
                </Pressable>
              ))}
              {qualityRow()}
              <Row s={s} icon="refresh" label={isSuper ? 'Restart Super' : isVideo ? 'Restart video' : isTurbo ? 'Repaint screen' : 'Refresh now'}
                onPress={() => (isSuper ? restartSuper() : isVideo ? announce('vr', {}, 'Restarting video') : isTurbo ? announce('tr', {}, 'Repainting') : announce('shot', {}, 'Refreshing'))} />
              {mode === 'computer' ? <Row s={s} icon="eye" label="HD boost" hint="One extra-sharp frame" onPress={() => announce('hd', {}, 'HD boost')} /> : null}
            </Section>
          ) : (
            <Section s={s} t={t} title="Web browser" open={secOpen.web} onToggle={() => toggleSec('web')}>
              <View style={s.urlRow}>
                <Ico name="globe" size={16} color={t.label3} />
                <TextInput
                  style={s.urlInput} value={webUrl} onChangeText={setWebUrl}
                  placeholder={(r.webTabs.tabs[r.webTabs.active] && r.webTabs.tabs[r.webTabs.active].t) || 'Search or type a URL'}
                  placeholderTextColor={t.label3} autoCapitalize="none" autoCorrect={false} returnKeyType="go" selectTextOnFocus
                  onSubmitEditing={() => { if (webUrl.trim()) { r.webCmd('nav', webUrl.trim()); setWebUrl(''); setDrawerOpen(false); } }}
                />
              </View>
              <View style={s.chipGrid}>
                <Pressable style={s.chip} onPress={() => fire('key', { text: 'BrowserBack' }, null, { label: 'Back' })}><Text style={s.chipTxt}>Back</Text></Pressable>
                <Pressable style={s.chip} onPress={() => fire('key', { text: 'BrowserReload' }, null, { label: 'Reload' })}><Text style={s.chipTxt}>Reload</Text></Pressable>
                <Pressable style={s.chip} onPress={() => fire('key', { text: 'BrowserHome' }, null, { label: 'Home' })}><Text style={s.chipTxt}>Home</Text></Pressable>
              </View>
              <Text style={s.miniHead}>Tabs {r.webTabs.tabs.length ? `· ${(r.webTabs.active || 0) + 1} of ${r.webTabs.tabs.length}` : ''}</Text>
              <View style={s.chipGrid}>
                <Pressable style={s.chip} onPress={() => r.webCmd('tab', 'prev')}><Text style={s.chipTxt}>‹ Prev</Text></Pressable>
                <Pressable style={s.chip} onPress={() => r.webCmd('tab', 'next')}><Text style={s.chipTxt}>Next ›</Text></Pressable>
                <Pressable style={[s.chip, s.chipAccent]} onPress={() => r.webCmd('tab', 'new')}><Text style={[s.chipTxt, { color: '#fff' }]}>New tab</Text></Pressable>
                <Pressable style={s.chip} onPress={() => r.webCmd('tab', 'close')}><Text style={s.chipTxt}>Close tab</Text></Pressable>
              </View>
              <Row s={s} icon="film" label="Smooth video" hint="H.264 of the page instead of screenshots" right={<Switch value={webVideoOn} onValueChange={setWebVideoOn} />} />
            </Section>
          )}

          <Section s={s} t={t} title="Input controls" open={secOpen.input} onToggle={() => toggleSec('input')}>
            <View style={s.segWrap}>
              <Pressable style={[s.segBtn, !precision && s.segOn]} onPress={() => setPrecision(false)}><Ico name="hand" size={16} color={!precision ? '#fff' : t.label} /><Text style={[s.segTxt, !precision && { color: '#fff' }]}>Touch</Text></Pressable>
              <Pressable style={[s.segBtn, precision && s.segOn]} onPress={() => setPrecision(true)}><Ico name="trackpad" size={16} color={precision ? '#fff' : t.label} /><Text style={[s.segTxt, precision && { color: '#fff' }]}>Trackpad</Text></Pressable>
            </View>
            <Text style={s.rowHint}>{precision ? 'Drag anywhere to move the pointer finely; tap clicks where the pointer is.' : 'Tap where you want to click; hold to right-click; drag moves the pointer.'}</Text>
            <Row s={s} icon="keyboard" label="Press Ctrl+Shift+Esc" hint="Opens Task Manager" onPress={() => announce('key', { text: 'TASKMGR' }, 'Ctrl+Shift+Esc')} />
            <Row s={s} icon="screens" label="Press PrtScn" onPress={() => announce('key', { text: 'PRINTSCREEN' }, 'PrtScn')} />
            <Row s={s} icon="settings" label="Key mappings…" hint="Every key and shortcut" onPress={drawerDo(() => setKeysOpen(true))} />
            <Row s={s} icon="hand" label="Drag mode" hint="A drag holds the mouse button (select, move windows)" right={<Switch value={dragMode} onValueChange={setDragMode} />} />
            <Row s={s} icon="keyboard" label="Typing bar at the bottom" hint="See what you write before it goes to the PC" right={<Switch value={typeBarOn} onValueChange={changeTypeBar} />} />
            <Row s={s} icon="menu" label="Show action button"right={<Switch value={fabShown} onValueChange={setFabShown} />} />
            <Row s={s} icon="keyboard" label="Show keyboard" onPress={drawerDo(openKeyboard)} />
            <Row s={s} icon="enter" label="Type text…" hint="Write a whole line, then send it" onPress={drawerDo(() => setKbOpen(true))} />
            <View style={s.chipGrid}>
              <Pressable style={s.chip} onPress={() => zoomBy(1.6)}><Text style={s.chipTxt}>Zoom in</Text></Pressable>
              <Pressable style={s.chip} onPress={() => zoomBy(1 / 1.6)}><Text style={s.chipTxt}>Zoom out</Text></Pressable>
              <Pressable style={s.chip} onPress={() => applyZP(1, 0, 0)}><Text style={s.chipTxt}>Fit screen</Text></Pressable>
              <Pressable style={s.chip} onPress={() => fire('wheel', { dy: -300 }, null, { label: 'Scroll up' })}><Text style={s.chipTxt}>Scroll ↑</Text></Pressable>
              <Pressable style={s.chip} onPress={() => fire('wheel', { dy: 300 }, null, { label: 'Scroll down' })}><Text style={s.chipTxt}>Scroll ↓</Text></Pressable>
            </View>
          </Section>

          {device === 'pc' ? (
            <Section s={s} t={t} title="Displays" open={secOpen.displays} onToggle={() => toggleSec('displays')}>
              {[['0', 'Display 1'], ['1', 'Display 2'], ['2', 'Display 3'], ['full', 'All displays']].map(([v, label]) => (
                <Row key={v} s={s} icon={v === 'full' ? 'screens' : 'monitor'} label={label} onPress={() => announce('view', { text: v }, label)} />
              ))}
              <Row s={s} icon="chevR" label="Next display" onPress={() => announce('view', {}, 'Next display')} />
            </Section>
          ) : null}

          <Section s={s} t={t} title="Shortcuts" open={secOpen.keys} onToggle={() => toggleSec('keys')}>
            <View style={s.chipGrid}>
              {[['Win', 'WIN'], ['Alt+Tab', 'ALTTAB'], ['Esc', 'ESC'], ['Undo', 'CTRL+Z'], ['Redo', 'CTRL+Y'], ['Copy', 'CTRL+C'], ['Paste', 'CTRL+V'], ['Select all', 'CTRL+A'], ['Save', 'CTRL+S'], ['Find', 'CTRL+F'], ['Show desktop', 'WIN+D']].map(([label, name]) => (
                <Pressable key={name} style={s.chip} onPress={() => announce('key', { text: name }, label)}><Text style={s.chipTxt}>{label}</Text></Pressable>
              ))}
            </View>
            <Row s={s} icon="keyboard" label="All keys…" onPress={drawerDo(() => setKeysOpen(true))} />
          </Section>

          <Section s={s} t={t} title="Support" open={secOpen.more} onToggle={() => toggleSec('more')}>
            <Text style={s.rowHint}>Tap = click · double-tap = double-click · hold = right-click · drag = move · pinch = zoom · two fingers = scroll (pan when zoomed in).</Text>
            {r.connected && !r.signedIn ? <Row s={s} icon="lock" label="Sign in to control" onPress={drawerDo(r.beginSignIn)} /> : null}
            <Row s={s} icon="log" label="Error log" onPress={drawerDo(() => setLogOpen(true))} />
            <Row s={s} icon="gauge" label="Network test" hint="CKAsset vs string field, ~2MB" onPress={drawerDo(runNetworkTest)} />
            <Row s={s} icon="settings" label="Settings" onPress={drawerDo(() => setSetupOpen(true))} />
            <Row s={s} icon="monitor" label="Live Remote (normal Wi-Fi)" onPress={drawerDo(() => { endSession(); router.push('/remote'); })} />
            {remembered ? <Row s={s} icon="lock" label="Forget my PIN on this device" onPress={forgetPin} /> : null}
          </Section>
        </ScrollView>
      </Animated.View>

      {/* ---------- type text sheet ---------- */}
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

      {/* ---------- all keys ---------- */}
      <Modal visible={keysOpen} transparent animationType="fade" onRequestClose={() => setKeysOpen(false)}>
        <Pressable style={s.keysBackdrop} onPress={() => setKeysOpen(false)}>
          <Pressable style={s.keysCard} onPress={() => {}}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Keys</Text><Pressable onPress={() => setKeysOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            <ScrollView style={{ maxHeight: winH * 0.6 }} showsVerticalScrollIndicator={false}>
              {KEY_GROUPS.map(([group, ks]) => (
                <View key={group} style={{ marginBottom: 12 }}>
                  <Text style={s.keyGroupLabel}>{group}</Text>
                  <View style={s.keyGrid}>
                    {ks.map(([label, name]) => (
                      <Pressable key={name} style={s.keyBtn} onPress={() => { tap(); fire('key', { text: name }, null, { label }); }}><Text style={s.keyTxt}>{label}</Text></Pressable>
                    ))}
                  </View>
                </View>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {renderSettings()}
      {renderLog()}

      {/* ---------- Apple sign-in (web path) ---------- */}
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

  function renderSettings() {
    return (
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
    );
  }

  function renderLog() {
    return (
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
    );
  }
}

function NavItem({ s, t, icon, label, active, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.navItem, active && s.navItemOn, pressed && { opacity: 0.7 }]}>
      <Ico name={icon} size={20} color={active ? (t.dark ? '#8AB4F8' : ACCENT) : t.label2} />
      <Text style={[s.navItemTxt, active && { color: t.dark ? '#8AB4F8' : ACCENT, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}
function Section({ s, t, title, open, onToggle, children }) {
  return (
    <View style={s.section}>
      <Pressable onPress={onToggle} style={s.sectionHeadRow} hitSlop={4}>
        <Text style={s.sectionTitle}>{title}</Text>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}><Ico name="chevD" size={18} color={t.label2} /></View>
      </Pressable>
      {open ? <View style={s.sectionBody}>{children}</View> : null}
    </View>
  );
}
function Row({ s, icon, label, hint, onPress, right }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress && !right} style={({ pressed }) => [s.optRow, pressed && onPress && { opacity: 0.6 }]}>
      <View style={s.optIcon}><Ico name={icon} size={18} color={s.iconColor} /></View>
      <View style={s.flex}>
        <Text style={s.rowLabel}>{label}</Text>
        {hint ? <Text style={s.rowHint}>{hint}</Text> : null}
      </View>
      {right || null}
    </Pressable>
  );
}
function Seg({ s, label, opts, value, onPick }) {
  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      <Text style={s.miniHead}>{label}</Text>
      <View style={s.segWrap}>
        {opts.map(([v, l]) => (
          <Pressable key={String(v)} style={[s.segBtn, value === v && s.segOn]} onPress={() => onPick(v)}>
            <Text style={[s.segTxt, value === v && { color: '#fff' }]}>{l}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
function MiniFab({ s, icon, label, onPress }) {
  return (
    <View style={s.miniFabRow}>
      <View style={s.miniFabLabel}><Text style={s.miniFabLabelTxt}>{label}</Text></View>
      <Pressable onPress={() => { tap(); onPress(); }} style={({ pressed }) => [s.miniFab, pressed && { opacity: 0.75 }]}>
        <Ico name={icon} size={20} color="#3C4043" />
      </Pressable>
    </View>
  );
}
function KeyChip({ s, label, onPress, on }) {
  return (
    <Pressable onPress={() => { tap(); onPress(); }} style={({ pressed }) => [s.keyChip, on && s.keyChipOn, pressed && { opacity: 0.6 }]}>
      <Text style={[s.keyChipTxt, on && { color: '#fff' }]}>{label}</Text>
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

const styles = (t) => {
  const surface = t.dark ? '#202124' : '#FFFFFF';
  const st = StyleSheet.create({
    flex: { flex: 1 },

    // ---- device list ----
    listRoot: { flex: 1, backgroundColor: t.dark ? '#121212' : '#F8F9FA' },
    appBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 6, gap: 6 },
    appTitle: { flex: 1, fontSize: 22, fontWeight: '500', color: t.label, letterSpacing: 0.1 },
    appBarBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
    listBody: { paddingHorizontal: 16, paddingBottom: 40, maxWidth: 720, width: '100%', alignSelf: 'center' },
    sectionHead: { fontSize: 14, fontWeight: '600', color: t.label2, marginTop: 14, marginBottom: 10, marginLeft: 4 },
    cardGroup: { backgroundColor: surface, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: t.dark ? '#3C4043' : '#DADCE0' },
    devRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 14 },
    devSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.dark ? '#3C4043' : '#E8EAED' },
    devIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
    devName: { fontSize: 16, fontWeight: '500', color: t.label },
    devStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
    devDot: { width: 8, height: 8, borderRadius: 4 },
    devStatus: { fontSize: 13, color: t.label2, flexShrink: 1 },
    avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#5F6368', alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
    avatarTxt: { color: '#fff', fontSize: 14, fontWeight: '600' },
    thisDevice: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
    tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
    tile: { backgroundColor: surface, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: t.dark ? '#3C4043' : '#DADCE0' },
    tileArt: { height: 104, alignItems: 'center', justifyContent: 'center' },
    tileText: { paddingHorizontal: 14, paddingVertical: 12, gap: 3 },
    navBackdropRow: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.4)' },
    nav: { width: 300, maxWidth: '82%', backgroundColor: surface, paddingHorizontal: 10 },
    navHead: { paddingHorizontal: 14, paddingBottom: 16, gap: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.dark ? '#3C4043' : '#E8EAED', marginBottom: 8 },
    navTitle: { fontSize: 18, fontWeight: '500', color: t.label, marginTop: 10 },
    navSub: { fontSize: 13, color: t.label2 },
    navItem: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 16, paddingVertical: 13, borderRadius: 999 },
    navItemOn: { backgroundColor: t.dark ? 'rgba(138,180,248,0.16)' : '#E8F0FE' },
    navItemTxt: { fontSize: 15, color: t.label },
    navDivider: { height: StyleSheet.hairlineWidth, backgroundColor: t.dark ? '#3C4043' : '#E8EAED', marginVertical: 10 },
    navFoot: { fontSize: 12, color: t.label3, lineHeight: 17, paddingHorizontal: 16 },
    listNote: { color: t.label3, fontSize: 12, lineHeight: 17, marginTop: 10, marginHorizontal: 6 },
    infoCard: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: surface, borderRadius: 12, padding: 14, marginTop: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: t.dark ? '#3C4043' : '#DADCE0' },
    infoTxt: { flex: 1, color: t.label2, fontSize: 13, lineHeight: 19 },
    linkBtn: { paddingVertical: 12, paddingHorizontal: 6 },
    linkTxt: { color: ACCENT, fontSize: 15, fontWeight: '500' },

    // ---- PIN dialog ----
    dlgBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 24 },
    dlg: { width: '100%', maxWidth: 380, backgroundColor: surface, borderRadius: 16, padding: 22, alignItems: 'stretch' },
    dlgIcon: { alignSelf: 'center', width: 48, height: 48, borderRadius: 24, backgroundColor: t.dark ? 'rgba(26,115,232,0.18)' : '#E8F0FE', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
    dlgTitle: { fontSize: 20, fontWeight: '500', color: t.label, textAlign: 'center' },
    dlgSub: { fontSize: 14, color: t.label2, textAlign: 'center', marginTop: 4, marginBottom: 16 },
    pinInput: { borderWidth: 1.5, borderColor: ACCENT, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 12, fontSize: 22, letterSpacing: 8, color: t.label, textAlign: 'center', marginBottom: 10 },
    pinEmpty: { letterSpacing: 0, fontSize: 16 },
    pinErr: { color: '#D93025', fontSize: 13, textAlign: 'center', marginBottom: 6 },
    checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
    checkBox: { width: 20, height: 20, borderRadius: 4, borderWidth: 2, borderColor: t.label3, alignItems: 'center', justifyContent: 'center' },
    checkTxt: { color: t.label, fontSize: 14 },
    dlgBtns: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 14 },
    dlgBtnFlat: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8 },
    dlgBtnFlatTxt: { color: ACCENT, fontSize: 15, fontWeight: '600' },
    dlgBtn: { backgroundColor: ACCENT, paddingHorizontal: 22, paddingVertical: 10, borderRadius: 8 },
    dlgBtnTxt: { color: '#fff', fontSize: 15, fontWeight: '600' },

    // ---- session ----
    sessRoot: { flex: 1, backgroundColor: '#000' },
    screenWrap: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
    frame: { width: '100%', height: '100%' },
    ring: { position: 'absolute', width: 32, height: 32, borderRadius: 16, borderWidth: 2, opacity: 0.9 },
    ringSmall: { width: 18, height: 18, borderRadius: 9, borderWidth: 2 },
    connectOverlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24 },
    connectCard: { alignItems: 'center', gap: 8, width: 330, maxWidth: '100%', paddingHorizontal: 22, paddingVertical: 20, borderRadius: 20, backgroundColor: 'rgba(32,33,36,0.94)' },
    rePill: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(32,33,36,0.9)', borderRadius: 999, paddingLeft: 10, paddingRight: 14, paddingVertical: 7 },
    rePillTxt: { color: '#fff', fontSize: 13, fontWeight: '500' },
    connectTitle: { color: '#fff', fontSize: 17, fontWeight: '500', textAlign: 'center', marginTop: 4 },
    connectHint: { color: '#BDC1C6', fontSize: 13, textAlign: 'center', lineHeight: 18 },
    connectWarn: { color: '#FDD663', fontSize: 12, textAlign: 'center', lineHeight: 17 },
    connectBtns: { flexDirection: 'row', gap: 8, marginTop: 10 },
    connectBtn: { backgroundColor: ACCENT, paddingHorizontal: 18, paddingVertical: 9, borderRadius: 8 },
    connectBtnTxt: { color: '#fff', fontWeight: '600', fontSize: 14 },
    connectBtnGhost: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' },
    connectBtnGhostTxt: { color: '#E8EAED', fontWeight: '600', fontSize: 14 },
    toast: { position: 'absolute', alignSelf: 'center', maxWidth: '86%', backgroundColor: 'rgba(32,33,36,0.94)', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 9 },
    toastOk: { backgroundColor: 'rgba(24,128,56,0.94)' },
    toastBad: { backgroundColor: 'rgba(197,34,31,0.95)' },
    toastTxt: { color: '#fff', fontSize: 13, fontWeight: '500', textAlign: 'center' },
    zoomChip: { position: 'absolute', left: 12, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(32,33,36,0.85)', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
    zoomChipTxt: { color: '#fff', fontSize: 12, fontWeight: '600' },
    edgeTabWrap: { position: 'absolute', right: 0 },
    edgeTab: { width: 22, height: 56, borderTopLeftRadius: 10, borderBottomLeftRadius: 10, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 4, elevation: 4 },
    fabWrap: { position: 'absolute', alignItems: 'flex-end', gap: 14 },
    fab: { width: 52, height: 52, borderRadius: 26, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
    miniFabRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginRight: 6 },
    miniFab: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 6 },
    miniFabLabel: { backgroundColor: 'rgba(32,33,36,0.9)', borderRadius: 6, paddingHorizontal: 9, paddingVertical: 5 },
    miniFabLabelTxt: { color: '#fff', fontSize: 13, fontWeight: '500' },
    typeBar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 6, backgroundColor: '#17181A' },
    typeIconBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
    typeInput: { flex: 1, minWidth: 0, height: 38, color: '#fff', fontSize: 16, paddingHorizontal: 16, borderRadius: 19, backgroundColor: '#2D2E31' },
    typeSendBtn: { height: 38, paddingHorizontal: 12, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
    typeSendTxt: { color: '#8AB4F8', fontSize: 15, fontWeight: '600' },
    typeEnterBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: ACCENT },
    hiddenInput: { position: 'absolute', left: -1000, top: 0, width: 10, height: 10, opacity: 0 },
    keyRow: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(32,33,36,0.97)', paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#3C4043' },
    keyRowInner: { gap: 6, paddingRight: 6, alignItems: 'center' },
    keyChip: { minWidth: 44, height: 36, paddingHorizontal: 10, borderRadius: 6, backgroundColor: '#3C4043', alignItems: 'center', justifyContent: 'center' },
    keyChipOn: { backgroundColor: ACCENT },
    keyChipTxt: { color: '#E8EAED', fontSize: 14, fontWeight: '600' },
    keyHide: { width: 44, height: 36, borderRadius: 6, alignItems: 'center', justifyContent: 'center', marginLeft: 4 },

    // ---- drawer ----
    drawerBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.35)' },
    drawer: { position: 'absolute', right: 0, top: 0, bottom: 0, backgroundColor: surface, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 16, shadowOffset: { width: -4, height: 0 }, elevation: 16 },
    drawerHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingBottom: 10 },
    drawerTitle: { flex: 1, fontSize: 18, fontWeight: '500', color: t.label },
    drawerClose: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: t.fill },
    statusCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 14, padding: 12, borderRadius: 12, backgroundColor: t.dark ? '#2A2B2E' : '#F1F3F4' },
    statusName: { fontSize: 15, fontWeight: '600', color: t.label },
    disconnectBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginHorizontal: 14, marginTop: 10, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: t.dark ? '#5F6368' : '#DADCE0' },
    disconnectTxt: { color: '#D93025', fontSize: 15, fontWeight: '600' },
    sessBtnRow: { flexDirection: 'row', gap: 8, marginHorizontal: 14 },
    sessBtnHalf: { flex: 1, marginHorizontal: 0 },
    healthCard: { marginHorizontal: 14, marginTop: 10, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: t.dark ? '#3C4043' : '#DADCE0' },
    healthHead: { fontSize: 13, fontWeight: '600', color: t.label2, marginBottom: 8 },
    healthList: { gap: 9, alignSelf: 'stretch' },
    healthRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    healthDot: { width: 9, height: 9, borderRadius: 5, marginTop: 4 },
    healthLabel: { fontSize: 13, fontWeight: '600', color: t.label },
    healthText: { fontSize: 12, color: t.label2, lineHeight: 16, marginTop: 1 },
    section: { marginTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.dark ? '#3C4043' : '#E8EAED' },
    sectionHeadRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 14 },
    sectionTitle: { flex: 1, fontSize: 15, fontWeight: '600', color: t.label },
    sectionBody: { paddingHorizontal: 18, paddingBottom: 10, gap: 6 },
    radioRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
    radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: t.label3, alignItems: 'center', justifyContent: 'center' },
    radioOn: { borderColor: ACCENT },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: ACCENT },
    rowLabel: { fontSize: 15, color: t.label },
    rowHint: { fontSize: 12, color: t.label3, lineHeight: 16, marginTop: 1 },
    miniHead: { fontSize: 12, fontWeight: '600', color: t.label2, marginTop: 8 },
    optRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
    optIcon: { width: 30, alignItems: 'center' },
    segWrap: { flexDirection: 'row', backgroundColor: t.fill, borderRadius: 8, padding: 3, gap: 3 },
    segBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 6 },
    segOn: { backgroundColor: ACCENT },
    segTxt: { fontSize: 13, fontWeight: '600', color: t.label },
    chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 4 },
    chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: t.dark ? '#5F6368' : '#DADCE0' },
    chipAccent: { backgroundColor: ACCENT, borderColor: ACCENT },
    chipTxt: { fontSize: 13, fontWeight: '500', color: t.label },
    urlRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: t.fill, borderRadius: 8, paddingHorizontal: 10 },
    urlInput: { flex: 1, color: t.label, fontSize: 14, paddingVertical: 10 },

    // ---- sheets ----
    kbWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
    sheet: { backgroundColor: surface, borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16, gap: 12 },
    sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    sheetTitle: { fontSize: 17, fontWeight: '600', color: t.label },
    sheetDone: { color: ACCENT, fontSize: 16, fontWeight: '600' },
    kbInput: { backgroundColor: t.fill, borderRadius: 10, padding: 12, color: t.label, fontSize: 16, minHeight: 48 },
    kbBtns: { flexDirection: 'row', gap: 10 },
    kbBtn: { flex: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
    kbGhost: { backgroundColor: t.fill },
    kbGhostTxt: { color: t.label, fontSize: 15, fontWeight: '600' },
    kbBlue: { backgroundColor: ACCENT, flex: 1.4 },
    kbBlueTxt: { color: '#fff', fontSize: 15, fontWeight: '700' },
    keysBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 20 },
    keysCard: { backgroundColor: surface, borderRadius: 16, padding: 16, gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' },
    keyGroupLabel: { color: t.label2, fontSize: 12, fontWeight: '600', marginBottom: 7 },
    keyGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    keyBtn: { backgroundColor: t.fill, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 11 },
    keyTxt: { color: t.label, fontSize: 14, fontWeight: '600' },
    fieldLabel: { color: t.label2, fontSize: 12 },
    fieldInput: { backgroundColor: t.fill, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 9, color: t.label, fontSize: 14 },
    fieldHint: { color: t.label3, fontSize: 11, lineHeight: 16 },
    roomRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    genBtn: { backgroundColor: ACCENT, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10 },
    genTxt: { color: '#fff', fontWeight: '600' },
    envBtns: { flexDirection: 'row', gap: 8 },
    envBtn: { flex: 1, backgroundColor: t.fill, borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
    envBtnOn: { backgroundColor: ACCENT },
    envTxt: { color: t.label2, fontSize: 13, fontWeight: '600' },
    envTxtOn: { color: '#fff' },
    authSafe: { flex: 1, backgroundColor: t.bg },
    authHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.sep },
  });
  st.iconColor = t.label2;
  return st;
};
