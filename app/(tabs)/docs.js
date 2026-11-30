import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, Pressable, TextInput, StyleSheet, Image, PanResponder, Modal,
  KeyboardAvoidingView, Platform, ActivityIndicator, Animated,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../components/theme';
import { useICloudRemote } from '../../components/icloudClient';

// Same CloudKit relay as the Remote tab's Web mode (room 'WEB', same container/creds — just a
// dedicated landing spot) so Google Docs/Slides/Sheets — and anything else Google blocks on a
// locked-down school Wi-Fi — actually work: the PC's real Chrome does the browsing on its own
// (unrestricted) network, and only screenshots + taps cross the iCloud relay. This is the exact
// mechanism used for email/Classroom elsewhere, just pinned to Google's docs apps by default.
const SITES = [
  { label: 'Docs', url: 'https://docs.google.com' },
  { label: 'Slides', url: 'https://slides.google.com' },
  { label: 'Sheets', url: 'https://sheets.google.com' },
  { label: 'Classroom', url: 'https://classroom.google.com' },
  { label: 'Gmail', url: 'https://mail.google.com' },
];
const MAX_ZOOM = 6;

function Field({ s, label, value, onChange, placeholder, secure }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput
        style={s.fieldInput} value={value || ''} onChangeText={onChange} placeholder={placeholder}
        placeholderTextColor="#8E8E93" autoCapitalize="none" autoCorrect={false} secureTextEntry={secure}
      />
    </View>
  );
}

