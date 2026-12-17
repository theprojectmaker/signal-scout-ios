// AI chat over iCloud. The AI call happens on an always-on relay (remote-control/ai-relay.mjs, on the Classroom VM),
// reached through CloudKit, so it works on Wi-Fi where only Apple's addresses answer. No key is needed.
//   app --(question, photo)--> CloudKit <--(checks several times a second)-- relay --> Groq / Gemini / OpenRouter
// How a question travels is in aiTransport.js; this file is the chat itself: messages, photos, retry, saved history.
import { useState, useRef, useCallback, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { aiIo } from './icloudClient';
import { runQuestion, historyFor, MAX_FILE_B64 } from './aiTransport';

const ROOM_KEY = 'aichat.room';
const GEMINI_KEY_STORAGE = 'aichat.geminikey';
const MSGS_KEY = 'aichat.messages.v1';
const KEEP = 60;

function newRoomId() {
  const a = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < 8; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

// A camera photo is 3-5 MB. The AI reads a 1400-pixel JPEG just as well, and that sends in a second or two.
async function readAttachment(att) {
  if (/^image\//i.test(att.mime || '')) {
    const { ImageManipulator, SaveFormat } = require('expo-image-manipulator');
    const long = Math.max(att.width || 0, att.height || 0);
    const shrink = async (max, compress) => {
      const ctx = ImageManipulator.manipulate(att.uri);
      if (!long || long > max) ctx.resize(att.height > att.width ? { height: max } : { width: max });
      const img = await ctx.renderAsync();
      return (await img.saveAsync({ format: SaveFormat.JPEG, compress, base64: true })).base64;
    };
    let b64 = await shrink(1400, 0.6);
    if (b64 && b64.length > 900000) b64 = await shrink(1100, 0.45);
    if (!b64) throw new Error('Could not read that photo.');
    return { b64, mime: 'image/jpeg' };
  }
  const FS = require('expo-file-system/legacy');
  const b64 = await FS.readAsStringAsync(att.uri, { encoding: 'base64' });
  if (b64.length > MAX_FILE_B64) throw new Error('That file is too big. The limit is about 4 MB.');
  return { b64, mime: att.mime || 'application/octet-stream' };
}

export function useAiChat() {
  const [room, setRoom] = useState(null);
  const [geminiKey, setGeminiKeyState] = useState('');
  const [messages, setMessages] = useState([]);   // { id, role, text, imageUri, att, pending, stage, error }
  const msgsRef = useRef([]);
  const loaded = useRef(false);
  const gen = useRef(0);       // "New chat" and leaving the screen stop whatever is still waiting
  const lastSeq = useRef(0);

  const update = useCallback((fn) => {
    msgsRef.current = fn(msgsRef.current);
    setMessages(msgsRef.current);
    if (loaded.current) AsyncStorage.setItem(MSGS_KEY, JSON.stringify(msgsRef.current.slice(-KEEP))).catch(() => {});
  }, []);
  const patch = useCallback((id, p) => update((prev) => prev.map((m) => (m.id === id ? { ...m, ...p } : m))), [update]);

  const run = useCallback(async (job, id, resumeOnly) => {
    const g = gen.current;
    const res = await runQuestion(aiIo, job, (stage) => { if (g === gen.current) patch(id, { stage }); }, () => g !== gen.current, resumeOnly);
    if (g !== gen.current) return;
    patch(id, res.error ? { pending: false, error: res.error } : { pending: false, error: null, text: res.text || 'The AI sent back an empty answer. Try again.' });
  }, [patch]);

  useEffect(() => {
    let live = true;
    (async () => {
      let r = null, saved = [];
      try {
        r = await AsyncStorage.getItem(ROOM_KEY);
        if (!r) { r = newRoomId(); await AsyncStorage.setItem(ROOM_KEY, r); }
        setGeminiKeyState((await AsyncStorage.getItem(GEMINI_KEY_STORAGE)) || '');
        saved = JSON.parse((await AsyncStorage.getItem(MSGS_KEY)) || '[]');
      } catch (e) { if (!r) r = newRoomId(); }
      if (!live) return;
      loaded.current = true;
      // a question still open when the app was closed: pick its answer up if it was sent a moment ago
      update(() => saved.map((m) => (m.pending && Date.now() - m.seq > 5 * 60000 ? { ...m, pending: false, error: 'The app was closed before the answer came.' } : m)));
      setRoom(r);
      for (const m of msgsRef.current) if (m.pending) run({ room: r, seq: m.seq }, m.id, true);
    })();
    return () => { live = false; gen.current++; };
  }, [run, update]);

  const start = useCallback(async (text, att, id, seq, h) => {
    const g = gen.current;
    let file = {};
    try { if (att) file = await readAttachment(att); }
    catch (e) { if (g === gen.current) patch(id, { pending: false, error: String((e && e.message) || 'Could not read that file.') }); return; }
    if (g === gen.current) run({ room, seq, q: text, h, ...file }, id, false);
  }, [room, run, patch]);
  const nextSeq = () => { lastSeq.current = Math.max(Date.now(), lastSeq.current + 1); return lastSeq.current; };

  // att: { uri, mime, width, height, name }
  const ask = useCallback((text, att) => {
    if (!room) return false;
    const seq = nextSeq(), h = historyFor(msgsRef.current);
    const isImg = att && /^image\//i.test(att.mime || '');
    update((prev) => [...prev,
      { id: `u${seq}`, role: 'user', text, imageUri: isImg ? att.uri : null, fileName: att && !isImg ? att.name || 'File' : null },
      { id: `a${seq}`, role: 'assistant', text: '', pending: true, stage: 'sending', seq, q: text, att: att || null }]);
    start(text, att, `a${seq}`, seq, h);
    return true;
  }, [room, start, update]);

  const retry = useCallback((id) => {
    const i = msgsRef.current.findIndex((m) => m.id === id);
    const m = msgsRef.current[i];
    if (!m || m.pending || !room) return;
    const seq = nextSeq();
    patch(id, { pending: true, error: null, stage: 'sending', seq });
    start(m.q || '', m.att, id, seq, historyFor(msgsRef.current.slice(0, Math.max(0, i - 1))));
  }, [room, start, patch]);

  const clearMessages = useCallback(() => { gen.current++; update(() => []); }, [update]);

  // Optional: the user's own Gemini key, tried first for this device only.
  const saveGeminiKey = useCallback(async (key) => {
    const k = (key || '').trim();
    if (!room) return { ok: false, error: 'Not ready yet. Try again in a moment.' };
    try {
      await aiIo.put('AIKey', `aikey-${room}`, { room, key: k, ts: Date.now() }, 10000);
      await AsyncStorage.setItem(GEMINI_KEY_STORAGE, k);
      setGeminiKeyState(k);
      return { ok: true };
    } catch (e) { return { ok: false, error: 'Could not reach iCloud. Check the Wi-Fi and try again.' }; }
  }, [room]);

  return { ready: !!room && aiIo.ready(), loading: !room, geminiKey, saveGeminiKey, messages, ask, retry, clearMessages, busy: messages.some((m) => m.pending) };
}