export default function DocsScreen() {
  const t = useTheme();
  const s = styles(t);
  const insets = useSafeAreaInsets();
  const r = useICloudRemote('WEB', true, false, false, false);

  const [setupOpen, setSetupOpen] = useState(false);
  const [topOpen, setTopOpen] = useState(true);
  const [webUrl, setWebUrl] = useState('');
  const [barText, setBarText] = useState('');
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const offRef = useRef({ x: 0, y: 0 });
  const box = useRef({ w: 1, h: 1 });
  const frameRef = useRef(null);
  useEffect(() => { frameRef.current = r.frame; }, [r.frame]);
  const landedRef = useRef(false);

  // Land on Google Docs automatically the first time this tab connects in a session — after that,
  // whatever page you navigate to (via the chips or the address bar) is left alone.
  useEffect(() => {
    if (r.connected && !landedRef.current) {
      landedRef.current = true;
      r.webCmd('nav', SITES[0].url);
    }
    if (!r.connected) landedRef.current = false;
  }, [r.connected]);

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
    applyZP(z1, offRef.current.x * (z1 / z0), offRef.current.y * (z1 / z0));
  }, [applyZP]);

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

  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const showToast = useCallback((text, tone) => {
    setToast({ text, tone });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);
  const send = useCallback((kind, extra, label) => {
    Promise.resolve(r.sendCmd(kind, extra)).then((res) => {
      if (!res || !res.ok) showToast(`${label || kind} not sent${res && res.error ? ': ' + res.error.slice(0, 60) : ''}`, 'bad');
    });
  }, [r, showToast]);

  const g = useRef({}).current;
  const dist = (a, b) => Math.hypot(a.locationX - b.locationX, a.locationY - b.locationY) || 1;
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const ts = e.nativeEvent.touches;
        g.tracking = false; g.dragged = false; g.multi = false;
        if (ts && ts.length >= 2) {
          g.multi = true;
          const a = ts[0], b = ts[1];
          const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
          const cx = box.current.w / 2, cy = box.current.h / 2;
          g.pinch = { d0: dist(a, b), z0: zoomRef.current, ax: cx + (mx - cx - offRef.current.x) / zoomRef.current, ay: cy + (my - cy - offRef.current.y) / zoomRef.current };
          return;
        }
        const { locationX: lx, locationY: ly } = e.nativeEvent;
        g.start = { lx, ly }; g.lastX = lx; g.lastY = ly;
      },
      onPanResponderMove: (e, gs) => {
        const ts = e.nativeEvent.touches;
        if (ts && ts.length >= 2) {
          if (!g.pinch) {
            g.multi = true;
            const a = ts[0], b = ts[1];
            const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
            const cx = box.current.w / 2, cy = box.current.h / 2;
            g.pinch = { d0: dist(a, b), z0: zoomRef.current, ax: cx + (mx - cx - offRef.current.x) / zoomRef.current, ay: cy + (my - cy - offRef.current.y) / zoomRef.current };
          } else {
            const a = ts[0], b = ts[1], p = g.pinch;
            const mx = (a.locationX + b.locationX) / 2, my = (a.locationY + b.locationY) / 2;
            const cx = box.current.w / 2, cy = box.current.h / 2;
            const z = Math.max(1, Math.min(MAX_ZOOM, (p.z0 * dist(a, b)) / p.d0));
            applyZP(z, mx - cx - z * (p.ax - cx), my - cy - z * (p.ay - cy));
          }
          return;
        }
        if (g.multi) return;
        const { locationX: wx, locationY: wy } = e.nativeEvent;
        if (!g.tracking) {
          if (Math.abs(gs.dx) < 10 && Math.abs(gs.dy) < 10) return;
          g.tracking = true; g.dragged = true;
        }
        const f = frameRef.current; if (!f) return;
        const scale = Math.min(box.current.w / f.w, box.current.h / f.h) || 1;
        const dY = wy - g.lastY, dX = wx - g.lastX;
        if (Math.abs(dY) >= 6 || Math.abs(dX) >= 6) {
          g.lastX = wx; g.lastY = wy;
          send('wheel', { dy: Math.round(-(dY / scale)), dx: Math.round(-(dX / scale)) }, 'Scroll');
        }
      },
      onPanResponderRelease: () => {
        if (g.multi) { g.pinch = null; g.multi = false; return; }
        if (g.dragged) { g.tracking = false; g.dragged = false; return; }
        const p = mapPt(g.start.lx, g.start.ly);
        if (!p) return;
        const now = Date.now(), lt = g.lastTap;
        if (lt && now - lt < 320) { g.lastTap = null; send('dblclick', p, 'Double-click'); }
        else { g.lastTap = now; send('click', p, 'Click'); }
      },
      onPanResponderTerminate: () => { g.tracking = false; g.multi = false; g.pinch = null; },
    })
  ).current;

  const needsSetup = !r.cfg.container || !r.cfg.room || (!r.native && !r.cfg.token);
  const errish = /error|fail|401|403|AUTHENTICATION|unauthenticated|CloudKit \d/i.test(r.status || '');
  const title = r.webTabs.tabs[r.webTabs.active] ? r.webTabs.tabs[r.webTabs.active].t : null;

  return (
    <View style={s.safe}>
      <View
        style={s.screenWrap}
        onLayout={(e) => { box.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; }}
        {...pan.panHandlers}
      >
        {/* r.frame.cached is the hook's global "last screen, any room" cache (shared with the Remote
            tab's Computer mode) used so reopening the app shows something instantly. It is almost
            certainly a screenshot of the PC's desktop, not this room's browser, so it's ignored here -
            otherwise this tab could sit showing a stale, unrelated (even solid-black/sleeping-screen)
            picture forever if browser-agent.js has never been started for room WEB. */}
        {r.frame && r.frame.jpeg && !r.frame.cached ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Image
              source={{ uri: `data:image/jpeg;base64,${r.frame.jpeg}` }}
              style={[s.frame, { transform: [{ translateX: off.x }, { translateY: off.y }, { scale: zoom }] }]}
              resizeMode="contain" fadeDuration={0}
            />
          </View>
        ) : !r.connected ? (
          <View style={[s.center, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            <Text style={s.emptyTitle}>Docs</Text>
            <Text style={s.emptyHint}>Opens Google Docs/Slides/Sheets through your PC's browser over iCloud — works even on a locked-down Wi-Fi that blocks Google directly.</Text>
            <Pressable style={[s.bigBtn, needsSetup && { opacity: 0.4 }]} disabled={needsSetup} onPress={r.connect}>
              <Text style={s.bigBtnTxt}>Connect</Text>
            </Pressable>
            <Pressable onPress={() => setSetupOpen(true)}><Text style={s.setupLink}>{needsSetup ? 'Set up iCloud container' : 'Settings'}</Text></Pressable>
          </View>
        ) : (
          <View style={[s.center, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            {!errish && <ActivityIndicator color="#8a8a8a" />}
            <Text style={s.emptyTitle}>{errish ? "Can't reach CloudKit" : 'Waiting for your PC…'}</Text>
            {errish ? <Text style={s.emptyErr}>{r.status}</Text> : (
              <>
                <Text style={s.emptyHint}>On your PC, make sure the browser agent is running:</Text>
                <Text style={s.emptyCode}>node browser-agent.js</Text>
              </>
            )}
          </View>
        )}

        {zoom > 1.01 ? (
          <Pressable style={s.resetZoom} onPress={() => applyZP(1, 0, 0)}><Text style={s.resetZoomTxt}>{Math.round(zoom * 100)}%  ✕</Text></Pressable>
        ) : null}

        <View pointerEvents="box-none" style={[s.floatTop, { top: insets.top + 8 }]}>
          {!topOpen ? (
            <Pressable onPress={() => setTopOpen(true)} style={s.topDot} hitSlop={12}>
              <View style={[s.dot, { backgroundColor: errish ? t.red : r.connected ? t.green : t.label3 }]} />
              <Text style={s.topDotTxt}>Docs</Text>
            </Pressable>
          ) : (
            <>
              <View style={s.urlRow}>
                <Pressable onPress={() => setTopOpen(false)} hitSlop={10} style={s.collapseBtn}><Text style={s.collapseTxt}>⌃</Text></Pressable>
                <TextInput
                  style={s.urlInput} value={webUrl} onChangeText={setWebUrl}
                  placeholder={title || 'docs.google.com'} placeholderTextColor="rgba(235,235,245,0.5)"
                  autoCapitalize="none" autoCorrect={false} returnKeyType="go" selectTextOnFocus
                  onSubmitEditing={() => { if (webUrl.trim()) { r.webCmd('nav', webUrl.trim()); setWebUrl(''); } }}
                />
                <Pressable style={s.goBtn} onPress={() => { if (webUrl.trim()) { r.webCmd('nav', webUrl.trim()); setWebUrl(''); } }}><Text style={s.goBtnTxt}>Go</Text></Pressable>
                <Pressable onPress={() => setSetupOpen(true)} hitSlop={10} style={s.menuDot}><Text style={s.menuDotTxt}>⋯</Text></Pressable>
              </View>
              <View style={s.chipsRow}>
                {SITES.map((site) => (
                  <Pressable key={site.label} style={s.chip} onPress={() => r.webCmd('nav', site.url)}>
                    <Text style={s.chipTxt}>{site.label}</Text>
                  </Pressable>
                ))}
                <Pressable style={s.chip} onPress={() => send('key', { text: 'BrowserReload' }, 'Reload')}><Text style={s.chipTxt}>⟳</Text></Pressable>
                <Pressable style={s.chip} onPress={() => send('key', { text: 'BrowserBack' }, 'Back')}><Text style={s.chipTxt}>‹</Text></Pressable>
              </View>
            </>
          )}
          {toast ? <Text style={[s.toastTxt, toast.tone === 'bad' && { color: t.red }]}>{toast.text}</Text> : null}
        </View>

        <View pointerEvents="box-none" style={[s.zoomDock, { bottom: insets.bottom + 72 }]}>
          <Pressable style={s.zoomBtn} onPress={() => zoomBy(1.6)}><Text style={s.zoomBtnTxt}>+</Text></Pressable>
          <Pressable style={s.zoomBtn} onPress={() => zoomBy(1 / 1.6)}><Text style={s.zoomBtnTxt}>−</Text></Pressable>
        </View>

        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[s.bottomDock, { paddingBottom: insets.bottom + 10 }]} pointerEvents="box-none">
          <View style={s.typeBar}>
            <Pressable style={s.typeBack} onPress={() => send('key', { text: 'BACKSPACE' }, 'Backspace')} hitSlop={8}><Text style={s.typeBackTxt}>⌫</Text></Pressable>
            <TextInput
              style={s.typeInput} value={barText} onChangeText={setBarText}
              placeholder="Type into the document…" placeholderTextColor="rgba(235,235,245,0.4)"
              autoCapitalize="none" autoCorrect={false} returnKeyType="send" blurOnSubmit={false}
              onSubmitEditing={() => { if (barText) send('type', { text: barText }, 'Typing'); setBarText(''); }}
            />
            <Pressable style={s.typeSend} onPress={() => { if (barText) send('type', { text: barText }, 'Typing'); setBarText(''); }}><Text style={s.typeSendTxt}>Send</Text></Pressable>
          </View>
        </KeyboardAvoidingView>
      </View>

      <Modal visible={setupOpen} transparent animationType="slide" onRequestClose={() => setSetupOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.kbWrap}>
          <View style={s.sheet}>
            <View style={s.sheetHead}><Text style={s.sheetTitle}>Docs settings</Text><Pressable onPress={() => setSetupOpen(false)} hitSlop={8}><Text style={s.sheetDone}>Done</Text></Pressable></View>
            <Text style={s.fieldHint}>Shared with the Remote tab — set it up once, it works everywhere.</Text>
            <Field s={s} label="CloudKit container" value={r.cfg.container} onChange={(v) => r.setCfg({ container: v.trim() })} placeholder="iCloud.com.solyapps.signalscout" />
            {!r.native ? <Field s={s} label="API token (web path)" value={r.cfg.token} onChange={(v) => r.setCfg({ token: v.trim(), tokenManual: !!v.trim() })} placeholder="paste the ckAPIToken" /> : null}
            {r.connected ? (
              <Pressable style={s.bigBtnSm} onPress={r.disconnect}><Text style={s.bigBtnTxt}>Disconnect</Text></Pressable>
            ) : (
              <Pressable style={[s.bigBtnSm, needsSetup && { opacity: 0.4 }]} disabled={needsSetup} onPress={r.connect}><Text style={s.bigBtnTxt}>Connect</Text></Pressable>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function styles(t) {
  return StyleSheet.create({
    safe: { flex: 1, backgroundColor: '#000' },
    screenWrap: { flex: 1, overflow: 'hidden' },
    frame: { ...StyleSheet.absoluteFillObject },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, gap: 10 },
    emptyTitle: { color: '#fff', fontSize: 20, fontWeight: '700' },
    emptyHint: { color: 'rgba(235,235,245,0.6)', fontSize: 14, textAlign: 'center', lineHeight: 19 },
    emptyErr: { color: '#FF453B', fontSize: 13, textAlign: 'center' },
    emptyCode: { color: '#0A84FF', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13 },
    bigBtn: { backgroundColor: '#0A84FF', borderRadius: 14, paddingVertical: 14, paddingHorizontal: 28, marginTop: 6 },
    bigBtnSm: { backgroundColor: '#0A84FF', borderRadius: 14, paddingVertical: 13, alignItems: 'center', marginTop: 10 },
    bigBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 16 },
    setupLink: { color: '#0A84FF', fontSize: 14, marginTop: 4 },
    resetZoom: { position: 'absolute', right: 12, bottom: 140, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
    resetZoomTxt: { color: '#fff', fontSize: 12, fontWeight: '600' },
    floatTop: { position: 'absolute', left: 10, right: 10, gap: 6 },
    topDot: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: 'rgba(28,28,30,0.72)', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
    dot: { width: 9, height: 9, borderRadius: 5 },
    topDotTxt: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
    urlRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(28,28,30,0.82)', borderRadius: 14, paddingHorizontal: 8, paddingVertical: 6 },
    collapseBtn: { paddingHorizontal: 4 },
    collapseTxt: { color: 'rgba(235,235,245,0.6)', fontSize: 16 },
    urlInput: { flex: 1, color: '#fff', fontSize: 14, paddingVertical: 4 },
    goBtn: { backgroundColor: '#0A84FF', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 },
    goBtnTxt: { color: '#fff', fontWeight: '700', fontSize: 13 },
    menuDot: { paddingHorizontal: 6 },
    menuDotTxt: { color: 'rgba(235,235,245,0.7)', fontSize: 18, fontWeight: '700' },
    chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: { backgroundColor: 'rgba(28,28,30,0.72)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
    chipTxt: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
    toastTxt: { color: '#fff', fontSize: 12.5, backgroundColor: 'rgba(0,0,0,0.6)', alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
    zoomDock: { position: 'absolute', right: 10, gap: 8 },
    zoomBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(28,28,30,0.72)', alignItems: 'center', justifyContent: 'center' },
    zoomBtnTxt: { color: '#fff', fontSize: 20, fontWeight: '600' },
    bottomDock: { position: 'absolute', left: 0, right: 0, bottom: 0 },
    typeBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 10, backgroundColor: 'rgba(28,28,30,0.88)', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 8 },
    typeBack: { padding: 4 },
    typeBackTxt: { color: '#fff', fontSize: 18 },
    typeInput: { flex: 1, color: '#fff', fontSize: 15, paddingVertical: 4 },
    typeSend: { backgroundColor: '#0A84FF', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
    typeSendTxt: { color: '#fff', fontWeight: '700', fontSize: 13 },
    kbWrap: { flex: 1, justifyContent: 'flex-end' },
    sheet: { backgroundColor: t.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18, gap: 12 },
    sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
    sheetTitle: { color: t.label, fontSize: 17, fontWeight: '700' },
    sheetDone: { color: t.blue, fontSize: 16, fontWeight: '600' },
    fieldHint: { color: t.label2, fontSize: 12.5, lineHeight: 17 },
    fieldLabel: { color: t.label2, fontSize: 12.5, fontWeight: '600' },
    fieldInput: { backgroundColor: t.fill, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: t.label, fontSize: 15 },
  });
}
